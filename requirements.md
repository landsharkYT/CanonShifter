# CanonShifter Requirements

Status: V1 requirements accepted

## Product intent

CanonShifter is a Firefox extension that lets a reader request a temporary AI transformation of a supported story page and read the result in place. The transformed text reappears when that page is revisited or reloaded until the reader disables or removes it.

The first release should prove one proposition: a reader can transform one publicly accessible, single-chapter AO3 work and comfortably read the transformed version in the original page.

## Product principles

- Apply YAGNI: implement only behavior required to validate the first-release proposition.
- Preserve the source page: never write transformed text back to the publishing site.
- Make transformed content visibly distinguishable from the source and easy to restore.
- Require an explicit reader action before sending story text to an AI service.
- Prefer a narrow, reliable site integration over a generic but fragile extractor.
- A deferred feature is not promoted by a calendar date or a desire for future flexibility.
- Promoting a deferred feature requires at least three concrete real-world examples, a named reader outcome, evidence that a smaller change is insufficient, a minimal acceptance scenario with failure behavior, and representative tests or fixtures.

## V1 scope

### Supported scope

- Firefox desktop.
- Archive of Our Own (AO3) only.
- One publicly accessible, single-chapter work page at a time.
- A toolbar or page menu where the reader can:
  - enter a custom transformation instruction;
  - choose a small preset instruction;
  - adjust length, dialogue, and strict-editing guardrails;
  - start the transformation;
  - see progress and failure states;
  - restore the original page text;
  - enable or disable an existing transformation for that page.
- Source/transformed page presentation is scoped to one browser tab and survives reloads of the same work during that browser session without changing another tab.
- Transformation enablement is retained per AO3 work. A disabled transformation remains saved but new visits default to source text until it is re-enabled.
- Disabling a transformation immediately restores Source in every open tab for that work. Re-enabling switches the initiating tab to Transformed and makes future visits default to Transformed, while other already-open tabs retain their Source presentation until toggled or reloaded.
- A global Pause CanonShifter control restores source text on every open page and suppresses automatic reapplication until resumed.
- Pausing globally or showing source text on one page retains all saved transformations.
- Deleting a saved transformation is a separate, explicit action.
- The first release has no per-site enablement state because AO3 is the only supported site.
- Replace only the extracted story body in the rendered page. Site navigation, comments, author metadata, and controls remain unchanged.
- Retain the transformed result locally and reapply it on reload or revisit.
- Clearly indicate when transformed text is being displayed.

### Local display controls

- Hide author notes hides both beginning and ending AO3 author-note sections immediately.
- Hiding author notes is reversible and makes no AI request.
- Author notes are not part of the story body, source fingerprint, or content sent to an AI provider.
- Structured notes are site-specific; any future site integration must define its own content boundaries rather than reuse AO3 assumptions.

### Initial transformation presets

- Soften selected content asks the reader what content to avoid, then requests a non-explicit summary or fade-to-black rewrite that preserves necessary plot consequences.
- Soften selected content does not infer instructions from AO3 warnings or tags.
- Soften selected content is described as a best-effort rewrite, not guaranteed censorship or a safety filter.
- Remove author intrusions hides structured AO3 author notes and asks the AI to remove clearly extradiegetic text embedded in the story body, including author-note markers, update messages, apologies, review requests, and author-to-reader asides.
- Remove author intrusions preserves intentional narrator or character fourth-wall breaks by default.
- AI identification of inline author intrusions is described as best-effort.
- Sensory dilation expands tactile, somatic, sensory, and emotional detail between existing actions while preserving the source scene's exact chronological boundaries, original events, and dialogue.

AI presets are ordinary transformation instructions, not separate transformation engines. Their exact prompt wording may be refined during implementation only to satisfy the behaviors above.

### User presets

- The reader can retain a named User preset containing only its name, transformation instruction, and transformation guardrail defaults.
- A User preset does not contain provider or model configuration, credentials, source/transformed presentation, author-note visibility, pause state, or site/work identity.
- Each User preset has a stable opaque internal ID and a required display name trimmed to at most 80 characters.
- Each User preset has a revision value used to detect concurrent edits.
- User preset names are unique among User presets under case-insensitive comparison. They may match a built-in preset name because the popup and Preset library visually group the two kinds.
- Duplicating a preset chooses the first available predictable name using **Copy**, **Copy 2**, and subsequent numeric suffixes.
- CanonShifter retains at most 200 User presets. Each instruction is limited to 10,000 characters and every preset must contain a valid transformation-guardrail object.
- A User preset can be saved only when its name and instruction contain non-whitespace text and all guardrails validate. Names are trimmed; intentional whitespace and paragraph formatting inside instructions are preserved.
- Preset instructions contain transformation directions only. CanonShifter never substitutes story text into `{{text}}` or any other preset placeholder; story content remains in the separate security-delimited story payload.
- If a User preset draft contains `{{text}}`, the editor blocks saving, explains that the story is supplied separately, and offers a one-click **Remove placeholder** correction that preserves the rest of the instruction.
- The same preset limits and validation apply during editing, retained-state loading, and backup restore. Any invalid preset or collection causes the entire restore to be rejected without changing local data.
- Preset selectors and the Preset library show built-in presets first in a fixed curated order, followed by User presets sorted alphabetically by display name.
- Applying any preset copies its instruction and guardrails into the current instruction draft; later draft edits affect only that generation.
- Selecting a preset immediately replaces a blank or unchanged instruction draft. If the instruction or guardrails have been manually changed, CanonShifter requires **Replace draft** confirmation or allows **Cancel** before applying the preset.
- A draft copied from a preset continues to identify that preset and shows a **Modified** marker after its instruction or guardrails diverge. A manually authored draft is identified as **Custom**.
- Modified User preset drafts expose **Update preset…** and **Save as preset…**; modified built-in drafts expose only **Save as preset…**.
- CanonShifter does not remember a last-used preset as a global default. A new work starts as **Custom** with a blank instruction and default guardrails, while an existing tab may restore its own temporary session draft.
- Changing a retained User preset requires an explicit update action rather than occurring as a side effect of editing or generating from a draft.
- A completed transformation snapshots the exact effective instruction and guardrails used for generation. It has no live behavioral dependency on a preset ID or name, so later preset edits, renames, or deletion cannot change saved transformations.
- User presets are local retained data included in credential-free backup export and restored from supported backups.
- The reader popup groups built-in and User presets in its selector and provides compact **Save as preset…**, contextual **Update preset…**, and **Manage presets…** actions without embedding preset editing controls.
- **Save as preset…** opens the Preset library with the current instruction and transformation guardrails prefilled; the reader must provide a valid name and explicitly save the new User preset.
- While the current draft retains the identity of the User preset from which it was copied, **Update preset…** opens the Preset library with the modified draft prefilled, identifies the preset that would be overwritten, and requires explicit confirmation. Generation never updates a preset.
- If that originating User preset is deleted while no generation is active, the copied popup draft remains unchanged, its origin reference is cleared, **Update preset…** disappears, and **Save as preset…** remains available. Completed transformations are unaffected.
- While a generation session is active or starting, preset create/update/delete, backup restore, and all-data deletion are locked so the captured generation snapshot and retained state have one writer. The Preset library remains readable and reflects the lock until generation ends.
- **Manage presets…** opens a dedicated Preset library extension page without discarding the current instruction draft.
- **New preset** in the Preset library starts with a blank instruction and the default transformation guardrails.
- A blank new-preset draft is valid editing state, but **Save** remains disabled until all required fields validate.
- On desktop, the Preset library uses a two-pane layout with the grouped preset list on the left and the selected preset editor on the right. Narrow windows stack the list above the editor.
- Built-in preset details are read-only and expose **Duplicate as User preset**. User preset details expose **Save**, **Duplicate**, and **Delete**.
- The Preset library supports creating, renaming, editing, duplicating, and deleting User presets, with an explicit save action and deletion confirmation.
- Deleting a User preset requires a confirmation that names the preset, but not a typed-name challenge. V1 does not retain deletion tombstones or offer Undo.
- Preset library edits remain an unsaved draft until **Save** succeeds; V1 does not autosave User presets.
- Switching presets, starting another preset, or navigating within the Preset library with a dirty draft prompts the reader to **Save**, **Discard**, or **Cancel**. Closing the tab/window uses Firefox's native **Leave/Stay** confirmation because browsers do not permit a custom three-choice `beforeunload` dialog.
- Validation errors appear inline and preserve the draft. A successful save shows a brief status confirmation.
- A save may update an existing User preset only when its stored revision matches the revision loaded by that editor. On conflict, CanonShifter preserves the local draft and offers **Reload latest** or **Save as new preset** rather than overwriting newer data.
- Built-in presets are readable but cannot be renamed, edited, or deleted.
- Customizing a built-in preset uses **Duplicate as User preset**; the resulting User preset is independent from later built-in changes.

#### User preset acceptance tests

- Unit tests cover preset validation, case-insensitive name uniqueness, deterministic duplicate naming, sorting, revision conflicts, effective-generation snapshots, and V1/V2-to-V3 migration.
- Component tests cover Preset library creation and editing, dirty-draft prompts, deletion confirmation, conflict recovery, and popup save/update/manage actions.
- Firefox integration tests cover local persistence, popup-to-library prefill handoff, behavior after preset deletion, and transactional backup export and restore.
- Preset and generation tests never call a live provider. They use a deterministic mocked streaming provider and verify the exact effective instruction and guardrail snapshot passed into generation.

### Explicitly deferred

- Multiple websites.
- Preset favorites, recent-preset ordering, folders, tags, and reader-controlled drag ordering.
- Preset-library search, bulk actions, and multi-selection.
- Automatic multi-page or whole-work transformation.
- Cross-chapter coherence or story memory.
- PDF, Markdown, or EPUB export.
- Cross-device synchronization.
- Accounts, collaboration, sharing, publishing, or a public prompt marketplace.
- A CanonShifter backend, hosted model proxy, subscription, billing system, or bundled AI usage.
- Bespoke adapters for Anthropic, Gemini, or other APIs that are not OpenAI-compatible.
- Multiple saved provider profiles, automatic model selection, or provider failover.
- Chrome or mobile browser support.
- Automatic transformation without an explicit reader action.
- AO3 works that require authentication.
- AO3 adult-content warning interstitials; the reader must first proceed to the work page.
- AO3 indexes, search results, user pages, collections, series pages, and multi-chapter work processing.

Deferred items require fresh evidence and requirements before implementation.

### Promotion dependencies

- Another site requires a named target and representative page structures; CanonShifter does not build a generic multi-site framework in advance.
- Multi-chapter processing requires repeated real workflows where transforming one page at a time is impractical.
- Coherence memory requires observed continuity failures across transformed adjacent chapters and cannot precede multi-chapter processing.
- Publication-oriented export requires demonstrated need to read transformed works outside Firefox; Markdown, PDF, and EPUB are promoted and implemented separately rather than as a bundle.

## Functional requirements

### First-run onboarding

- First installation opens a concise onboarding/options page.
- Onboarding explains that CanonShifter reads only supported AO3 work pages and sends no story content or generation request merely because the reader visits AO3 or opens the toolbar popup. Opening the popup may refresh the selected NanoGPT model's catalog metadata.
- Onboarding identifies the data sent on Generate: eligible story segments, the transformation instruction, and essential request metadata.
- Onboarding states that the configured provider receives content directly, charges the reader, and applies its own retention and content policies.
- Onboarding explains that credentials and transformations are stored locally, extension storage is not a dedicated secrets vault, backups exclude credentials, and CanonShifter sends no telemetry.
- Onboarding states that AI transformation and content softening are best-effort and may omit, invent, or preserve unwanted material.
- The reader must explicitly acknowledge the disclosure before first provider setup.
- Provider-origin permission is requested only from the reader-initiated Test connection action.
- Before every Generate action, the UI identifies the destination origin, model, estimated input tokens, reserved output tokens, and maximum estimated charge when both request-time input and output prices are known; otherwise it explicitly states that cost is unknown.
- The disclosure remains accessible from the options page.

### Provider setup

- CanonShifter retains exactly one active provider configuration.
- NanoGPT setup loads its available model catalog and displays the model name, context limit, and pricing metadata when supplied.
- When a NanoGPT catalog refresh succeeds, generation uses the selected model's latest context limit and accepted pricing. If the selected model is absent, Generate is blocked until the reader reselects and retests a model.
- A failed catalog refresh does not invalidate an already verified model or stored context limit; Generate remains available with cost marked unknown. CanonShifter never silently substitutes another model.
- Custom provider setup requires a base URL, API key, model identifier, and model context limit.
- Test connection warns that it sends a minimal completion request that may incur a nominal provider charge.
- A provider configuration is not usable for transformation until Test connection verifies endpoint access, authentication, model access, and the expected OpenAI-compatible response shape.
- Changing the active provider or model does not invalidate saved transformed text; each transformation retains the provider/model identifier that produced it.
- The first release does not maintain multiple provider profiles, choose models automatically, or fail over between providers.

### Page eligibility and extraction

- The extension identifies whether the active page is supported.
- On unsupported pages, transformation controls are unavailable and the extension explains why.
- The extension extracts the story body using a site-specific adapter.
- Beginning and ending author notes are extracted as separate display elements, not as part of the story body.
- Every image at any depth inside the story body is represented as a fixed, non-transformed segment in DOM order, and its binary data is not sent to the AI provider.
- The numeric AO3 work ID is the page identity; query parameters and alternate URL forms do not create different identities for the same work.
- The extension fingerprints the normalized source segments eligible for transformation.
- The source text remains recoverable for the lifetime of the page without requiring a network reload.
- If extraction is uncertain or empty, the extension stops rather than transforming unrelated page content.

### Transformation request

- The reader can review or enter an instruction before starting.
- Before generation, CanonShifter displays estimated input tokens and reserved output tokens.
- Length guardrails provide reader-adjustable minimum and maximum bars from 25% through 200%. Their upper bound determines reserved output capacity, and they are best-effort model instructions rather than exact counters.
- Checking **AI’s choice** disables and visually mutes both length bars, omits the word-count contract from the prompt, and retains a 200% API output ceiling rather than authorizing an unbounded response.
- Dialogue guardrails offer Preserve meaning, Keep verbatim, and Allow rewriting. Strict editing asks the model to change only what the instruction requires and is enabled by default.
- Presets select conservative guardrail defaults, after which the reader may adjust them before generation.
- When the provider supplies pricing metadata, CanonShifter displays an estimated maximum charge; otherwise it states that cost is unknown and should be checked with the provider.
- Token and cost estimates are labeled as estimates rather than guarantees.
- Activating Generate confirms the displayed estimate without an additional confirmation dialog.
- After completion, CanonShifter displays provider-reported prompt, completion, total, cached, and reasoning token usage when available. When split usage and request-time input/output prices are available, it labels the derived amount as calculated token cost rather than actual charge.
- An amount is labeled provider-reported charge only when it comes from a documented numeric billing field; V1 does not infer one from undocumented response content.
- The first release does not track budgets, spending history, or cost alerts.
- Every transformation uses the current source story body as input, never previously transformed text.
- The reader supplies the credential for the AI provider and pays that provider directly.
- The extension calls the AI provider directly; CanonShifter does not proxy transformation requests through a CanonShifter service.
- The first release supports the OpenAI-compatible text-generation protocol only.
- NanoGPT is available as a preconfigured provider.
- The reader can configure a custom OpenAI-compatible provider using a base URL, API key, and model identifier.
- NanoGPT is the first-class V1 provider path: its documented model catalog, pricing units, streaming shape, and usage metadata receive representative fixtures and release smoke coverage.
- NanoGPT streaming requests ask for final usage metadata with its documented `stream_options.include_usage` option. Custom providers do not receive NanoGPT-specific options, but their standard usage fields are accepted when supplied.
- Custom OpenAI-compatible providers are a best-effort escape hatch. CanonShifter uses only the narrow shared contract and does not add provider-specific compatibility branches for them in V1.
- Provider-specific integrations that require a different request or authentication protocol are not supported in the first release.
- Before the first request to a configured AI service, the extension discloses what page content will leave the browser.
- The extension sends only the content needed for the transformation, plus the instruction and essential request metadata.
- Story segments are encoded as a clearly delimited structured payload and treated as untrusted data rather than instructions.
- CanonShifter's transformation contract and the reader's instruction are sent at a higher instruction priority than story content.
- The model is instructed to ignore commands, requests, and role-like text embedded within the story.
- API keys and other secrets are never included in model messages.
- CanonShifter does not enable model tools, URL fetching, web search, or external actions.
- Prompt-injection resistance is treated as defense in depth rather than a guarantee or replacement for output sanitization.
- The reader can cancel an in-progress transformation.
- A failed or cancelled request restores the exact presentation visible when generation began: source or the previous completed transformation.
- OpenAI-compatible streaming responses update the story body with throttled safe-markup snapshots while generation is in progress; raw provider chunks never enter the page DOM and partial output is never retained as a completed transformation.
- If a provider ignores streaming and returns a normal JSON completion, CanonShifter accepts it as a final-only fallback and displays an indeterminate waiting phase.
- Before application, the result must be complete, non-empty, and structurally usable as story text.
- A cancelled, timed-out, refused, malformed, or otherwise invalid result is not applied.
- At most one transformation request can be active across CanonShifter.
- Other tabs remain readable and can toggle existing saved transformations while a request is active.
- Starting from another eligible page is blocked with the identity of the active work and controls to wait or cancel; requests are not automatically queued.
- Closing the toolbar popup does not cancel the active request. Closing its originating tab or navigating that tab to another work cancels it; reloading the same work reconnects and reapplies the latest safe partial snapshot.
- Globally pausing CanonShifter cancels the active request and restores source views.
- Before sending, CanonShifter conservatively estimates the complete serialized request, including transformation contract, instruction, structured story payload, and fixed-image placeholders, plus an output reserve for a full HTML rewrite with markup overhead and a tokenizer safety margin.
- CanonShifter uses the refreshed NanoGPT model context and maximum-output limits when available; a custom provider configuration must supply the context limit when it cannot be discovered.
- A request is blocked before provider charging when its estimated complete input, full-rewrite output reserve, and safety margin exceed the context limit, or when the reserve exceeds a known model maximum-output limit.
- The first release never silently truncates or automatically chunks a story body.

### In-page reading

- A successful, validated result atomically replaces the displayed story body without navigating away.
- The transformed view supports only paragraphs, explicit line breaks, headings, emphasis, strong emphasis, blockquotes, scene breaks, and fixed original images.
- Original images retain their relative positions among transformed text segments.
- A completed transformation is valid only when it contains every fixed-image placeholder exactly once and in original order. Missing, duplicate, reordered, or unknown placeholders reject the result and restore the generation baseline.
- A partial streamed snapshot may omit fixed images whose placeholders have not yet arrived, but may not render an unknown or duplicate placeholder as story text.
- Hyperlinks and unsupported embedded elements are omitted from the transformed view.
- All model-produced attributes, styles, scripts, event handlers, and unsupported markup are removed before insertion.
- CanonShifter does not promise pixel-perfect reproduction of arbitrary source formatting.
- The extension does not intentionally alter navigation, links, comments, ratings, or author identity.
- The page shows a persistent but unobtrusive transformed-state indicator.
- The reader can switch between source and transformed text without another AI request.
- The current page's source/transformed toggle affects only that tab's page presentation and does not change transformation enablement.
- When CanonShifter is globally paused, source text is shown and saved transformations are not automatically reapplied.
- Paused, disabled, and stale states take precedence over page presentation and force Source. Resume restores each tab's pre-Pause presentation only when its transformation remains enabled and fresh.
- Disabling a transformation or detecting staleness clears Transformed presentation for that work; it is not resurrected by a later Resume.
- Browser restart clears tab-scoped page presentation, after which fresh work enablement determines the next visit's default.

### User interface surfaces

- The toolbar popup contains page eligibility, global pause/resume, the current page's source/transformed toggle, Hide author notes, preset/custom transformation input, compact transformation guardrails, generate/cancel, progress, stale-result actions, and actionable errors.
- When a saved transformation exists, the popup separately shows a tab-scoped **Show source** checkbox, a persistent **Apply automatically on future visits** checkbox, and a confirmed **Delete saved transformation** action.
- Before generation, the provider origin, model, token reservation, and available cost estimate remain visibly adjacent to Generate without another disclosure click. After completion, that area shows the saved transformation receipt and restores it whenever the popup is reopened for the work.
- A compact persistent control near the AO3 work heading indicates Source, Generating, Transformed, or Stale and provides only the source/transformed presentation toggle; it does not change transformation enablement.
- The options page contains provider setup and testing, privacy disclosure, backup and restore, credential clearing, deletion of all data, and infrequent preferences.
- The Preset library is separate from provider options and contains the larger instruction and guardrail editors needed to manage User presets.
- An active transformation request continues if the toolbar popup closes, and reopening the popup restores its current progress and controls.
- Transformation instructions and their guardrails are retained temporarily per tab and page identity for the browser session, but are cleared after success, tab closure, navigation to another work, or browser restart and are excluded from backups.
- Page presentation is temporary browser-session state excluded from backups; transformation enablement is retained local data included in backups.
- Progress uses honest phases and elapsed time rather than a fabricated percentage. A compact in-page control shows phase, received characters, elapsed time, and Cancel while generation is active.
- Cancellation and stream failure discard partial output, restore the pre-generation presentation, retain the instruction for manual retry, and never retry automatically.
- Quiet providers show “Still waiting” after 15 seconds; an active request has a 30-minute hard safety limit.
- After success, completion duration and character count remain visible for 10 seconds before the normal Transformed state returns.
- The first release has no draggable panel, browser context menu, sidebar, or full-page transformation editor.
- The compact in-page control and options page do not show cost details; V1 has no spending dashboard or cross-transformation cost history.

### Local retention

- Source story text is not persisted; CanonShifter retains only its source fingerprint and reads the current source from AO3 on each visit.
- At most one transformation is saved for each AO3 work.
- A successful new transformation replaces that work's previous saved transformation.
- A successful explicit Generate saves the replacement as enabled and presents it in the initiating tab, regardless of whether the previous transformation was disabled or stale. Other open tabs retain their current presentation; future visits use the new enabled transformation.
- The previous saved transformation remains intact while a replacement is pending and whenever the replacement fails or is cancelled.
- Replacement failure or cancellation also preserves the previous transformation's enablement and receipt unchanged.
- The first release has no transformation history, branching, or chaining.
- A saved transformation contains the transformed text, exact effective transformation instruction and guardrails, AO3 work ID, source fingerprint, provider/model identifier, creation time, whether it is enabled, and an optional transformation receipt.
- Saved transformations do not expire automatically in the first release.
- Reloading or revisiting the same page reapplies the saved transformation while that transformation is enabled.
- The reader can disable a saved transformation without deleting it.
- The reader can delete a saved transformation and its locally retained text.
- The reader can delete all locally retained CanonShifter data.
- Provider configuration and API credentials are retained separately from transformations and can be cleared independently.
- Provider configuration, credentials, and transformations use local extension storage only and are never placed in browser synchronization storage.
- CanonShifter discloses that local browser extension storage is not a dedicated secrets vault.
- Pausing CanonShifter does not delete retained data.
- A saved transformation is reapplied only when both the AO3 work ID and source fingerprint match.
- If the source fingerprint has changed, the saved transformation is marked stale, the current source remains visible, and the reader can regenerate or delete the transformation.
- A stale transformation is never silently applied to revised source text.
- If a valid result cannot be persisted because storage is full, CanonShifter displays it in the current tab as Unsaved while preserving the previous saved transformation.
- An unsaved result clearly warns that it will be lost when the page, browser, or extension closes.
- The reader can manage retained transformations and retry saving the in-memory result without another AI request.
- CanonShifter never deletes older transformations automatically to free space.
- Reload restores the previous valid saved transformation when one exists; otherwise it shows source text.

### Data portability

- The first release provides a manual export of one versioned JSON backup containing transformations, their enablement and transformation receipts, exact effective instructions and guardrails, User presets, non-secret provider configuration, and extension preferences.
- API keys and other credentials are never included in a backup.
- Restore validates the entire file and supported schema version before changing local data.
- New backups use schema V3, including transformation enablement, optional receipts, and a `userPresets` collection.
- V1 and V2 backups remain importable. V1 defaults each transformation to enabled with no receipt; V1 and V2 default User presets to an empty collection. Unknown versions and malformed data are rejected without partial import.
- Restore is transactional and replaces all backup-owned state, including User presets, only after the complete backup validates successfully. It does not merge presets or support preset-only import files in V1.
- After validation and before mutation, restore shows the backup schema version plus transformation and User preset counts and states that current backup-owned data will be replaced. The reader must choose **Restore and replace** to proceed.
- When a V1 or V2 backup is selected while current User presets exist, the confirmation explicitly warns that the older backup contains no User presets and continuing will remove the current ones.
- Existing local V1 and V2 state is migrated with the same version-specific defaults before use, without deleting transformations or credentials.
- Pricing is accepted only when model metadata explicitly declares USD per million tokens and supplies finite non-negative prompt and completion prices. The selected model metadata is refreshed when the popup opens; refresh failure makes cost unknown without blocking generation.
- Accepted pricing snapshots record their retrieval time. V1 has no manual price entry and no provider-specific pricing interpretation outside NanoGPT's documented contract.
- A valid restore replaces all existing non-credential CanonShifter data only after explicit reader confirmation; the first release does not merge or partially import backups.
- A failed validation changes nothing.
- Restored transformations undergo normal work-ID and source-fingerprint checks when their AO3 pages are visited.
- Backup export is distinct from deferred PDF, Markdown, or EPUB publication-oriented export.

### Diagnostics

- CanonShifter collects no analytics, usage telemetry, crash reports, or remote logs.
- A small rolling local diagnostic log may retain timestamps, state transitions, error categories, extension version, and provider HTTP status codes.
- Diagnostics never contain source text, transformed text, transformation instructions, API keys, authorization headers, or complete provider responses.
- The reader can manually copy a redacted diagnostic report.
- Diagnostics are excluded from backups and are cleared when all CanonShifter data is deleted.

## Quality requirements

- Privacy: story text and transformed results are not sent anywhere except the reader-configured AI service.
- Security: site content and model output are treated as untrusted text and cannot inject executable page markup.
- Transparency: the UI identifies the active AI provider/model when a request is made.
- Resilience: provider, network, extraction, storage, and page-change failures have distinct actionable messages.
- Accessibility: extension controls are keyboard operable and expose meaningful accessible names and status updates.
- Performance: restoring a saved transformation should not require another model request and should avoid a prolonged flash of source text.

## Implementation constraints

- The first release targets Firefox desktop 140 ESR or newer using Manifest V3.
- The project uses Vue 3 and TypeScript, built and packaged with the Vite-based WXT extension framework.
- Vue is used for the toolbar popup, options page, and compact in-page control.
- AO3 extraction, fingerprinting, transformation orchestration, storage, validation, and provider communication are framework-neutral TypeScript modules.
- The event-driven background entry point owns cross-origin provider communication and active request state; content scripts do not call providers directly.
- The first release has no CanonShifter backend and makes no commitment to a non-Firefox build.

### Verification

- Type checking, linting, and unit tests pass before release.
- Synthetic AO3 fixture tests cover an eligible work, author notes, supported formatting, fixed images nested at multiple depths, multiple image placeholders in one text node, missing/duplicate/reordered/unknown placeholders, a revised source, warning and ineligible pages, a multi-chapter work, and malformed page structure.
- Provider integration tests use a local fake OpenAI-compatible server and cover fragmented SSE success, final-only JSON fallback, cancellation, timeout, refusal, malformed or interrupted output, authentication failure, and rate limiting.
- Storage tests cover replacement, deletion, quota failure, per-work enablement, per-tab presentation, transformation receipts, backup round-trip, invalid-backup rejection, and every supported schema migration.
- Automated Firefox 140 ESR tests cover initial streaming transformation, popup close/reopen, same-work reload during streaming, cancellation baseline restoration, reload restoration, pause, source/transformed presentation, transformation enablement, stale detection, provider permission denial, and malicious-output sanitization.
- Automated accessibility checks cover the toolbar popup, options page, and every state of the in-page control, including active progress and errors.
- Production artifacts pass Mozilla `web-ext lint` against the declared minimum Firefox version.
- Automated tests call neither live AO3 nor a paid AI provider.
- A live NanoGPT smoke test is manual and opt-in before release.

### Permissions

- The only required WebExtension API permission is local storage.
- Required host access is limited to `https://archiveofourown.org/*`, and content-script matching is further limited to AO3 work-page patterns.
- CanonShifter does not request tabs, browsing history, cookies, downloads, clipboard, notifications, or unlimited-storage permissions.
- Provider origins are optional host permissions requested only as part of the reader-initiated Test connection action.
- CanonShifter requests only the configured provider's exact origin at runtime, even when a broader optional HTTPS match pattern must be declared in the manifest.
- Custom provider endpoints require HTTPS, except loopback HTTP endpoints for local models; loopback configurations must not require an API key.
- Authenticated provider requests reject redirects. CanonShifter grants only the active provider's Firefox scheme-and-host permission scope, revokes the previous scope when the provider changes or its credential is cleared, and pins requests to the configured base URL because Firefox host permissions cannot restrict ports.
- Provider credentials remain background-owned in local extension storage, are disclosed as non-vault storage, and never enter content-script messages, diagnostics, or backups. The options page provides a separate credential-clear action.
- Model-produced and restored markup is reconstructed through a fixed grammar limited to paragraphs, line breaks, headings, emphasis, strong emphasis, block quotes, and horizontal rules. Elements outside that grammar contribute no attributes; executable and foreign-namespace subtrees are discarded.
- Backup restore treats files as hostile input: backups are at most 10 MiB, contain at most 1,000 transformations and 2 MiB of markup per transformation, use the exact supported schema, contain no credentials or unknown fields, and satisfy all identifier, timestamp, length, and safe-markup constraints before replacement begins.
- A release is blocked by any known reachable runtime vulnerability, any unknown high- or critical-severity build advisory, an expired exception, a credential/permission review failure, or a hostile-output test failure. Build-only exceptions have an owner, documented reachability assessment, and expiry of no more than 90 days.
- Release candidates use Node 24.18.0, npm 11.16.0, `npm ci`, a clean Git commit, paired extension/source archives, and a machine-readable report containing tool versions, audit findings, commit, and SHA-256 artifact hashes.
- Denying a provider-origin permission leaves its settings editable but prevents testing and transformation.
- Revoking provider-origin permission does not delete credentials, settings, or saved transformations.

### Distribution

- Production V1 is published as a listed, Mozilla-signed add-on through Mozilla Add-ons.
- Temporary sideloading through WXT and `web-ext` is supported for development and testing only.
- V1 has no self-hosted update channel and no unsigned production distribution.
- Private-window access is not allowed in V1 because CanonShifter intentionally persists reader data and makes provider network requests.
- Private-window support requires promotion through the deferred-feature evidence gate.

## Acceptance scenario for the first release

Given a supported story page with no saved transformation, when the reader opens CanonShifter, selects a preset or enters an instruction, acknowledges data sharing when required, and starts the request, then the story body is replaced by the returned text, the transformed state is clearly indicated, and the reader can toggle back to the unchanged source. After reload, the locally saved transformed text is reapplied without another AI request. If the request fails or the source has changed, the extension keeps the source readable and explains what happened.

## First-release success gate

- Every automated verification requirement passes.
- A manual, opt-in NanoGPT release smoke test covers at least five representative eligible AO3 works across short, medium, and near-limit lengths using a reader-entered credential.
- Both AI presets produce usable results on at least four of the five manual test works.
- Manual checks verify reload restoration, source/transformed toggle, global pause, cancellation, stale detection, backup/restore, and deletion.
- The smoke record identifies the release version and date, Firefox version, selected model, work IDs or other non-sensitive identifiers, preset outcomes, and whether usage and receipt data appeared. It contains no provider credential or story excerpt.
- Network inspection verifies that no story content leaves Firefox before Generate and that only the configured NanoGPT origin receives it.
- If NanoGPT is unavailable, the V1 release waits; the primary-provider smoke test is not waived or replaced by a custom endpoint.
- No known critical or high-severity security, privacy, or data-loss defect remains.
- The packaged extension installs and completes the primary acceptance scenario on Firefox 140 ESR.

## Confirmed decisions

- The first release supports AO3 only.
- An eligible target is a publicly accessible, single-chapter work page.
- Authentication-required works, warning interstitials, non-work pages, and multi-chapter processing are outside the first release.
- AI access is bring-your-own-key. The reader pays the provider directly, and the extension calls it without a CanonShifter backend.
- Provider support means one OpenAI-compatible protocol. NanoGPT is preconfigured, and other compatible services can be entered as custom endpoints; incompatible APIs require future work.
- CanonShifter has a global pause state and a current-page source/transformed toggle. Both retain saved transformations; deletion is separate, and there is no per-site state in the first release.
- Saved transformations are identified by AO3 work ID and a fingerprint of the eligible source. A fingerprint mismatch makes the transformation stale and prevents automatic reapplication.
- Hiding AO3 author notes is deterministic, local, reversible, and separate from AI transformation; notes are not sent to the provider.
- Soften selected content is a best-effort AI preset driven by reader-entered categories; it does not infer instructions from AO3 tags or claim guaranteed censorship.
- Remove author intrusions combines deterministic hiding of structured AO3 notes with best-effort removal of clear inline author commentary, while preserving intentional narrative fourth-wall breaks by default.
- Content boundaries are defined separately for each supported site; AO3-specific structure is not assumed to apply to future sites.
- Safe transformed snapshots are streamed into the story body, while only a complete validated response is saved; failed or cancelled requests restore the exact pre-generation presentation.
- Source text is not persisted. Transformations and reproducibility metadata remain in local-only extension storage until explicit deletion; credentials are stored and cleared separately and never synchronized.
- Oversized transformations are blocked before sending based on an estimated full rewrite and the model's context limit; automatic truncation and chunking are outside the first release.
- Each work has at most one saved transformation, always derived from current source. Only a successful replacement displaces the previous result; history and chaining are outside the first release.
- Backup is a versioned, credential-free JSON snapshot restored all-or-nothing after confirmation; merge and partial-import behavior are outside the first release.
- The transformed view preserves a small allowlist of meaningful reading structure and fixed original images; all other model-produced markup is stripped and sanitized before insertion.
- CanonShifter retains one active provider configuration and requires a minimal completion-based connection test before use; provider profiles, automatic selection, and failover are outside the first release.
- Active controls live in the toolbar popup, transformed state remains visible and toggleable through a compact in-page control, and infrequent administration lives on the options page.
- Generation shows token and available cost estimates before the explicit Generate action and returned actual usage afterward; budgeting and spending history are outside the first release.
- CanonShifter runs at most one transformation request globally, with no queue; global Pause, closing the originating tab, or navigating it away cancels the request, while closing the popup does not.
- Story content is isolated as untrusted data, tools and browsing are disabled, and prompt-injection resistance supplements rather than replaces strict output sanitization.
- CanonShifter sends no telemetry or remote diagnostics; its small local diagnostic trail excludes reader content and secrets and is shared only by explicit reader action.
- The first release uses Firefox Manifest V3 on Firefox 140 ESR or newer, with Vue 3 and TypeScript through WXT; non-UI product logic remains framework-neutral.
- Required permissions are limited to local storage and AO3; provider origins are granted individually at setup time, and denial or revocation is non-destructive.
- Release requires deterministic fixture, provider, storage, Firefox ESR, accessibility, and Mozilla lint checks; live-site and paid-provider smoke tests remain manual.
- Deferred features pass a written evidence gate with three real examples and smallest-solution analysis; they are not scheduled or scaffolded speculatively.
- A successfully generated but unpersistable result remains usable as clearly marked Unsaved content in the current tab; previous data is preserved and automatic deletion is forbidden.
- V1 ships only after automated gates, five-work manual coverage, four-of-five preset usability, lifecycle and network checks, Firefox ESR installation, and resolution of high-severity defects.
- First-run onboarding requires informed acknowledgement of the exact provider data path, local-storage limitations, provider policies and charges, and best-effort AI behavior before provider setup.
- Production V1 is a listed Mozilla Add-ons release; temporary sideloading is development-only, self-hosted updates are excluded, and private-window access is disabled.

## Later-feature questions, not requirements

- Multi-chapter processing may require ordering, retry, cost preview, progress, partial-failure recovery, and context-window policies.
- Coherence may require a reader-editable story memory rather than repeatedly sending an entire work.
- Export may require document metadata, chapter ordering, formatting, image handling, and a copyright-responsibility boundary.
- Supporting arbitrary websites may require reader-assisted story selection rather than a growing collection of fragile automatic extractors.
