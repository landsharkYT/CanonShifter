# Manual release checklist

Run this after automated checks and only in a temporary Firefox profile.

`npm run test:e2e` requires Firefox Developer Edition (or CI configured to permit temporary unsigned extensions). Set `FIREFOX_BINARY` and `GECKODRIVER_PATH` when they are not on the default paths.

1. Run `npm run build`, `npm run lint:extension`, and `npm run zip`. Install the packaged add-on temporarily in Firefox 140 ESR, then complete the primary acceptance scenario.
2. Load the development extension with `npm run dev` and open five public, single-chapter AO3 works: short, medium, and near-context-limit examples.
3. Confirm no story content leaves Firefox before Generate; after Generate, confirm only the configured provider receives it.
4. Opt in to one NanoGPT smoke test by entering the key in the extension options page. Do not pass the key through a shell command or commit it. Verify both presets on at least four of the five works.
5. Check reload restoration, source/transformed controls, global pause, cancellation, stale detection, backup/restore, deletion, and author-note hiding.
6. Record the Firefox version, model, test work IDs, and any unexpected behavior in the release notes. Delete the temporary provider credential when finished.
