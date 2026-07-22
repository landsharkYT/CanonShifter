import { readFile } from 'node:fs/promises';
import { createInstance } from 'addons-linter';

const allowlist = JSON.parse(await readFile(new URL('../docs/verification/extension-lint-allowlist.json', import.meta.url), 'utf8'));
const sourceDir = new URL('../.output/firefox-mv3', import.meta.url).pathname;
const linter = createInstance({
  runAsBinary: false,
  config: {
    _: [sourceDir], logLevel: 'fatal', stack: false, pretty: false, privileged: false,
    warningsAsErrors: false, metadata: false, output: 'json', boring: true,
    selfHosted: false, enterprise: false, shouldScanFile: () => true,
    minManifestVersion: 2, maxManifestVersion: 3, enableDataCollectionPermissions: true
  }
});
const report = await linter.run({ _console: { log() {}, error() {} } });
if (report.summary.errors !== 0) throw new Error(`Extension lint reported ${report.summary.errors} error(s).`);

const unmatched = [...report.warnings];
for (const accepted of allowlist.warnings) {
  const pattern = new RegExp(accepted.filePattern, 'u');
  const matches = unmatched.filter((warning) => warning.code === accepted.code && pattern.test(warning.file));
  if (matches.length !== accepted.count) {
    throw new Error(`Expected ${accepted.count} accepted ${accepted.code} warning(s) at ${accepted.filePattern}; found ${matches.length}.`);
  }
  for (const warning of matches) unmatched.splice(unmatched.indexOf(warning), 1);
}
if (unmatched.length) throw new Error(`Extension lint reported unreviewed warnings:\n${JSON.stringify(unmatched, null, 2)}`);
console.log(`Extension lint passed with 0 errors and ${report.summary.warnings} reviewed warning(s).`);
