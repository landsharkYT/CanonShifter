import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';

const root = new URL('../', import.meta.url);
const roots = process.argv.includes('--all')
  ? ['README.md', 'SECURITY.md', 'CONTEXT.md', 'requirements.md', 'docs', 'entrypoints']
  : ['README.md', 'SECURITY.md', 'docs/documentation-style.md', 'entrypoints'];
const extensions = new Set(['.md', '.vue']);
const findings = [];

for (const path of roots) await visit(path);

for (const finding of findings) {
  console.log(`${finding.path}:${finding.line} [${finding.rule}] ${finding.preview}`);
}

console.log(`\n${findings.length} copy-review prompt${findings.length === 1 ? '' : 's'}. Review these by ear; they are not automatic failures.`);

async function visit(path) {
  const url = new URL(path, root);
  const entry = await stat(url);
  if (entry.isDirectory()) {
    for (const child of await readdir(url, { withFileTypes: true })) {
      await visit(join(path, child.name));
    }
    return;
  }
  if (!extensions.has(extname(path))) return;

  const raw = await readFile(url, 'utf8');
  const reviewable = path.endsWith('.vue')
    ? (raw.match(/<template>([\s\S]*?)<\/template>/u)?.[1] ?? '')
    : raw;
  const lines = reviewable.split(/\r?\n/u);
  lines.forEach((line, index) => inspect(path, line, index + 1));
}

function inspect(path, line, lineNumber) {
  const prose = line.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!prose) return;
  if (!path.endsWith('documentation-style.md')) {
    report(/\bnot\b.{0,80}\bbut\b/iu, 'defensive-contrast');
    report(/\bnot (?:just|only|merely|simply)\b/iu, 'negative-parallelism');
    report(/\brather than\b/iu, 'rather-than');
  }
  if (!line.includes('{{') && prose.includes('—') && /[A-Za-z].*—.*[A-Za-z]/u.test(prose)) add('sentence-em-dash');
  if (path.endsWith('.md') && prose.length > 300 && !/^\|/u.test(prose)) add('long-paragraph');
  if (path.endsWith('.vue') && prose.length > 220 && (line.match(/</gu)?.length ?? 0) < 5) add('long-interface-copy');

  function report(pattern, rule) { if (pattern.test(prose)) add(rule); }
  function add(rule) {
    findings.push({ path: relative('.', path), line: lineNumber, rule, preview: prose.slice(0, 140) });
  }
}
