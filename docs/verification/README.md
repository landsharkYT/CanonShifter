# AO3 hardening evidence

The final hardening report is created only after the code is committed, both supported Firefox runs pass on Linux, and the paid five-work/MiMo matrix is complete. The report is release evidence, not a test log: keep exact outcomes and totals, but no credentials or story content.

## Workflow

1. From a clean checkout at the release commit, use Node 24.18.0 and npm 11.16.0 and run `npm ci`.
2. Build and security-check the exact feature-enabled evidence archives with `npm run evidence:build`.
3. Create a credential-free draft with `npm run evidence:init -- docs/verification/<release>-hardening-report.json`. The command requires a clean worktree, both archives, and a feature-enabled build attestation; it then records the commit, tool versions, and archive hashes. It refuses to overwrite a report unless `--force` is supplied.
4. Run the deterministic Firefox suite on Firefox 140 ESR and current stable. Its instrumented fixture archive is isolated under `.output/e2e/`, so these commands cannot overwrite the attested release archives. The suite exercises the 1M restart/resume path, the 262k targeted seam-repair path, and the 131k smaller-section retry path:

   ```sh
   CANONSHIFTER_REQUIRE_FIREFOX_140_ESR=1 FIREFOX_BINARY=/path/to/firefox-esr GECKODRIVER_PATH=/path/to/geckodriver npm run test:e2e
   FIREFOX_BINARY=/path/to/firefox-stable GECKODRIVER_PATH=/path/to/geckodriver npm run test:e2e
   ```

5. Complete the live-provider worksheet in [the manual release checklist](../manual-release-checklist.md). Populate all `works`, `presetChecks`, and `sectionedExamples` from saved receipts, using one row per distinct paid run; `aggregateChargeUsd` must equal the sum of those rows. Mark `status` as `passed` only when every gate passes.
6. Run `npm run evidence:validate -- docs/verification/<release>-hardening-report.json`. The validator checks the schema and qualitative matrix, reconciles recorded charge categories, and verifies HEAD plus the local archive hashes and build attestation. The evidence report may be the checkout’s sole uncommitted file. Commit the validated JSON and a short Markdown summary linking to it.

The deterministic loopback-provider suite proves browser integration, restart recovery, checkpoint retention, bounded seam repair, smaller-section retry, and the three Context profile selections without spending money. It does not replace the paid MiMo run: model quality, real usage reporting, provider routing, and charge behavior remain live-release gates.

The report may contain commit and tool versions, artifact hashes, command outcomes, Firefox versions, non-sensitive AO3 work IDs, preset names, Tag-context choices, scopes, outcome categories, token counts, and charges. It must not contain credentials, author identity, full source URLs, story excerpts, transformed text, raw provider responses, screenshots containing prose, browser profiles, or generated exports.

`extension-lint-allowlist.json` is enforced by `npm run lint:extension`. A new warning, a changed bundle location, or a changed warning count fails that command until reviewed.
