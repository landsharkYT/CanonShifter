# AO3 hardening evidence

The final hardening report is intentionally created only after the code is committed, both supported Firefox runs pass on Linux, and the paid five-work/MiMo matrix is complete. Validate it against `hardening-report.schema.json`, then add a short Markdown summary linking to the JSON report.

The report may contain commit and tool versions, artifact hashes, command outcomes, Firefox versions, non-sensitive AO3 work IDs, preset names, Tag-context choices, scopes, outcome categories, token counts, and charges. It must not contain credentials, author identity, full source URLs, story excerpts, transformed text, raw provider responses, screenshots containing prose, browser profiles, or generated exports.

`extension-lint-allowlist.json` is enforced by `npm run lint:extension`. A new warning, a changed bundle location, or a changed warning count fails that command until reviewed.
