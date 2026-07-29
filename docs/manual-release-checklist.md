# Manual release checklist

Run `npm run release:check` from a clean checkout before this checklist. Retain `.output/security-report.json` with the paired extension and source ZIPs. For Sectioned-generation evidence, rebuild and security-check the candidate with `npm run evidence:build`; the ordinary release archive keeps the feature gate off until this evidence passes.

Use Node 24.18.0 and npm 11.16.0. Install dependencies with `npm ci`, run `npm run security:check`, and continue only from a clean Git worktree. Run browser checks only in a temporary Firefox profile.

`npm run test:e2e` installs the test archive as a temporary add-on and requires Firefox 140 or newer. Set `FIREFOX_BINARY` and `GECKODRIVER_PATH` when they are not on the default paths.

1. Prepare the evidence report.
   - Build the evidence archives and full fixture pack.
   - Run `npm run evidence:init -- docs/verification/<release>-hardening-report.json`.
   - Check the commit, pinned tools, publish candidate, source archive, Evidence Lab archive, fixtures, and SHA-256 hashes.
   - Install the Evidence Lab archive for synthetic checks.
   - Keep the AO3-only publish candidate for the public smoke test.

2. Start the synthetic stories.
   - Run `npm run evidence:stories`.
   - Keep `npm run evidence:stories:serve` running.
   - Open all five works from the printed local index.
   - Use the matching 1M, 262k, or 131k edition of **The Glass Orchard** for each recovery check.
   - Release evidence must use the full fixtures, not `--compact` editions.

3. Check the provider boundary.
   - Before Generate, confirm that no story content leaves Firefox.
   - After Generate, confirm that story content goes only to the configured provider.

4. Run the NanoGPT preset checks.
   - Enter the temporary key in extension settings. Keep it out of commands and Git.
   - Run two suitable checks for every built-in preset through the release MiMo route.
   - For each tag preset, run one check with Tag context and one without it.
   - After prompt wording changes, rerun the affected examples.
   - Check the requested change, plot, dialogue, chronology, formatting, images, and unrelated passages.
   - Reject output containing prompt text, rationale, or a changelog.
   - Confirm that **Soften selected content** requires a content category.
   - Postpone the release if NanoGPT is unavailable.

5. Run the public AO3 smoke test.
   - Install the exact AO3-only publish candidate.
   - Transform at least two chapters of a public AO3 work you own or have permission to use.
   - Record the run as `publicAo3Smoke`.
   - Check reload, Source and Transformed controls, automatic application, pause, cancellation, stale detection, backup and restore, deletion, notes, images, and popup reopening during streaming.

6. Check oversized chapters.
   - On 1M, restart Firefox after a checkpoint and resume.
   - On 262k, repair and re-review one known seam.
   - On 131k, trigger the output limit and use **Retry with smaller sections**.
   - Record call phases, section counts, token totals, charges, and the spending cap from saved receipts.
   - Check for missing or repeated passages, image order, checkpoint recovery, and unexpected provider calls.

7. Finish the report.
   - Record the release date and version, Firefox version, model ID, fixture IDs and hashes, preset outcomes, receipts, route name, and unexpected behavior.
   - Record the route name without its full URL.
   - Leave out story prose, transformed text, prose-bearing screenshots, raw responses, browser profiles, exports, and credentials.
   - Delete the temporary provider key.

8. Change or clear the provider and confirm that the old origin permission is removed. Confirm that authenticated requests reject redirects.

9. Import malformed, oversized, credential-bearing, and unsafe-markup backup fixtures. Confirm that each rejection leaves saved data unchanged.

10. Review every accepted build-time vulnerability. Stop if an acceptance expired or its reachability changed.

11. Set the report status to `passed`. Run `npm run evidence:validate -- docs/verification/<release>-hardening-report.json`. A failed validator blocks the release.
