import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { localEvidenceErrors, validateEvidenceReport } from './release-evidence.mjs';

const reportPath = process.argv[2];
if (!reportPath) {
  console.error('Usage: npm run evidence:validate -- <report.json>');
  process.exitCode = 1;
} else {
  try {
    const [report, schema] = await Promise.all([
      readJson(resolve(reportPath)),
      readJson(resolve('docs/verification/hardening-report.schema.json'))
    ]);
    const errors = [...validateEvidenceReport(report, schema), ...await localEvidenceErrors(report, reportPath)];
    if (errors.length) {
      for (const error of errors) console.error(`ERROR: ${error}`);
      process.exitCode = 1;
    } else {
      console.log(`Release evidence is valid (${report.status}).`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}
