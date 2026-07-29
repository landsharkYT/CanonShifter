# CanonShifter

CanonShifter is a Firefox extension for creating private, reader-directed variations of online fiction. It displays transformed chapter versions locally without changing the published story.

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

The Firefox archive is written to `.output/canonshifter-<version>-firefox.zip`. Release and Beta editions of Firefox require extensions to be signed by Mozilla before they can be installed permanently. Upload the archive to Mozilla Add-ons as an unlisted extension, download the signed `.xpi`, then use **Add-ons and themes → Settings → Install Add-on From File**.

Mozilla documents this process in its [signing overview](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/) and [self-distributed installation guide](https://extensionworkshop.com/documentation/publish/install-self-distributed/). Never commit Mozilla signing credentials or provider API keys.

## First-time setup

CanonShifter opens its settings page after installation.

1. Read the privacy disclosure and select **I understand**.
2. Under **Provider & data**, enter the provider base URL, API key, model, and context settings.
3. Select **Save** to retain the settings locally. Saving does not test the provider or make a charged model request.
4. Optionally select **Test connection**. The provider may charge for this test.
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

- Story text is sent only to the provider you configure and only after an explicit provider-backed action.
- Multi-chapter continuity can send selected chapters and relevant prior chapter context.
- Credentials, settings, transformed versions, and resumable work are stored locally in Firefox extension storage.
- Provider credentials are not synchronized and are excluded from CanonShifter backups and copied diagnostics.
- CanonShifter sends no telemetry.
- Firefox extension storage is not a dedicated secrets vault. Use a restricted provider key when your provider supports one, and clear it from settings when it is no longer needed.
- Provider pricing, retention, and content policies still apply. Review CanonShifter's cost estimate and spending cap before starting longer jobs.

Do not place real API keys in source files, `.env` files committed to Git, issue reports, screenshots, test fixtures, or shell history.

## Development and verification

Useful commands:

```sh
npm run dev
npm run verify
npm run test:e2e
npm run security:check
```

`npm run dev` launches a disposable Firefox development profile. `npm run verify` runs linting, tests, type checking, the production build, and extension lint. Firefox E2E tests require Firefox 140 or newer and GeckoDriver.

Security problems should be reported privately as described in [SECURITY.md](SECURITY.md). Do not include credentials, authorization headers, story text, or provider responses in a report.
