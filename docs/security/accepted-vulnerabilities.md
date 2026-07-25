# Accepted build-time vulnerabilities

These exceptions apply only to local development and release tooling. They do not permit a vulnerable package or reachable vulnerable behavior in the shipped extension. Every release must review them, and renewal requires a fresh reachability assessment.

Owner: `landsharkYT`  
Unless a section says otherwise, accepted: 2026-07-20
Expires: 2026-10-18

## GHSA-xcpc-8h2w-3j85 — adm-zip resource exhaustion

`adm-zip` is reached through Firefox profile tooling and processes only locally controlled browser/build archives in CanonShifter's workflow. It is absent from the packaged extension, receives no reader or website input, and currently has no safe maintained resolution in the WXT toolchain.

## GHSA-395f-4hp3-45gv — shell-quote quadratic denial of service

`shell-quote` is reached through the Firefox runner and processes only maintainer-controlled launcher arguments. It is absent from the packaged extension, receives no reader, story, provider, or backup input, and currently has no safe maintained resolution in the WXT toolchain.

## GHSA-ph9p-34f9-6g65 — tmp path traversal

`tmp` is reached through development browser-launch tooling and receives only tool-generated or maintainer-controlled temporary-file parameters. It is absent from the packaged extension and currently has no safe maintained resolution in the WXT toolchain.

## GHSA-g7r4-m6w7-qqqr — esbuild Windows development-server file read

The affected esbuild copy is used only by WXT development tooling. CanonShifter's release workflow is Linux, does not expose the development server to untrusted networks, and does not ship esbuild in the extension. A maintained dependency update should replace this exception when WXT adopts the fixed esbuild release.

## GHSA-w5hq-g745-h8pq — uuid buffer bounds check

The affected `uuid` copy is reached only through WXT's local desktop-notification tooling. CanonShifter does not invoke the affected UUID buffer API, and neither `uuid` nor `node-notifier` is present in the packaged extension. The exception should be removed when WXT's launcher dependency adopts a fixed notification stack.

## GHSA-mh99-v99m-4gvg — brace-expansion memory exhaustion

Accepted: 2026-07-25
Expires: 2026-10-18

The compatible 5.x copy used by TypeScript ESLint is upgraded to patched version 5.0.8. The remaining affected 1.1.16 and 2.1.2 copies are transitive dependencies of ESLint, Vue typechecking, and Firefox packaging tools whose current dependency ranges do not accept 5.x. They process only repository-controlled file patterns during local verification and packaging; no reader, story, provider, backup, or website input reaches them. `brace-expansion` is absent from the packaged extension and the release security gate checks both bundle inventory and artifact text for it. Remove this exception when the maintained 1.x/2.x dependency chains adopt patched releases.

## Aggregate audit entries

Current npm audit entries for `firefox-profile`, `fx-runner`, `node-notifier`, `web-ext`, `web-ext-run`, WXT, and `@wxt-dev/module-vue` are dependency effects of the root advisories above rather than separate vulnerabilities. They are accepted only to the same extent and until the same expiration date.
