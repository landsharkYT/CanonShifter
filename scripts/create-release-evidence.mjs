import { createEvidenceDraft } from './release-evidence.mjs';

const argumentsWithoutFlags = process.argv.slice(2).filter((argument) => argument !== '--force');
const output = argumentsWithoutFlags[0] ?? '.output/release-evidence.json';

try {
  const destination = await createEvidenceDraft(output, process.argv.includes('--force'));
  console.log(`Created credential-free evidence draft: ${destination}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
