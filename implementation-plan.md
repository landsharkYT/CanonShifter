# Archived: CanonShifter V1 Implementation Plan

> This plan describes the original AO3-only release and is kept as project history. It is not the current product plan. See [README.md](README.md) for current features and [requirements.md](requirements.md) for the cumulative engineering record.

Status: Ready for one-shot implementation

## Outcome

Deliver one Mozilla-packageable Firefox extension satisfying `requirements.md`: a reader can configure NanoGPT or one custom OpenAI-compatible endpoint, transform one eligible single-chapter AO3 work, read and toggle the saved result in place, and retain or restore local data safely.

This is one implementation pass with internal verification checkpoints, not a roadmap. Deferred features are not scaffolded.

## Implementation order

### 1. Establish the extension shell

- Initialize WXT with Vue 3 and TypeScript.
- Declare Firefox Manifest V3, Firefox 140 minimum version, AO3 work-page matching, required storage permission, optional provider host patterns, and no private-window access.
- Add background, AO3 content-script, popup, and options entry points.
- Establish type checking, linting, unit tests, Firefox build, packaging, and `web-ext lint` commands.

Checkpoint: the unsigned development extension loads in Firefox, identifies an eligible fixture page, and production packaging/linting succeeds.

### 2. Build the framework-neutral core

- Define versioned persisted records for preferences, provider configuration, one transformation per AO3 work, diagnostics, and backup payloads.
- Implement AO3 work-ID normalization, source-segment normalization, source fingerprinting, token/cost estimation, transformation state transitions, and error categories.
- Implement backup export and all-or-nothing restore validation without credentials.
- Implement redacted rolling diagnostics.

Checkpoint: domain, state, storage, migration, quota, and backup tests pass without a browser UI.

### 3. Implement the AO3 boundary

- Recognize publicly accessible single-chapter work pages and reject every excluded page type.
- Extract the story body, structured beginning/end notes, safe formatting segments, and fixed image placeholders.
- Preserve the live source DOM for immediate restoration.
- Render transformed segments through the formatting allowlist and sanitizer.
- Mount the compact in-page state control without inheriting or disturbing AO3 page behavior.

Checkpoint: synthetic AO3 fixtures cover eligibility, notes, formatting, images, alternate URLs, malformed structure, and malicious transformed markup.

### 4. Implement provider setup and communication

- Implement NanoGPT catalog loading and one custom OpenAI-compatible configuration.
- Request only the exact provider origin during reader-initiated connection testing.
- Run a minimal completion-based test before enabling transformation.
- Compose the higher-priority transformation contract, reader instruction, and structured untrusted story payload.
- Disable tools, browsing, URL fetching, and unsupported provider behavior.
- Implement cancellation, timeout, response parsing, usage reporting, and atomic validation.

Checkpoint: the fake provider covers successful and every specified failure response; no test calls a live or paid service.

### 5. Complete the reader workflow

- Build first-run disclosure and acknowledgement.
- Build provider setup, privacy, backup/restore, credential clearing, delete-all, and diagnostics controls in options.
- Build popup eligibility, pause, page toggle, note hiding, the two presets, custom instruction, estimates, generate/cancel, progress, errors, stale actions, and storage management.
- Connect background-owned request state so closing UI or the source tab does not cancel work.
- Enforce the single global request slot and global pause semantics.
- Reapply only matching saved transformations on reload; expose stale and unsaved states exactly as required.

Checkpoint: the complete happy path works against fixtures and the fake provider after popup closure and page reload.

### 6. Harden and release-check

- Run unit, fixture, provider, storage, Vue component, accessibility, and Firefox ESR end-to-end suites.
- Inspect extension network traffic and built artifacts for accidental content, credentials, remote code, or undeclared endpoints.
- Verify permission denial/revocation, cancellation, stale source, storage quota, corrupt backup, and malicious output paths.
- Run the five-work manual checklist and an opt-in NanoGPT smoke test.
- Build the Mozilla Add-ons submission archive and retain human-readable source for review.

Checkpoint: every requirement in the first-release success gate is evidenced and no critical/high security, privacy, or data-loss defect remains.

## Suggested module boundaries

- `ao3`: page eligibility, work identity, extraction, source preservation, and rendering.
- `transformation`: presets, prompt contract, state machine, preflight, output validation, and cancellation.
- `provider`: active configuration, NanoGPT catalog, compatible transport, permissions, and response normalization.
- `retention`: versioned records, atomic replacement, stale/unsaved behavior, deletion, backup/restore, and diagnostics.
- `ui`: Vue surfaces that consume the modules above through typed background/content messages.

These are V1 ownership boundaries, not a plugin architecture. Add no unused generic site, provider, export, history, queue, or synchronization abstraction.

## One-shot definition of done

- `requirements.md` is implemented without promoting any deferred feature.
- The primary acceptance scenario and first-release success gate pass.
- The packaged extension targets Firefox 140 ESR or newer, passes `web-ext lint`, and is ready for Mozilla signing.
- `CONTEXT.md` remains implementation-free, and any newly discovered hard-to-reverse tradeoff is recorded as a short ADR.
