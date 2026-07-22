# Manual release checklist

Run `npm run release:check` from a clean checkout before this checklist. Retain `.output/security-report.json` with the paired extension and source ZIPs.

Use Node 24.18.0 and npm 11.16.0. Install dependencies with `npm ci`, run `npm run security:check`, and continue only from a clean Git worktree. Run browser checks only in a temporary Firefox profile.

`npm run test:e2e` installs the test archive as a temporary add-on and requires Firefox 140 or newer. Set `FIREFOX_BINARY` and `GECKODRIVER_PATH` when they are not on the default paths.

1. Confirm the release report identifies the intended commit, pinned tools, extension/source archives, and SHA-256 hashes. Install that packaged add-on temporarily in Firefox 140 ESR, then complete the primary acceptance scenario.
2. Load the development extension with `npm run dev` and open five public, single-chapter AO3 works: short, medium, and near-context-limit examples.
3. Confirm no story content leaves Firefox before Generate; after Generate, confirm only the configured provider receives it.
4. Opt in to the required NanoGPT smoke test by entering the key in the extension options page. Do not pass the key through a shell command or commit it. Exercise every built-in preset at least once across the five works, including ambiguous/no-op cases, and repeat one short representative case per preset three times on the release MiMo route. Confirm target completion, plot/dialogue/chronology preservation, absence of unrelated edits, valid formatting, fixed-image preservation, and acceptable run-to-run variance. Confirm that Soften selected content cannot start until a content category is supplied. If NanoGPT is unavailable, stop and postpone publication rather than substituting a custom endpoint.
5. Check reload restoration, source/transformed controls, per-work automatic application, global pause, cancellation, stale detection, backup/restore, deletion, author-note hiding, fixed-image preservation, and popup closure/reopening during streaming.
6. Record the release version and date, Firefox version, model, work IDs or other non-sensitive identifiers, preset outcomes, whether usage and saved receipt data appeared, the verified NanoGPT network destination, and any unexpected behavior in the release notes. Do not record story excerpts or credentials. Delete the temporary provider credential when finished.
7. Confirm changing or clearing the provider revoked the previous provider-origin permission and that authenticated provider requests reject redirects.
8. Import malformed, oversized, credential-bearing, and unsafe-markup backup fixtures and confirm each is rejected without changing retained data.
9. Review every accepted build-time vulnerability and stop if an acceptance is expired or its reachability assumptions changed.
