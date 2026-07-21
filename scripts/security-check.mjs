import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { containsPackageMarker, evaluateAudit } from './security-policy.mjs';

const projectRoot = new URL('../', import.meta.url);
const projectPath = fileURLToPath(projectRoot);
const outputRoot = new URL('../.output/', import.meta.url);
const releaseMode = process.argv.includes('--release');
const expectedNode = '24.18.0';
const expectedNpm = '11.16.0';
const errors = [];

if (process.versions.node !== expectedNode) errors.push(`Node ${expectedNode} is required; found ${process.versions.node}`);
const npmVersion = command('npm', ['--version']).stdout.trim();
if (npmVersion !== expectedNpm) errors.push(`npm ${expectedNpm} is required; found ${npmVersion || 'unknown'}`);

const policy = JSON.parse(await readFile(new URL('../docs/security/accepted-vulnerabilities.json', import.meta.url), 'utf8'));
const project = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
for (const acceptance of policy.acceptances) {
  const dependency = lock.packages?.[`node_modules/${acceptance.package}`];
  if (!dependency) errors.push(`${acceptance.id}: ${acceptance.package} is not present in package-lock.json; remove or update the exception`);
  else if (dependency.dev !== true) errors.push(`${acceptance.id}: ${acceptance.package} is not marked build-only in package-lock.json`);
}

const auditResult = command('npm', ['audit', '--json']);
let audit;
try {
  audit = JSON.parse(auditResult.stdout);
} catch {
  errors.push(`npm audit did not return valid JSON: ${auditResult.stderr.trim() || 'no diagnostic'}`);
  audit = {};
}
if (![0, 1].includes(auditResult.status) || audit.error) {
  errors.push(`npm audit failed: ${audit.error?.summary || auditResult.stderr.trim() || `exit ${auditResult.status}`}`);
}
const runtimePackages = new Set(Object.entries(lock.packages ?? {})
  .filter(([, metadata]) => metadata.dev !== true)
  .map(([path]) => packageNameFromLockPath(path))
  .filter(Boolean));
let bundleInventory;
try {
  bundleInventory = JSON.parse(await readFile(new URL('../.output/firefox-mv3/canonshifter-bundled-packages.json', import.meta.url), 'utf8'));
  for (const packageName of bundleInventory.packages) runtimePackages.add(packageName);
} catch {
  errors.push('Bundler package inventory is missing or invalid');
  bundleInventory = { packages: [] };
}
const evaluation = evaluateAudit(audit, policy, new Date(), runtimePackages);
errors.push(...evaluation.errors);

const extensionFiles = await listFiles(new URL('../.output/firefox-mv3/', import.meta.url));
if (extensionFiles.length === 0) errors.push('Built Firefox extension is missing; run npm run build first');
for (const file of extensionFiles) {
  const path = relative(new URL('../.output/firefox-mv3/', import.meta.url).pathname, file);
  if (path.split('/').includes('node_modules') || basename(path) === 'package-lock.json') {
    errors.push(`Build-only dependency material was packaged: ${path}`);
  }
  const contents = await readFile(file);
  if (isTextFile(file)) {
    const text = contents.toString('utf8').toLowerCase();
    for (const acceptance of policy.acceptances) {
      if (containsPackageMarker(text, acceptance.package)) {
        errors.push(`${acceptance.id}: accepted build-only package marker found in extension artifact ${path}`);
      }
    }
  }
}
for (const acceptance of policy.acceptances) {
  if (bundleInventory.packages.includes(acceptance.package)) {
    errors.push(`${acceptance.id}: accepted build-only package is present in the Rollup bundle inventory`);
  }
}

const gitStatus = command('git', ['status', '--porcelain', '--untracked-files=all']).stdout
  .split('\n')
  .filter((line) => line && !line.includes('.output/'));
if (releaseMode && gitStatus.length > 0) errors.push('Release builds require a clean Git worktree');

const artifacts = [];
const expectedArtifactNames = new Set([
  `${project.name}-${project.version}-firefox.zip`,
  `${project.name}-${project.version}-sources.zip`
]);
for (const file of await listFiles(outputRoot)) {
  if (!expectedArtifactNames.has(basename(file))) continue;
  const contents = await readFile(file);
  artifacts.push({ file: relative(projectRoot.pathname, file), sha256: createHash('sha256').update(contents).digest('hex'), bytes: contents.byteLength });
}
const foundArtifactNames = new Set(artifacts.map((artifact) => basename(artifact.file)));
for (const expected of expectedArtifactNames) {
  if (!foundArtifactNames.has(expected)) errors.push(`Release artifact is missing: ${expected}`);
}

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  commit: command('git', ['rev-parse', 'HEAD']).stdout.trim(),
  releaseMode,
  toolchain: { node: process.versions.node, npm: npmVersion },
  audit: {
    findings: evaluation.findings.map((finding) => ({ id: finding.url?.match(/GHSA-[\w-]+/u)?.[0] ?? null, package: finding.name, severity: finding.severity })),
    accepted: policy.acceptances,
    warnings: evaluation.warnings
  },
  extensionFileCount: extensionFiles.length,
  artifacts,
  errors
};
await writeFile(new URL('../.output/security-report.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);

for (const warning of evaluation.warnings) console.warn(`WARNING: ${warning}`);
if (errors.length > 0) {
  for (const error of errors) console.error(`ERROR: ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Security gate passed: ${evaluation.findings.length} advisories reviewed, ${artifacts.length} artifacts hashed.`);
}

function command(executable, args) {
  const result = spawnSync(executable, args, { cwd: projectPath, encoding: 'utf8' });
  return { ...result, stdout: result.stdout ?? '', stderr: result.stderr ?? result.error?.message ?? '' };
}

async function listFiles(root) {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const nested = await Promise.all(entries.map(async (entry) => {
      const path = join(root.pathname, entry.name);
      if (entry.isDirectory()) return listFiles(new URL(`${path}/`, 'file:'));
      return (await stat(path)).isFile() ? [path] : [];
    }));
    return nested.flat();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

function isTextFile(path) {
  return /\.(?:css|html|js|json|map|txt)$/u.test(path);
}

function packageNameFromLockPath(path) {
  const marker = 'node_modules/';
  const index = path.lastIndexOf(marker);
  if (index < 0) return '';
  const segments = path.slice(index + marker.length).split('/');
  return segments[0]?.startsWith('@') ? `${segments[0]}/${segments[1]}` : segments[0];
}
