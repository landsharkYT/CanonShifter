# CanonShifter

CanonShifter lets you rewrite online stories for your own reading in Firefox. It shows the rewrite on the story page and leaves the published work unchanged.

CanonShifter supports:

- Archive of Our Own (AO3)
- `www.fanfiction.net`
- `m.fanfiction.net`
- Literotica's English Current and Classic readers

It works with NanoGPT or another OpenAI-compatible provider that you configure. Provider usage may cost money.

## Install in your own Firefox

### Requirements

- Firefox 140 or newer
- Node.js 24.18.0
- npm 11.16.0
- Git

Clone and build CanonShifter:

```sh
git clone https://github.com/landsharkYT/CanonShifter.git
cd CanonShifter
npm ci
npm run build
```

Then load the unpacked extension into your normal Firefox installation:

1. Open `about:debugging` in Firefox.
2. Select **This Firefox**.
3. Select **Load Temporary Add-on**.
4. Open the cloned repository and select `.output/firefox-mv3/manifest.json`.
5. Accept the requested permissions.

The extension remains installed until you remove it or restart Firefox. This is Firefox's standard development-installation behavior. See Mozilla's [temporary installation instructions](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/).

After changing or updating the source, run `npm run build` again and select **Reload** for CanonShifter on the `about:debugging` page.

### Persistent installation

Create the distributable archive with:

```sh
npm run zip
```

The Firefox archive is written to `.output/canonshifter-<version>-firefox.zip`.

Release and Beta editions of Firefox require Mozilla's signature for permanent installation. Upload the archive to Mozilla Add-ons as an unlisted extension and download the signed `.xpi`. Then open **Add-ons and themes → Settings → Install Add-on From File**.

Mozilla explains the process in its [signing overview](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/) and [self-distributed installation guide](https://extensionworkshop.com/documentation/publish/install-self-distributed/).

Never commit Mozilla signing credentials or provider API keys.

## First-time setup

CanonShifter opens its settings page after installation.

1. Read the privacy disclosure and select **I understand**.
2. Under **Provider & data**, enter the provider base URL, API key, model, and context settings.
3. Select **Save settings**. Saving does not contact the provider.
4. Use **Test connection** when you want to send a small test request. Your provider may charge for it.
5. Under **Sources**, enable the sites you want to use. AO3 starts enabled; FanFiction.net desktop, FanFiction.net mobile, and Literotica request separate permissions.
6. Open a supported story and select the CanonShifter toolbar button.

Enter a transformation instruction, choose the guardrails you want, review the estimated provider usage, and select **Generate**. Longer chapters can use sectioned generation, while **Transform multiple chapters** opens the Range workspace.

For a targeted change, enable **Inline editing mode** after selecting text inside the visible story. CanonShifter treats text before and after the selection as read-only context and saves the result as a complete chapter version.

## Features

- Stream transformed text directly into the supported reading page.
- Keep Source and transformed versions separate.
- Transform one chapter, an exact inline selection, or a chapter range.
- Preserve local version history and choose a reading version per chapter.
- Compare Source and transformed word counts.
- Improve a transformation instruction with the configured provider.
- Export the current reading as EPUB, HTML, Markdown, or plain text.
- Export and restore credential-free CanonShifter backups.
- Pause all transformations and revoke individual source permissions.

## Privacy, credentials, and provider charges

### What gets sent?

CanonShifter sends story text when you start a generation or another AI-backed action. A multi-chapter job may also send earlier chapters for context. Requests go to the provider you configured, whose prices, retention policy, and content rules apply.

### Where is my API key?

Your API key, settings, saved chapters, and unfinished jobs stay in this Firefox profile. API keys are excluded from CanonShifter backups and copied diagnostics. CanonShifter has no telemetry.

Firefox extension storage is not a password manager. Use a restricted provider key when possible and clear it when you no longer need it.

### What may cost money?

Generation, prompt improvement, connection tests, reviews, and repairs can make provider requests. CanonShifter shows an estimate before longer jobs and enforces their spending cap when pricing is known.

Never put a real API key in source code, a committed `.env` file, an issue, a screenshot, a test fixture, or shell history.

## Development and verification

Useful commands:

```sh
npm run dev
npm run verify
npm run test:e2e
npm run security:check
npm run secrets:scan
```

`npm run dev` launches a disposable Firefox development profile. `npm run verify` runs linting, tests, type checking, the production build, and extension lint. Firefox E2E tests require Firefox 140 or newer and GeckoDriver.

Gitleaks scans every push and pull request in GitHub. Install the [Gitleaks CLI](https://github.com/gitleaks/gitleaks#installing) to run `npm run secrets:scan` against Git history or `npm run secrets:scan:working` against current files. A detected credential must be revoked and replaced; deleting it from a later commit does not make the exposed value safe.

Security problems should be reported privately as described in [SECURITY.md](SECURITY.md). Do not include credentials, authorization headers, story text, or provider responses in a report.
