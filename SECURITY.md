# Security Policy

## Supported versions

Until CanonShifter reaches a stable release, only the latest published version receives security updates. Readers should update before reporting a problem that is already fixed in a newer version.

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Use [GitHub Private Vulnerability Reporting](https://github.com/landsharkYT/CanonShifter/security/advisories/new) so details can be investigated before disclosure.

Include the affected version, reproduction steps, expected impact, and any relevant redacted diagnostics. Never include provider API keys, authorization headers, source text, transformed text, or complete provider responses.

CanonShifter aims to:

- Acknowledge credible reports within 72 hours.
- Triage reachable credential exposure, code execution, or cross-origin data exposure within 24 hours.
- Publish a fix within 72 hours for critical reachable issues and within seven days for high-risk issues.
- Publish a concise advisory after an update is available.

These are response targets for this maintainer-run project.

CanonShifter has no telemetry. Security diagnostics stay in the reader's Firefox profile and omit story text, provider responses, and credentials. The reader chooses when to copy and submit them.

## Secret scanning

Gitleaks scans repository history on every push and pull request and also runs weekly. Contributors can run `npm run secrets:scan` after installing the Gitleaks CLI. If a real key is detected, revoke it before removing it from the repository; the value remains exposed in Git history even after a later commit deletes it.

GitHub's own secret scanning and push protection should also be enabled under **Settings → Code security**. Push protection can stop supported credentials before Git accepts the push.
