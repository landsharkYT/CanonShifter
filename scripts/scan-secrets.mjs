import { spawnSync } from 'node:child_process';

const mode = process.argv[2] === 'working' ? 'dir' : 'git';
const executable = process.env.CANONSHIFTER_GITLEAKS_BIN || 'gitleaks';
const result = spawnSync(executable, [mode, '--config', '.gitleaks.toml', '--redact', '--verbose', '.'], {
  stdio: 'inherit'
});

if (result.error?.code === 'ENOENT') {
  console.error('Gitleaks is not installed. Install it from https://github.com/gitleaks/gitleaks#installing and run this command again.');
  process.exitCode = 1;
} else if (result.error) {
  console.error(`Gitleaks could not start: ${result.error.message}`);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
