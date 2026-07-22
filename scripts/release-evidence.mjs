import Ajv2020 from 'ajv/dist/2020.js';
import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { evidencePolicyErrors } from './release-evidence-policy.mjs';
import { buildEvidenceStoryFixtures, fixtureManifest } from './evidence-story-fixtures.mjs';

const projectRoot = resolve(process.cwd());

export function validateEvidenceReport(report, schema) {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  ajv.addFormat('date', /^\d{4}-\d{2}-\d{2}$/u);
  const valid = ajv.validate(schema, report);
  const schemaErrors = valid ? [] : (ajv.errors ?? []).map((error) => `${error.instancePath || '/'} ${error.message}`);
  return [...schemaErrors, ...evidencePolicyErrors(report)];
}

export async function createEvidenceDraft(outputPath = '.output/release-evidence.json', overwrite = false) {
  const destination = resolve(projectRoot, outputPath);
  if (!overwrite && await exists(destination)) throw new Error(`${outputPath} already exists; pass --force to replace it.`);
  if (command('git', ['status', '--porcelain', '--untracked-files=all'])) throw new Error('Release evidence must be created from a clean Git worktree.');
  const npmVersion = command('npm', ['--version']);
  if (process.versions.node !== '24.18.0' || npmVersion !== '11.16.0') throw new Error('Release evidence requires Node 24.18.0 and npm 11.16.0.');
  const [template, project, lock] = await Promise.all([
    readJson(resolve(projectRoot, 'docs/verification/hardening-report.template.json')),
    readJson(resolve(projectRoot, 'package.json')),
    readJson(resolve(projectRoot, 'package-lock.json'))
  ]);
  template.testedCommit = command('git', ['rev-parse', 'HEAD']);
  template.date = new Date().toISOString().slice(0, 10);
  template.platform.arch = process.arch;
  template.tools = {
    node: process.versions.node,
    npm: npmVersion,
    typescript: lock.packages?.['node_modules/typescript']?.version ?? project.devDependencies.typescript,
    wxt: lock.packages?.['node_modules/wxt']?.version ?? project.devDependencies.wxt,
    webExt: lock.packages?.['node_modules/web-ext']?.version ?? project.devDependencies['web-ext']
  };
  const fixturePaths = await requireFixturePack();
  const artifactPaths = [
    `.output/${project.name}-${project.version}-firefox.zip`,
    `.output/${project.name}-${project.version}-sources.zip`,
    `.output/evidence-lab/${project.name}-${project.version}-firefox.zip`,
    `.output/evidence-lab/${project.name}-${project.version}-sources.zip`,
    ...fixturePaths
  ];
  for (const path of artifactPaths) if (!await exists(resolve(projectRoot, path))) throw new Error(`Required release artifact is missing: ${path}`);
  await requireSectionedEvidenceBuild(resolve(projectRoot, artifactPaths[0]), template.testedCommit, false);
  await requireSectionedEvidenceBuild(resolve(projectRoot, artifactPaths[2]), template.testedCommit, true);
  template.artifacts = await Promise.all(artifactPaths.map(async (path) => ({ path, sha256: await sha256(resolve(projectRoot, path)) })));
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, `${JSON.stringify(template, null, 2)}\n`, { flag: overwrite ? 'w' : 'wx' });
  return destination;
}

export async function localEvidenceErrors(report, reportPath) {
  const errors = [];
  if (report.status !== 'passed') return errors;
  if (command('git', ['rev-parse', 'HEAD']) !== report.testedCommit) errors.push('The tested commit does not match HEAD.');
  const lock = await readJson(resolve(projectRoot, 'package-lock.json'));
  const installedTools = {
    node: process.versions.node,
    npm: command('npm', ['--version']),
    typescript: lock.packages?.['node_modules/typescript']?.version,
    wxt: lock.packages?.['node_modules/wxt']?.version,
    webExt: lock.packages?.['node_modules/web-ext']?.version
  };
  if (Object.entries(installedTools).some(([name, version]) => report.tools?.[name] !== version)) errors.push('Recorded tool versions do not match this checkout.');
  const allowedPath = reportPath ? resolve(reportPath) : undefined;
  const dirtyPaths = command('git', ['status', '--porcelain', '--untracked-files=all']).split('\n').filter(Boolean)
    .map((line) => resolve(projectRoot, line.slice(3).replace(/^"|"$/gu, '')))
    .filter((path) => path !== allowedPath);
  if (dirtyPaths.length) errors.push('The checkout contains changes other than the evidence report.');
  for (const artifact of report.artifacts ?? []) {
    const path = resolve(projectRoot, artifact.path);
    if (!await exists(path)) errors.push(`Artifact is missing: ${artifact.path}.`);
    else if (await sha256(path) !== artifact.sha256) errors.push(`Artifact hash does not match: ${artifact.path}.`);
  }
  try {
    const fixturePaths = await requireFixturePack();
    const recordedPaths = new Set((report.artifacts ?? []).map(({ path }) => path));
    for (const path of fixturePaths) if (!recordedPaths.has(path)) errors.push(`Fixture artifact is not recorded: ${path}.`);
  } catch (error) { errors.push(error.message); }
  const firefoxArtifacts = (report.artifacts ?? []).filter(({ path }) => path.endsWith('-firefox.zip'));
  for (const artifact of firefoxArtifacts) {
    if (!await exists(resolve(projectRoot, artifact.path))) continue;
    try { await requireSectionedEvidenceBuild(resolve(projectRoot, artifact.path), report.testedCommit, artifact.path.includes('/evidence-lab/')); } catch (error) { errors.push(error.message); }
  }
  return errors;
}

async function sha256(path) {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

async function requireFixturePack() {
  const manifestPath = '.evidence/stories/manifest.json';
  if (!await exists(resolve(projectRoot, manifestPath))) throw new Error('Synthetic evidence stories are missing; run npm run evidence:stories.');
  const expectedManifest = fixtureManifest(buildEvidenceStoryFixtures());
  const expectedManifestText = `${JSON.stringify(expectedManifest, null, 2)}\n`;
  const actualManifestText = await readFile(resolve(projectRoot, manifestPath), 'utf8');
  if (actualManifestText !== expectedManifestText) throw new Error('Synthetic evidence stories do not match this checkout; rerun npm run evidence:stories.');
  const manifest = expectedManifest;
  const records = [...manifest.stories, ...manifest.assets];
  for (const record of records) {
    if (typeof record.path !== 'string' || !/^[a-f0-9]{64}$/u.test(record.sha256 ?? '')) throw new Error('Synthetic evidence story manifest contains an invalid artifact record.');
    const path = resolve(projectRoot, '.evidence/stories', record.path);
    if (!await exists(path) || await sha256(path) !== record.sha256) throw new Error(`Synthetic evidence story hash does not match: ${record.path}.`);
  }
  return [manifestPath, ...records.map(({ path }) => `.evidence/stories/${path}`)];
}

async function requireSectionedEvidenceBuild(path, expectedCommit, expectFixtures) {
  const archive = unzipSync(new Uint8Array(await readFile(path)));
  const raw = archive['canonshifter-build.json'];
  if (!raw) throw new Error('Firefox artifact has no CanonShifter build attestation.');
  const attestation = JSON.parse(new TextDecoder().decode(raw));
  if (attestation.sectionedGenerationEnabled !== true) throw new Error('Firefox artifact was not built with Sectioned generation enabled.');
  if (attestation.evidenceFixturesEnabled !== expectFixtures) throw new Error(expectFixtures
    ? 'Evidence Lab artifact was not built with local evidence fixtures enabled.'
    : 'Publish-candidate artifact unexpectedly enables local evidence fixtures.');
  if (attestation.buildCommit !== expectedCommit) throw new Error('Firefox artifact was built from a different commit.');
}

async function exists(path) {
  try { await stat(path); return true; } catch (error) { if (error?.code === 'ENOENT') return false; throw error; }
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

function command(executable, args) {
  return execFileSync(executable, args, { cwd: projectRoot, encoding: 'utf8' }).trim();
}
