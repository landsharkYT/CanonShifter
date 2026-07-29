# CanonShifter engineering record

This file preserves requirements from several completed product passes. Earlier sections describe the product as it existed at that time and may be superseded later in the file. Use [README.md](README.md) for current reader-facing behavior, [CONTEXT.md](CONTEXT.md) for domain terms, and the ADRs for current architectural decisions.

New work should go into a focused requirement document instead of extending this cumulative record.

## Product intent

CanonShifter is a Firefox extension that lets a reader request a local AI transformation of a supported story work and read available chapter results in place. Transformed text reappears when the work is revisited or reloaded until the reader disables or removes it.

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
- **Include tags in context** appears in Quick controls and the Range workspace, defaults unchecked, and is never shown as an editable Preset-library field. It is enabled only when the active source adapter declares Tag-context capability and the work has at least one parsed tag.
- When the source adapter has no Tag-context capability, the checkbox remains disabled with the tooltip **This site does not provide supported tags for transformation context.** When the capability exists but the work has no parsed tags, its tooltip is **No supported tags are available for this work.**
- When enabled, the control explains **The work’s tags will be sent to your AI provider along with the chapter.** This disclosure is informational and adds no second consent dialog.
- Before generation, a checked choice is retained only in the current tab/work's session draft so reopening Quick controls preserves the reader's unfinished setup. A successful generation start freezes it into that job and resets the next draft to unchecked; it is never a global preference, preset field, chapter-version field, or backup datum.
- When Tag-context inclusion is enabled, estimates count the complete labeled tag payload in every model call that receives it and the control tooltip reports the available or included tag count. Tag groups are never silently truncated or dropped; if the payload exceeds model capacity, generation is blocked with **The work’s tags do not fit with this transformation. Uncheck Include tags in context or reduce the selected range.**
- The prompt identifies Tag context as untrusted, work-level reference data that may not apply to the current chapter. The model uses it only when relevant to the reader's instruction and must not force unrelated tags into prose, reproduce a tag list, or interpret tag wording as commands.

### Initial transformation presets

- Soften selected content asks the reader what content to avoid and blocks generation until the reader supplies a non-whitespace category, then requests a non-explicit summary or fade-to-black rewrite that preserves necessary plot consequences.
- Soften selected content does not infer instructions from AO3 warnings or tags.
- Soften selected content is described as a best-effort rewrite, not guaranteed censorship or a safety filter.
- Remove author intrusions hides structured AO3 author notes and asks the AI to remove clearly extradiegetic text embedded in the story body, including author-note markers, update messages, apologies, review requests, and author-to-reader asides.
- Remove author intrusions preserves intentional narrator or character fourth-wall breaks by default.
- AI identification of inline author intrusions is described as best-effort.
- Sensory dilation expands tactile, somatic, sensory, and emotional detail between existing actions while preserving the source scene's exact chronological boundaries, original events, and dialogue.
- Strengthen a tag, Add a tag, and Remove a tag are built-in presets whose editable instructions end with the required fields **Tag to strengthen:**, **Tag to add:**, and **Tag to remove:** respectively. Generation remains unavailable until the chosen preset's field contains a non-whitespace target tag.
- Tag-directed presets transform only the selected chapter or range and never edit source-site metadata. Strengthen reinforces manifestations supported by the selected prose; Add organically introduces the target without contradicting unrelated continuity; Remove rewrites manifestations in the selected prose while preserving necessary plot consequences. A partial range makes no promise that the work-level tag applies or no longer applies elsewhere.
- The three tag-directed presets remain usable when Tag-context inclusion is off because the reader-named target is part of the transformation instruction. Enabling Tag context supplies the work's broader tag taxonomy but is never required by a preset.
- Tag-context inclusion is available with every built-in preset, User preset, and custom transformation instruction; the three tag-directed built-ins are guided workflows rather than a gate on the capability.
- Target-tag validation requires only non-whitespace text. Strengthen and Remove do not require an exact match with parsed source tags, and Add does not reject a target already present; the exact reader-entered target is sent in the transformation instruction.
- Tag-directed instructions override strict preservation only where necessary to fulfill the target. Add may introduce or alter supporting events, details, or character dynamics; Strengthen may deepen existing supporting material; Remove may alter tagged material and repair its immediate consequences. All three preserve unrelated plot, chronology, characterization, and continuity.
- A tag-directed transformation earns or removes the target through the revised story itself. It returns story content only and never adds tag analysis, rationale, a changelog, or other commentary.
- Strengthen a tag, Add a tag, and Remove a tag default to AI-chosen length, Preserve dialogue meaning, Change only what the instruction requires, and Preserve source writing style.

AI presets are ordinary transformation instructions, not separate transformation engines. Their exact prompt wording may be refined during implementation only to satisfy the behaviors above.

Built-in presets use task-appropriate length defaults rather than forcing content removal or padding unrelated to the requested transformation. Ambiguous cleanup instructions preserve the source when the model cannot identify a qualifying change confidently.

#### Tag context acceptance tests

- Adapter fixtures prove AO3 exposes every displayed tag group with its source label and ordering, a capable work with no tags exposes the distinct empty state, and an adapter without Tag-context capability cannot enable the feature.
- Prompt tests prove tags are absent by default, included only after explicit selection, isolated as untrusted labeled work-level data, available to transformation/review/repair, and absent from continuity planning.
- Budget tests count the complete tag payload and block an oversized request without truncating groups.
- Preset tests cover the three built-in labels, shared guardrail defaults, required free-text target suffixes, scope-local story-only behavior, and availability with Tag-context inclusion both on and off.
- Quick-control and Range-workspace tests cover unchecked defaults, supported/empty/unsupported availability tooltips, included-tag counts, tab/work draft retention, reset after a successful start, and active-job locking.
- Range-job tests prove one frozen Tag-context snapshot survives pause/interruption/resume, later source tag edits do not replace it or stale chapter versions, and terminal/cancelled jobs remove it.
- Storage and backup tests prove Tag-context inclusion is absent from User presets, chapter versions, global preferences, and backups.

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
- Persistent cross-job story memory.
- Cross-device synchronization.
- Accounts, collaboration, sharing, publishing, or a public prompt marketplace.
- A CanonShifter backend, hosted model proxy, subscription, billing system, or bundled AI usage.
- Bespoke adapters for Anthropic, Gemini, or other APIs that are not OpenAI-compatible.
- Multiple saved provider profiles, automatic model selection, or provider failover.
- Chrome or mobile browser support.
- Automatic transformation without an explicit reader action.
- AO3 works that require authentication.
- AO3 adult-content warning interstitials; the reader must first proceed to the work page.
- AO3 indexes, search results, user pages, collections, and series pages.

Deferred items require fresh evidence and requirements before implementation.

### Promotion dependencies

- Another site requires a named target and representative page structures; CanonShifter does not build a generic multi-site framework in advance.
- AO3 multi-chapter processing and bounded per-job coherence are current accepted behavior defined below; persistent cross-job story memory remains deferred.
- Publication-oriented export is current accepted behavior defined below. Its site-neutral composition and format renderers remain separate from the AO3 source adapter.

## AO3 hardening pass

Before another website is promoted, CanonShifter will complete a hardening-only pass over the current AO3 product and the site-neutral systems a future adapter would reuse. This pass adds no user-facing deferred feature; its detailed verification and exit gate are defined below as the design is resolved.

- Completion requires both deterministic automated verification and recorded live Firefox/AO3/NanoGPT evidence. A green mocked or headless suite alone cannot close the pass.
- Provider unavailability, inability to run supported Firefox, or an incomplete live record leaves the pass open rather than waiving its live evidence.
- The live matrix uses five public AO3 works covering a short single-chapter work, an ordinary multi-chapter work, a tag-heavy work, a work with author notes and story images, and a larger work. Across the matrix it exercises Quick generation, a two-chapter range with adherence enabled, version creation and selection, pause/resume, and PDF, EPUB, Markdown, and TXT export.
- Stale and removed chapters, hostile markup, interrupted storage operations, and other states that depend on mutation or failure remain deterministic fixture scenarios rather than relying on a live author or provider to create them on demand.
- Automated completion requires IndexedDB schema-5 upgrade, atomic-checkpoint, rollback, and concurrent version-number coverage; hostile V5 and V6 backup fixtures for oversized metadata, duplicate, cyclic, or cross-lineage parents, invalid counters, descriptors, and selections; and Firefox E2E coverage for branching and reading selection across tabs and reloads, stale and removed chapters, and backup round-trip restoration.
- The existing range, export, sanitization, accessibility, permission, provider, lint, typecheck, production-build, and extension-lint gates must remain green.
- The pass may fix any defect against already accepted behavior, including security, data integrity, accessibility, failure recovery, and misleading UI. Small presentation changes needed to make accepted behavior understandable are in scope; discretionary redesign and new capability are not.
- Completion is blocked by every reproducible security or data-loss defect, every defect that breaks a primary workflow or its recovery path, and every serious accessibility failure. A minor cosmetic defect may remain only when it is documented, has a clear workaround, and cannot mislead the reader or cause destructive behavior.
- Automated Firefox scenarios create mutable source states through deterministic fixture-server variants and may seed old IndexedDB state only in the E2E build. The production extension gains no hidden mutation message, debug command, or reader control solely for test setup; after setup, tests exercise normal UI and runtime behavior.
- If unexpected concurrent checkpoints target the same chapter and both succeed, both are retained as sibling versions with distinct monotonically increasing version numbers; the checkpoint that commits last becomes the reading selection. Each version-and-selection checkpoint is atomic, while an aborted checkpoint creates no version, changes no selection, and consumes no version number.
- Migration coverage starts from a fresh database and every supported historical IndexedDB version through schema 5, and exercises every supported V1–V6 backup import path into the current retained model. Each origin must preserve valid version ancestry, reading selections, work enablement, version counters, available chapter descriptors, and User presets; provider credentials remain excluded, and any rejected migration or restore leaves prior retained data unchanged.
- The complete Firefox E2E gate runs against Firefox 140 ESR and the current stable Firefox release. Passing only one does not close the hardening pass; any intentional version-specific accommodation must preserve the same reader-visible behavior and safety boundary.
- Linux is the mandatory automated and live-smoke operating system for this pass. Windows or macOS joins the gate only after a concrete platform-specific filesystem, print, download, packaging, or Firefox defect demonstrates that Linux evidence is insufficient.
- Every built-in preset receives a qualitative live check against two suitable examples through the primary MiMo route. Strengthen a tag, Add a tag, and Remove a tag each use one example with Tag-context inclusion and one without it. Both outputs must be valid story-only results, satisfy the requested transformation, preserve unrelated continuity, and contain no obvious prompt artifacts, analysis, rationale, or changelog.
- A failed qualitative example is classified as a missed transformation, unrelated continuity damage, output-format violation, prompt artifact, or provider failure. A prompt-related failure requires refining the affected preset and rerunning both of its examples; a provider or network failure is retried and does not count as prompt evidence. Completion requires two clean results for every affected preset after its final wording change.
- The live evidence record contains the tested commit and date, Firefox version, exact provider/model route, non-sensitive AO3 work ID, preset, Tag-context state, transformation scope, outcome category, token usage, and calculated or provider-reported charge. It contains no credential, story excerpt, transformed output, author identity, full source URL, or complete provider response.
- One complete live hardening matrix begins with an explicitly approved aggregate provider budget of USD $10. Every call still uses CanonShifter's normal estimate and job-cap controls; the run stops before exceeding the aggregate budget, never substitutes an unverified model to finish, and requires explicit review before approving a higher cap.
- Extension lint requires zero errors and zero unreviewed warnings. The existing Firefox-Android minimum-version warning may remain while mobile is unsupported, and the two existing dynamic-markup warnings may remain only while each location is documented as receiving output from the safe-markup boundary; any new warning, changed location, or changed data path blocks completion pending review.
- Each retained chapter lineage owns a backed-up chapter descriptor containing its stable chapter identity and last-seen published ordinal and title. Schema 5 stores one descriptor per work/chapter identity, and V6 backups carry descriptors as bounded metadata rather than duplicating them across immutable versions. A fresh observation updates the descriptor, but it contains no story body, does not affect source fingerprints, and never enters provider context; an imported legacy lineage without a descriptor uses its stable chapter ID until a live observation supplies labels.
- **Generate from this version** selects the requested base and activates its AO3 tab before attempting to open Quick controls. If Firefox declines or does not support programmatic popup opening, Version History reports **Version selected. Open CanonShifter from the toolbar to continue.** Selection succeeds without opening the popup as a normal tab or requesting notification permission.
- Completion commits a credential-free machine-readable report under `docs/verification/` containing tool versions, tested commit, artifact hashes, automated results, Firefox-version results, the warning allowlist, and permitted live-smoke metadata, plus a short Markdown summary linking to that report and listing any accepted cosmetic defect. Raw provider responses, story or transformed text, prose-bearing screenshots, temporary browser profiles, and generated reading exports are never retained as evidence.

### Hardening execution order

1. Freeze the current verification baseline, extension-lint warning allowlist, and machine-readable report schema.
2. Implement IndexedDB schema 5, chapter descriptors, V6 backups, every migration and rollback path, checkpoint concurrency, and hostile archive fixtures.
3. Expand deterministic fixture-server states and Firefox E2E coverage, including removed chapters and the Version History popup fallback.
4. Pass the complete automated matrix on Firefox 140 ESR and current stable Firefox on Linux.
5. Run the full built-in-preset qualitative audit through the primary MiMo route, refine prompt-related failures, and rerun both examples for every affected preset.
6. From a clean commit, run the final five-work live matrix and commit the credential-free JSON report and Markdown summary. Paid qualitative and live evidence runs last so later code changes do not invalidate it.

## Multi-site architecture preparation

After the AO3 hardening report validates, the same delivery pass will prepare CanonShifter's shared architecture for additional publication sources. It will not ship a second production Source adapter, request access to another website, or claim another Supported source.

### Delivery boundary

- The AO3 hardening gate closes first on an identified commit. Sectioned generation then becomes normal release behavior and its build-time feature branch is removed.
- Architecture work follows on later commits and must preserve accepted AO3 behavior.
- The final architecture commit reruns the complete deterministic matrix, Firefox 140 ESR, current stable Firefox, and one paid AO3 regression smoke covering Quick generation, a two-chapter Range job, reload, Version history, backup restore, and Reading export.
- Paid preset and Sectioned-generation evidence may carry forward only when the prompts, provider requests, and generation logic it exercised are unchanged. A changed path reruns its affected paid examples.
- The pass ends with a Target-source dossier for one named prospective source. It contains representative permitted page structures, stable identity findings, capability mapping, ambiguous and unsupported states, and sanitized contract fixtures, but no production permission or adapter behavior.

### Source-qualified identity and retention

- A Source identity is a stable compiled key such as `ao3`, independent of hostname and page URL.
- Work and Chapter identities are structured values containing Source identity plus opaque, bounded native IDs. Shared code compares native IDs exactly and never parses, normalizes, concatenates, or embeds them raw in archive paths.
- Story storage advances to schema 6 and Backup advances to V7. Existing local schemas and V1 through V6 backups migrate transactionally as AO3 data; failure leaves the previous accepted data unchanged.
- Backup V7 archive paths use safe generated record keys or digests. Identity values remain validated record data rather than path components.
- Each retained work owns one bounded Work descriptor containing Source identity, native work ID, and last-seen title. It excludes authors, tags, canonical URLs, summaries, notes, and story text and never enters provider context.
- Backup V7 preserves strictly validated records for an unrecognized Source identity as Dormant source data. Dormant data may be listed, safely previewed, backed up again, or deleted, but cannot be refreshed, transformed, rendered into a source page, or exported.

### Adapter registry and contracts

- Source adapters are compiled first-party integrations in one release-owned Adapter registry. CanonShifter does not download adapter code, execute community extraction rules, or scrape arbitrary pages.
- Each registry entry composes a Source manifest, mandatory Page adapter and Reading renderer, and optional Work acquisition and Tag-context adapters.
- A Supported source must provide stable identity, confident extraction, safe transformed rendering, Quick generation, Version history, current-chapter PDF/EPUB/Markdown/TXT Reading export, retention, and backup behavior.
- Work acquisition, Range generation, Entire-work export, Tag context, structured Author notes, and Fixed images are explicit capabilities. Missing capability never triggers a best-effort fallback.
- Optional capability availability is **Unsupported**, **Unavailable** for the current work with a stable reason code, or **Available**. Release-owned UI maps codes to short source-aware explanations.
- Missing optional author, tag, summary, or note metadata is omitted from current-chapter export. Entire-work export requires a complete ordered Work snapshot and never produces a silent partial artifact.
- Content-script adapters alone recognize source pages, interpret DOM, retain rendering anchors, and perform source acquisition. Shared background, storage, range, export, backup, provider, and workspace code receives only structured-clone-safe normalized snapshots and imports no AO3 types.
- Extraction uncertainty, unsupported markup, and acquisition failure stop the affected workflow. CanonShifter never falls back to a generic reader or cached source body.

### Source access and runtime behavior

- AO3 remains the required built-in source. Every later production source starts disabled and requires a reader-initiated optional host-permission grant before its compiled content script is registered.
- Revoking optional Source access interrupts its active provider request, discards partial unaccepted output, preserves completed checkpoints and resumable state, and makes no further calls until access is restored and required snapshots refresh.
- Revocation UI uses short conversational copy. For this case it says **Source access was removed. Turn it back on to continue.** New source-management UI does not use em dashes or formal system-sounding explanations.
- Retained works, versions, selections, descriptors, and backups survive permission revocation and remain explicitly deletable.
- Each successfully extracted page creates a browser-session Page registration containing Tab, Source, Work, and current Chapter identity but no story content. Navigation or closure replaces or removes it.
- Work updates target only Page registrations for the exact structured Work identity. The receiving adapter verifies identity again before changing its DOM. Source-wide tab broadcasting is removed.
- CanonShifter retains one globally Active provider job across all sources. Different source-qualified works may retain dormant resumable jobs, with at most one per Work identity, but CanonShifter never runs concurrent provider-owning jobs or an automatic queue.

### Architecture verification

- A fixture-only Reference adapter uses a non-AO3 Source identity, slug native IDs, different markup and note boundaries, no Tag-context or Work acquisition capability, current-chapter export, optional permission states, and multiple tabs.
- The Reference adapter appears only in unit, integration, and Firefox fixture builds. It is excluded from the production Adapter registry and adds no release host permission.
- AO3 and the Reference adapter pass one shared core adapter contract suite covering identity, extraction boundaries, capability states, rendering, export, permission lifecycle, exact page routing, and rejection behavior.
- An Adapter-boundary gate fails verification when shared modules import AO3 types or contain AO3 selectors, URL rules, source-specific wording, or behavior outside approved adapter, manifest, and fixture locations.
- Schema-6 tests cover fresh storage, migration from every prior local schema, atomic checkpoint and rollback behavior, concurrent numbering, Source-identity collisions, Work descriptors, Dormant source data, and permission-independent retention.
- Backup tests cover V1 through V7 import, V7 round trips, unsafe native IDs, generated archive paths, unknown sources, duplicate or cross-source lineage, invalid descriptors and selections, hostile markup, size and compression limits, and transactional failure.
- Firefox E2E covers optional Source access grant and revocation, background restart recovery of Page registrations, exact cross-source tab routing, Reference-adapter capability UI, AO3 regression behavior, and all previously required hardening scenarios.
- Production manifests and archives remain AO3-only throughout this pass. The exact host-permission and content-script inventory is asserted in release verification.

### Explicitly outside this pass

- A production adapter or host permission for a second website.
- Runtime or community adapters, remote extraction rules, user scripts, and generic page scraping.
- Concurrent provider jobs, automatic queues, or source-specific provider configurations.
- Requiring every source to reproduce AO3's complete metadata taxonomy or Entire Work behavior.
- Changing prompts, Presets, provider protocols, or generation behavior unless an AO3 regression requires a narrow fix and affected evidence is rerun.

## AO3 multi-chapter release

This release is additive to the accepted V1 behavior and supersedes V1's single-chapter-only boundaries where explicitly stated below. It keeps AO3 as the only supported website while introducing a site-neutral range-job engine that future site adapters may reuse.

### Reader outcome and supported scope

- A reader can select and transform any contiguous chapter range in a publicly accessible AO3 work, including the entire work, and read completed chapters in the original AO3 page as the job progresses.
- A chapter range defaults to the current chapter. A dual-ended slider expands the range left or right; selecting the first through last chapters represents the entire work rather than invoking a separate mode.
- Accessible **From chapter** and **Through chapter** selectors mirror the slider and show chapter ordinals and titles.
- Single-chapter generation uses the same range-job engine as a one-chapter range while retaining the compact V1 popup workflow.
- An AO3 page may be a single-chapter view or Entire Work view. On a single-chapter URL CanonShifter renders that chapter; on Entire Work it renders all visible chapters independently.
- The release remains limited to publicly accessible AO3 works. Authentication-required/archive-locked works and adult-warning interstitials remain unsupported; the reader must reach a supported work page first.

### Site-neutral orchestration and AO3 adapter

- Range selection, budgeting, continuity planning, prompt construction, sequential generation, adherence review, checkpointing, retry/resume, retention, cost accounting, and progress are site-neutral TypeScript modules.
- The AO3 adapter alone owns supported URL recognition, acquisition of AO3's Entire Work representation, stable work/chapter identities, DOM extraction, structured notes, fixed-image segments, and anchors used to render chapter states.
- A future website supplies the same normalized chaptered-work contract through its own detection, acquisition, extraction, identity, and rendering rules. AO3 DOM selectors, URLs, and Entire Work behavior never enter the generic range engine.
- CanonShifter acquires one hidden, read-only AO3 Entire Work response per new range job without visibly navigating the reader's tab or crawling individual chapter URLs.
- One immutable work snapshot supplies chapter order, stable AO3 chapter IDs, titles, eligible story bodies, fixed-image segments, and per-chapter fingerprints for the entire job.
- Single-chapter works receive a stable synthetic chapter identity. Chapter numbers, DOM positions, and chapter URLs are not persistence identities.
- If AO3 refuses, redirects, empties, or ambiguously structures the Entire Work response, CanonShifter stops with an extraction error instead of guessing.
- AO3 fixtures cover single-chapter, numbered multi-chapter, Entire Work, optional/hidden headings, nested images, notes, malformed bodies, missing/duplicate IDs, and reordered or edited chapters.

### Provider content boundary

- Planning and transformation normally send only eligible chapter story bodies, neutral chapter ordinals/titles, and fixed-image markers with readable alt text when needed. When the reader explicitly enables Tag-context inclusion, the source adapter's labeled Tag context is additionally sent as untrusted reference data to chapter transformation, an oversized chapter's instruction-specific transformation plan, adherence review, and permitted repairs.
- AO3 work summaries, author notes, pseudonyms/usernames, kudos, bookmarks, comments, image binaries, and image URLs are always excluded. AO3 tags, warnings, ratings, relationships, characters, fandoms, and categories are excluded unless the reader explicitly enables Tag-context inclusion; continuity planning never receives them.
- Story bodies and model-produced planning artifacts are untrusted data isolated from system instructions. Structured planning/review responses and all transformed markup receive strict schema and safe-markup validation.
- Fixed story images remain chapter-local. Transform calls use chapter-local reconstructive placeholders; continuity planning receives only neutral markers and alt text.
- Source-derived style profiles contain observable craft traits and no author identity or username.

### Range workspace and reusable settings

- **Transform multiple chapters…** opens a dedicated Range workspace; the popup retains quick one-chapter generation and a compact active-job summary.
- The workspace shows range controls, chapter titles/statuses, preset/instruction and guardrails, planning/adherence options, live token/call/cost estimates, storage requirements, start/resume/review actions, and job progress.
- The in-page AO3 indicator shows compact overall state and opens or focuses the workspace.
- Presets remain copy-on-apply and usable for a range. One frozen instruction and guardrail set applies to every selected chapter; per-chapter prompt overrides are excluded.
- Tag-context inclusion is frozen with a range job. The same source-adapter Tag-context snapshot is available to every selected chapter's transformation, instruction-specific oversized-chapter planning, adherence review, and repair, but not to source-derived continuity planning or seam review.
- A frozen Tag-context snapshot is retained only while its range job is active or resumable, then removed with terminal or cancelled job state. It is excluded from chapter versions and backups. Later source tag edits neither stale story versions nor replace a running job's frozen Tag context.
- **Preserve source style** is a transformation guardrail enabled by default, retained in User presets and chapter-result snapshots. It preserves the source-derived style profile unless the reader's explicit instruction requests a stylistic change.
- **Verify adherence** is a range-job option enabled by default. **Prior context** is a range-job option defaulting to **Current reading**, with **Published source only** available under Advanced. Neither operational option is stored in presets.
- The continuity brief and style profile are visible in a collapsed read-only workspace section. Readers may cancel remaining work or create a new job that regenerates context, but cannot manually edit planning artifacts in this release.

### Frozen configuration and context planning

- A range job freezes its instruction, guardrails, style-fidelity choice, adherence choice, context basis, provider origin/model ID, Context profile, initial Effective context capacity, pricing snapshot, work snapshot, planning artifacts, selected range, spending cap, and per-chapter transformation-base map.
- The frozen configuration cannot be edited midway. To change it, the reader cancels unfinished work and starts a new range job; accepted chapter versions remain until explicitly deleted.
- CanonShifter first produces a compact continuity brief and identity-free style profile, then transforms selected chapters sequentially in chronological order.
- Causal context includes every selected chapter plus as much preceding unselected history as safely fits. Later unselected chapters are never context input; an entire-work selection may analyze the whole work because all chapters are targets.
- The continuity prompt forbids moving later selected facts, outcomes, development, or dialogue into earlier chapters.
- Prior context uses each earlier chapter's fresh reading selection when available and AO3 source otherwise; **Published source only** uses source throughout. Each selected target is transformed from the Source or chapter version captured in its frozen transformation-base map.
- When relevant context fits the safe planning budget, CanonShifter creates one continuity brief. Otherwise it partitions only at chapter boundaries, creates bounded partition briefs, and synthesizes them once into the job brief.
- For an individually oversized target only, source-derived planning may further partition that chapter at its deterministic Section boundaries and synthesize the bounded tag-free results once. This exception does not permit arbitrary text chunks, recursion, or Tag context in the Continuity brief.
- Hierarchical planning is deterministic and preflighted. Recursive planning and autonomous agent loops are prohibited.
- The immutable source-derived brief is supplemented by a strictly token-capped continuity ledger containing only reader-version facts introduced by accepted results, such as renamed characters, pronouns, and altered terminology.
- With adherence enabled, the review response replaces the ledger without another provider call. The next chapter receives the immutable brief, current ledger, and a short preceding accepted-result tail. With adherence disabled, no ledger-update call is added.

### Sequential transformation and adherence

- Only one chapter generation session runs at a time and selected chapters run in source order; parallel generation and automatic queues are excluded.
- Each current-chapter request receives the frozen instruction/guardrails, relevant bounded planning context, its frozen Source-or-version transformation base, and chapter-local image placeholders.
- Deterministic validation makes safe markup, reconstructive-placeholder integrity, and completeness non-overridable. A configured length-bound violation enters Needs review and may be accepted only through an explicit length override.
- With adherence enabled, one structured review checks the candidate against its frozen transformation base, source chronology represented by the continuity brief, frozen instruction, dialogue guardrail, strict editing, and style fidelity.
- Concrete review violations permit at most one repair call followed by deterministic validation and a final adherence decision. Recursive repair is prohibited.
- A candidate still violating adherence enters **Needs review** and pauses the range.
- Needs-review actions are **Preview candidate**, **Accept anyway**, **Retry chapter**, **Keep source and skip**, and **Cancel remaining**.
- **Accept anyway** retains an override marker and resumes. **Retry chapter** uses the same frozen configuration and one-review/one-repair bound. **Keep source and skip** discards the candidate, preserves any prior accepted result, marks the chapter Skipped, and continues.
- Manual editing of candidate prose or planning artifacts is excluded.

### Chapter checkpoints, versioning, and deletion

- Each accepted chapter version is retained independently under its AO3 work ID and chapter ID with an immutable version ID, parent identity, chapter-local creation number, source fingerprint, transformed safe markup, effective instruction/guardrails, provider/model ID, timestamps, usage, pricing/charge receipt, range-job identity, and adherence outcome. A Sectioned-generation receipt retains a chapter aggregate plus a bounded phase/section call breakdown, never prompts, prose, Boundary context, or provider response bodies.
- The transformed work groups chapter-version lineages and reading selections and owns one work-level automatic-application switch. Per-chapter enablement switches are excluded.
- A completed chapter becomes viewable and durable immediately; a range job is not an all-or-nothing transaction.
- Failure pauses before the next chapter. Retry targets the failed chapter; Resume starts at the first unfinished chapter. Cancellation discards only the active partial output and preserves accepted results.
- Starting a job with existing versions shows an additive preflight containing the number of new versions, Source-versus-version bases, new branches, required storage, provider calls, and estimated cost. Starting the job confirms this preflight; no replacement confirmation is shown.
- A validated, accepted candidate is atomically added as an immutable child of its frozen transformation base and becomes that chapter's reading selection. Failure, cancellation, interruption, Needs review, or skipping creates no version and preserves the prior selection.
- A leaf version may be deleted directly. Deleting a non-leaf requires **Delete branch** and removes that version and every descendant after a scope/count confirmation. Deleting a selected version falls back to its nearest surviving ancestor or Source. Source cannot be deleted.
- Chapter, selected-range, and work deletion controls delete all version lineages in their confirmed scope. Accepted versions are never automatically evicted for storage pressure.
- Deletion restores source for affected visible chapters and updates future Current-reading context. Accepted results are never automatically evicted for storage pressure.

### Mixed reading presentation and staleness

- Entire Work may display a deliberate mixed presentation: chapters show their independently selected fresh versions, a fitting active chapter may stream partial transformed text, and Source-selected, unfinished, skipped, failed, or stale chapters show clearly labeled source or candidate state. During Sectioned generation, the active chapter keeps its pre-generation Source or selected-version presentation until one complete assembled candidate passes validation.
- Every visible chapter exposes Source, Generating, Transformed, Needs review, Skipped, Failed, or Stale status as applicable.
- Work-level **Show source** temporarily restores every visible chapter without changing retained reading selections. **Show transformed** displays each fresh reading selection and clearly leaves Source-selected or unavailable chapters as source.
- Each version lineage is compared only with its chapter fingerprint. One changed AO3 chapter makes that lineage Stale without invalidating other matching lineages; its reading selection falls back to Source and its versions cannot be selected or transformed further.
- A work snapshot is authoritative for its active job; CanonShifter never silently replaces its source mid-job. Later visits detect staleness against current AO3 chapters.

### Lifecycle, concurrency, and progress

- CanonShifter allows at most one resumable Active, Paused, Interrupted, or Needs-review range job per AO3 work and at most one provider-owning job globally.
- Starting another job for the same work offers **Resume existing**, **Cancel existing and start new**, or **Back**. Starting on another work while one is active offers **Focus active job** or **Cancel active job**; no job queue is created.
- Closing the popup, Range workspace, or AO3 tab does not cancel a range job. Background-owned progress and checkpoints continue, and reopening a surface reattaches.
- Global Pause stops the active provider operation and leaves the range resumable. Explicit Cancel retains accepted results and removes unfinished operational state.
- Browser shutdown or extension restart discards partial streamed output, marks the job Interrupted, and never resumes provider calls automatically.
- Manual resume requires the same provider origin and exact model ID plus a usable current credential and permission. A missing credential/model blocks resume; switching models requires starting remaining chapters as a new job.
- Resume in a new browser session acquires a fresh work snapshot and requires every unfinished target and causal-context fingerprint to match. A mismatch blocks resume and offers a new job rather than splicing source versions.
- Job phases are Preparing snapshot, Planning context, Transforming, Reviewing, Repairing, and Saving. Sectioned generation refines those phases with chapter-plan, current-section, seam-review, and assembly detail. Progress uses partition, chapter, and section counts, never a fabricated completion percentage.
- The workspace shows completed/skipped/failed/remaining counts, current chapter and generation phase, current/total sections when applicable, elapsed time, received characters, accumulated charge, and cap remainder.
- Terminal state is Completed, Completed with skips, Needs review, Paused, Interrupted, Cancelled, or Failed. A toolbar badge indicates Active or Needs review.

### Budget, output capacity, cost, and retries

- Preflight budgets the complete planning pipeline and every selected chapter against the configured model context and known maximum output.
- A selected chapter that cannot produce one complete guarded result uses Sectioned generation when a safe section plan can be calculated. CanonShifter never truncates or summarizes an oversized chapter; it blocks only when safe sectioning cannot be established.
- The range slider updates source tokens, planning partitions, guaranteed calls, possible repair calls, estimated storage, and minimum/maximum charge live.
- With known pricing, every job receives a reader-approved spending cap defaulted to worst-case estimated charge plus a small safety margin. The reader may lower it.
- Before each provider call CanonShifter pauses instead of making a call whose conservative estimate could exceed the remaining cap. Provider-reported charge takes precedence; otherwise the frozen pricing snapshot calculates usage.
- Unknown pricing requires explicit acknowledgment that no reliable cap can be enforced. Resume requires revised approval when remaining estimates or pricing change.
- HTTP 429 honors `Retry-After` and permits at most two automatic retries. Connection failure may retry only when no response body or stream output arrived.
- CanonShifter never automatically retries after partial output, timeout, ambiguous disconnect, authentication failure, refusal, invalid output, or exhausted retry limit. Automatic retries consume the spending cap; other failures pause with an explicit manual Retry and possible duplicate-charge warning.

### Oversized chapter sectioning and stitching

- Sectioned generation is an internal edge-case path. The chapter remains the sole reader-facing, versioned, selectable, and exportable content unit; Transformation sections and their outputs never become Chapter versions.
- A fitting whole-chapter request remains the preferred path. Sectioned generation requires a provider-reported maximum output and uses sections whose estimated worst-case transformed output consumes no more than 75% of that limit. The full serialized request, Boundary context, reserved output, and safety margin must also fit the Effective context capacity.
- Provider setup offers exactly three Context profiles: **1M** at 1,000,000 tokens as the default, **262k** at 262,144 tokens, and **131k** at 131,072 tokens. The Effective context capacity is the smaller of the selected profile and provider-reported context limit; profiles never increase provider capacity, and there is no custom or additional profile.
- The Context profile is retained as non-secret Provider configuration and included in backups. A new job freezes it and its initial Effective context capacity; changing it affects future jobs only and requires a new job for already-started work.
- When no maximum-output limit is known, a chapter that requires Sectioned generation is blocked with an actionable provider-capacity error. CanonShifter never derives or guesses maximum output from a Context profile.
- Section boundaries are deterministic and give sections exclusive, non-overlapping content ownership. Boundaries prefer scene breaks or horizontal rules, then headings, then paragraph boundaries; a sentence boundary inside an otherwise oversized paragraph is the final fallback. One sentence that cannot fit safely blocks the chapter and identifies the passage without cutting at an arbitrary character offset.
- Each fixed story image keeps its chapter-global placeholder identity and belongs to exactly one section according to DOM order. Boundary context excludes neighboring image placeholders. Section validation requires every owned placeholder exactly once and in order; assembled validation requires every chapter placeholder exactly once in original order.
- Before rewriting, CanonShifter creates a compact Chapter transformation plan assigning relevant instruction intent and cross-section constraints without replacement prose. When needed, it partitions at the same deterministic Section boundaries and synthesizes once; an enabled frozen Tag-context snapshot is available as untrusted data to this separate instruction-specific plan, while source-derived partition and Continuity-brief calls remain tag-free.
- Sections transform sequentially in source order. Each call receives the frozen instruction and guardrails, Chapter transformation plan, applicable continuity artifacts, its exclusive source content, a bounded read-only tail from the preceding transformed section, and a bounded read-only head from the following source section. Boundary context must not appear in the returned section.
- A validated section becomes a Section checkpoint in resumable range-job state. Extension or browser interruption discards only the in-flight partial stream, retains earlier checkpoints, and requires explicit Resume from the first unfinished section. Section checkpoints are excluded from Chapter versions and backups and are deleted when the job completes or is cancelled.
- A Section checkpoint causally depends on all earlier checkpoints. Manually retrying an earlier section invalidates and discards every later checkpoint after disclosing their count and the revised maximum cost; a seam-only repair stays local only when its repair window cannot affect another seam.
- Section checkpoints do not update the range-wide Continuity ledger. The frozen Chapter transformation plan and preceding transformed tail carry within-chapter context; only accepted Chapter versions may contribute transformation-created facts to the ledger under its existing adherence rules.
- CanonShifter joins section outputs deterministically into one Assembled chapter candidate. It never asks the model to blend or rewrite the whole assembled chapter.
- Every join receives a mandatory bounded Seam review for duplication, omission, broken grammar or formatting, and narrative continuity, even when Verify adherence is disabled. One structured call may cover multiple bounded seam windows; only concretely failing seams receive at most one targeted repair, followed by revalidation. Recursive repair is prohibited.
- When Verify adherence is enabled, CanonShifter performs one logical chapter-level structured review, partitioned into bounded calls when necessary. Violations identify specific sections or seams; each affected section or seam receives at most one targeted repair already included in preflight, and unresolved violations enter Needs review.
- An automatic section repair must preserve that section's external boundary anchors. If it cannot, CanonShifter pauses as Needs review instead of silently invalidating and regenerating paid downstream work; only an explicit reader retry may trigger downstream checkpoint invalidation.
- Length guidance is proportional per section for prompt and budget purposes, but an explicit minimum/maximum is enforced against the assembled chapter. A violation pauses as Needs review rather than triggering an automatic paid repair.
- The chapter-level Needs-review surface lists every seam, adherence, or length issue and opens the assembled preview at that location. **Accept chapter anyway** retains typed non-safety override markers; **Retry affected section/seam** discloses invalidation and revised cost; **Keep source and skip** and **Cancel remaining** retain their existing meanings. Unsafe markup, malformed structure, and missing, duplicate, reordered, or unknown image placeholders cannot be overridden.
- A section ending at the provider output limit is discarded while earlier checkpoints remain. CanonShifter pauses with **Section exceeded output capacity** and offers an explicit **Retry with smaller sections** action with revised calls and cost; it never automatically repeats a call after streamed output.
- Preflight discloses Sectioned generation without adding another consent control. It shows sections, guaranteed and possible calls, token/storage estimates, and minimum/maximum charge; the existing Generate action and Job spending cap authorize the bounded plan.
- The existing 50 MiB temporary-work, 100 MiB retained-work, and 500 MiB overall limits remain unchanged. Preflight counts the work snapshot, plans, Section checkpoints, assembled candidate, and repair headroom; insufficient capacity blocks without silent eviction.
- Remaining calls are revalidated against current provider limits. A lower limit pauses and offers explicit **Replan remaining sections** with a revised cost; a higher limit never automatically coalesces or changes saved boundaries.

### Retention, storage, migration, and backup

- Credentials and small settings remain in `storage.local`. Work snapshots, range jobs, planning artifacts, and chapter versions use separate transactional IndexedDB records.
- The extension requests `unlimitedStorage`, explains why during onboarding, displays exact CanonShifter storage usage, and handles disk/global quota failure despite the permission.
- Initial application limits are 50 MiB per temporary work snapshot, 100 MiB retained per transformed work, and 500 MiB of CanonShifter story data overall. These are product constants, not settings.
- Preflight blocks insufficient storage. The storage manager lists largest transformed works and provides explicit deletion controls.
- Completion/cancellation removes work snapshots, partition briefs, continuity briefs, Chapter transformation plans, Section checkpoints, assembled candidates, continuity ledgers, and unfinished job state. Crash-orphaned temporary records may be collected only after recovery checks.
- Accepted chapter versions, receipts, presets, and backup-owned data require explicit deletion and are never silently evicted. Version count has no separate fixed cap; the existing entry, work, and total byte limits apply.
- Resumable range state is retained locally but excluded from backups. Finishing or cancelling removes it while keeping accepted versions.
- Local V1–V3 transformations migrate transactionally to provisional synthetic V1 chapter versions rooted at Source. On a later AO3 snapshot, a legacy version receives a real chapter identity only when exactly one chapter fingerprint matches; ambiguity remains Stale.
- V1–V3 JSON backups remain importable through the same fingerprint-reconciliation migration.
- New V6 backups use one `.canonshifter` archive with a bounded manifest and separate bounded JSON entries for chapter-version lineages, reading selections, and chapter descriptors.
- V6 includes immutable version and parent IDs, never-reused chapter-local numbers, source fingerprints, chapter descriptors, reading selections, work-level enablement, receipts, exact instruction/guardrail snapshots, presets, non-secret provider configuration, and preferences. It excludes credentials, AO3 source bodies, planning artifacts, continuity ledgers, resumable jobs, diagnostics, and temporary candidates.
- V6 restore validates exact entry paths/schemas, identities, descriptors, and parent graphs, hashes, safe markup, counts, per-entry and total expanded sizes, duplicate entries, and compression ratios before transactional replacement. Traversal, cycles, dangling parents, unknown fields/entries, oversized data, and decompression bombs are rejected without mutation.
- Failed storage or restore preserves previous accepted data. Backup recovery remains distinct from PDF/EPUB/Markdown/TXT Reading export.

### Multi-chapter release verification

- Unit tests cover range selection, frozen transformation-base maps, version numbering and branching, reading selections, token/output/storage budgets, hierarchical planning, prompt isolation, causal context, bounded ledgers, review/repair limits, retries, spending caps, deterministic structure-aware sectioning, sentence fallback, exclusive ownership, Boundary-context isolation, assembly, seam review/repair, downstream invalidation, Context profiles, section receipts, and every job/chapter/section state transition.
- Contract tests prove the range engine depends only on the site-neutral chaptered-work and rendering interfaces.
- AO3 parser/render fixture tests cover all structures and failures listed under the adapter requirements without contacting live AO3.
- IndexedDB tests cover atomic version creation and selection, branch deletion, quota failure, schema upgrades, interruption recovery, garbage collection, one-job-per-work uniqueness, and concurrent operations.
- Backup tests cover hostile V5 and V6 archives, exact branch- and descriptor-preserving transactional round trips, and every local/backup migration from V1 through V6.
- Firefox E2E covers range selection through Entire Work, mixed per-chapter selections, popup/workspace/history closure and reconnection, streaming, cancellation, Pause, Needs review decisions, failed/retried chapters, Sectioned generation under all three Context profiles, restart/resume with retained Section checkpoints, targeted seam repair, explicit smaller-section retry, stale and removed chapters, branch creation/deletion, storage errors, and source/transformed work controls.
- Accessibility checks cover slider/select synchronization, chapter statuses, workspace phases, dialogs, Needs review, storage manager, keyboard use, and reduced motion.
- Automated tests call neither live AO3 nor a paid provider. Release requires one recorded manual NanoGPT smoke test on a small public two-chapter AO3 work plus three paid MiMo Sectioned-generation examples that actually produce multiple sections and collectively cover restart/resume, targeted seam repair, and explicit smaller-section retry. The record verifies no omission, duplication, image reordering, unexpected call, or spending-cap overrun and contains model/profile, calls, tokens, cost, and outcome but no story excerpt or credential.

### Multi-chapter acceptance scenario

Given a public AO3 work with several chapters, when the reader opens the Range workspace, selects a contiguous range or the entire work, reviews the context/adherence and cost preflight, and starts the job, then CanonShifter prepares bounded continuity context and transforms chapters sequentially. Completed chapter results become readable in place while unfinished chapters remain clearly labeled source. Closing UI surfaces does not stop the job; failure, review, cancellation, and restart preserve accepted chapters and provide explicit retry/resume decisions. Reloading or revisiting presents every fresh enabled result without another provider call, while changed chapters alone become Stale.

### Chapter version history

This release supersedes the earlier single-result, replacement, Source-only target, no-history, and V4 backup rules wherever they conflict with this section.

- A work-wide **Version history** extension page is launched from Quick controls and the Range workspace. Its launch control is disabled until any chapter in the work has at least two accepted versions.
- The page lists every chapter in the work, initially focuses the chapter from which it was opened, and collapses chapters with only one version. It uses a chronological list with parent labels rather than a lineage tree.
- Each version row shows its immutable chapter-local `Vn`, whether it is selected, **Based on Source** or **Based on Vm**, creation time, preset name or shortened instruction, provider/model, adherence outcome, charge, and stale state.
- Exactly one Source or fresh version is the reading selection for each active chapter. Selecting it updates the initiating tab and future visits; other already-open tabs retain their presentation until reload or an explicit change.
- Version numbers increase monotonically by creation order per chapter across branches and source fingerprints. Deletion never reuses a number or renumbers survivors.
- **Generate from this version** selects that version as the intended base and opens or focuses Quick controls with an explicit `Transformation base: Vn` indicator. It does not call the provider until the reader supplies or selects a new instruction and presses Generate.
- A descendant request sends only the selected parent text, the new instruction and guardrails, bounded current-reading continuity, and the identity-free style profile when enabled. Ancestor and sibling bodies, old instructions, prior conversations, lineage metadata, and receipts are not provider context.
- Adherence validates the candidate against its selected transformation base, the new instruction/guardrails, and current-reading continuity. AO3 Source remains the local fingerprint root, not the before-state for a descendant.
- Generating while Source is selected creates a new Source-rooted branch with the next version number. Generating from an older version creates a child branch and retains all existing descendants.
- During a range job, each target's transformation base remains frozen. Current-reading continuity advances with newly accepted earlier children in the same job, but never changes an unfinished target's base; **Published source only** continues using Source for prior context.
- A successful quick generation or accepted range checkpoint atomically creates one complete validated version and selects it. **Accept anyway** also creates a version after explicit acceptance. Partial, failed, cancelled, or unresolved Needs-review output creates none; identical accepted output still creates a distinct version with its own metadata.
- While generation is Active, Version history is read-only. During Paused, Interrupted, or Needs-review state, browsing, preview, and reading selection remain available, but deletion and competing generation remain locked until the job completes or is cancelled; candidates stay in the Range workspace.
- Work-level transformation enablement is independent of history and reading selections. Disabling a work shows Source without deleting either; re-enabling restores its retained selections. Selecting a version does not enable the work, while a successful explicit Generate enables and presents the initiating tab.
- A source fingerprint change preserves the lineage as Stale, falls its reading selection back to Source, and prohibits using stale versions as selections or transformation bases. Preview and deletion remain available; rebasing and merging are excluded.
- If a chapter disappears from the published work, its lineage moves to **Removed from published work** and retains its last-seen chapter descriptor. It is excluded from presentation, selection, ranges, context, and reading export, but remains recognizable, previewable, deletable, and backed up. The same chapter identity and fingerprint reconnect it; changed content leaves it stale.
- PDF, EPUB, Markdown, and TXT exports render only the composed current reading—Source or the selected fresh version for each included active chapter—and exclude version metadata, prompts, receipts, provider details, and alternate branches.

### Reading export

- A dedicated **Export workspace** is available from Quick controls for every eligible work, including Source-only works and works without Version history. The Range workspace and Version history link to the same surface.
- The reader chooses **Current chapter** or **Entire work**. Current chapter is the default even when the source site displays multiple chapters on one page; scope follows stable chapter identity and published order rather than visible page layout.
- Current chapter includes one active chapter. Entire work includes every active published chapter in order. Removed chapters, alternate branches, historical versions, temporary candidates, and unresolved output are excluded.
- Export composition follows each chapter's retained reading selection independently of temporary Show source presentation and work-level enablement. Source-selected and stale-selected chapters use fresh Source; fresh selected versions use their accepted transformed content.
- Immediately before artifact creation, CanonShifter acquires a fresh live **Export snapshot** and reloads the latest reading selections. If a fingerprint or selection changed after preflight, the workspace refreshes the composition and requires another explicit export action rather than silently producing a different document.
- Export requires a complete live snapshot from the supported site's source adapter. If required metadata or any included Source chapter cannot be refreshed, export is blocked; CanonShifter does not retain published Source bodies or metadata merely for offline export.
- A source-specific **Export source adapter** owns live acquisition and maps source identity, metadata, notes, ordered chapters, safe story structure, and images into one site-neutral model. Format renderers contain no AO3 selectors or AO3-specific vocabulary; AO3 is the only initial adapter and no generic arbitrary-page scraper is introduced.
- The shared metadata model contains required work title and ordered displayed authors, canonical source URL, optional summary and work-level notes, source-declared language, and ordered labeled tag groups whose labels and values preserve source-specific meaning without hard-coded AO3 fields.
- Export is blocked when title or displayed author identity cannot be parsed reliably. A displayed `Anonymous` author is preserved as-is. Empty optional tag groups, Summary, and Notes are omitted rather than rendered as blank sections; paragraph breaks are preserved.
- Every format begins with the same compact preamble: work title, Author or Authors, Source, grouped tags, Summary when present, and work-level Notes when enabled. EPUB represents it as the first spine item named **About this work**; no generated cover image, decorative cover, AI notice, or CanonShifter branding is added.
- The Export workspace provides an explicit **Include author notes** choice, defaulting on and independent of the page's Hide author notes presentation preference. When enabled, work-level notes appear in the preamble and chapter beginning/end notes remain labeled beside their chapter; when disabled, all author notes are omitted.
- Source and selected transformed chapters are normalized into one typed **Export document tree** containing only text, paragraphs, line breaks, headings, emphasis, strong text, blockquotes, horizontal rules, and story-body images. Source-page classes, styles, scripts, embeds, and other page markup are discarded; external link text is retained without a clickable link.
- The source adapter parses Source into the Export document tree. Selected transformed HTML passes the existing sanitization boundary and is parsed into the same tree at export time. PDF, EPUB, Markdown, and TXT renderers consume only this tree and the site-neutral export model.
- Story-body images retain their original document position and alt text. PDF renders available images in place; EPUB embeds successfully retrieved image bytes; Markdown uses normal image syntax with the canonical source URL; TXT uses `[Image: alt text]`, or `[Image]` when alt text is absent.
- Image retrieval begins only after an explicit export action, omits credentials and referrer, requests no broad persistent host access, and includes only story-body images—not tracking pixels, decorative site assets, avatars, or work skins. An unavailable image becomes its labeled marker and an explicit warning without failing the document.
- The Export workspace defaults to Current chapter and shows the parsed preamble, scope, note choice, ordered included chapters, each chapter's Source or `Vn` binding, image counts, and actionable warnings. V1 has no full cross-format rendered preview.
- Export is blocked while the work is actively generating, reviewing automatically, repairing, or saving. Paused, interrupted, failed, or manual Needs-review jobs may export only already accepted reading selections; temporary candidates never participate.
- The four independent actions are **Print / Save PDF**, **Download EPUB**, **Download Markdown**, and **Download TXT**. Each action produces one artifact; V1 has no download-all archive and remembers no default format.
- PDF uses semantic printable HTML and Firefox's native Print / Save PDF workflow, with accessible heading order, image alt text, print margins, and a page break before every chapter in Entire work scope. Current chapter places its heading after the preamble without an empty title page.
- EPUB is valid EPUB 3 with UTF-8 XHTML, native navigation, one chapter per spine document, embedded title/authors/source/tags/language metadata, and the preamble as **About this work**.
- Markdown is UTF-8 CommonMark-compatible text without YAML front matter. Chapters use level-two headings and horizontal-rule separators. TXT is UTF-8 plain text with normalized line endings, prominent chapter headings, image markers, and no Markdown syntax.
- The source adapter supplies a valid BCP 47 work language when available; otherwise format metadata uses `und`. Export never detects language from prose, translates, transliterates, or corrects story text or metadata.
- Every included chapter keeps a heading. In Entire work PDF each chapter begins on a new page; EPUB uses a new spine document; Markdown and TXT use their native prominent heading and separation. Current chapter adds no empty introductory page.
- Entire-work filenames are `{work-title}.{ext}`. Current-chapter filenames are `{work-title} - {chapter-number} - {chapter-title}.{ext}`. Names preserve Unicode while replacing unsafe filesystem characters, collapsing whitespace, trimming trailing dots/spaces, and falling back to the supported work identity. They exclude authors, version numbers, provider details, and timestamps.
- Artifact creation is atomic: missing or changed chapters, invalid required metadata, unsafe content, selection races, or format packaging errors produce no download and an actionable error. Image fallback is the sole non-fatal degradation. Retry always rebuilds from a fresh snapshot.
- Export artifacts, temporary printable documents, embedded image bytes, object URLs, and export history are ephemeral and excluded from extension storage and backups.
- The workspace displays a non-blocking responsibility notice asking readers to export only content they may use and to respect author rights and the source platform's terms. It creates no consent gate, legal guarantee, watermark, or artifact content.

#### Reading export acceptance tests

- Unit fixtures prove one Export composition renders equivalent metadata, note choice, chapter order, reading selections, document-tree structure, and image fallbacks in all four formats.
- Adversarial fixtures cover unsafe source markup, malformed transformed HTML, absent optional metadata, invalid required metadata, stale selections, selection/fingerprint races, failed images, missing alt text, Unicode, multiple authors, grouped tags, and every scope/filename boundary.
- EPUB packages pass structural tests and `epubcheck`. Printable HTML tests assert semantic headings, alt text, print styles, and chapter page breaks.
- Component tests cover preamble display, Current chapter default, scope changes, note inclusion, four independent actions, composition refresh requiring a second action, actionable failures, image warnings, and active-mutation locking.
- Firefox integration tests cover both scopes from Quick controls, links from Range and Version history, Source/`Vn` mixtures, stale fallback, note choices, downloads, transient cleanup, and PDF print-window behavior.
- Automated tests use deterministic local fixtures and never contact a live source or external image host. Release smoke testing opens EPUB in two independent readers and checks PDF pagination plus Markdown and TXT output.

### Explicitly outside the multi-chapter release

- Multi-chapter detection, extraction, or rendering for websites other than AO3.
- Authenticated/archive-locked AO3 works and warning interstitial handling.
- Non-contiguous chapter selections or different instructions/guardrails per chapter in one job.
- Parallel chapter generation, automatic job queues, or automatic restart resume.
- Manual editing of transformed prose, candidates, continuity briefs, style profiles, or ledgers.
- Per-chapter automatic-application switches, cross-device sync, sharing, publishing, or collaboration.
- Version diffs, version renaming, manual version editing, lineage merging/rebasing, tree visualization, annotations, or restoration of partial/failed candidates.
- Exporting individual historical versions or branches; publication-oriented exports contain only the composed current reading.

### Delivery sequence

- Introduce IndexedDB version-lineage storage, V6 backup/local migrations, and V1–V5 compatibility first.
- Add the site-neutral range engine and migrate single-chapter generation to one-chapter jobs with parity tests.
- Add the AO3 multi-chapter adapter and mixed rendering, then the Range workspace and checkpoint/resume workflow.
- Add adherence review/repair and hierarchical planning after deterministic orchestration is proven.
- Add Sectioned generation behind an internal development flag and remove the flag only after its automated and three-example paid MiMo evidence gate passes; expose no experimental user toggle.
- Use an internal development build flag but expose no partial experimental feature. Publish one complete release only after the multi-chapter verification gate passes.

## Functional requirements

### First-run onboarding

- First installation opens a concise onboarding/options page.
- Onboarding explains that CanonShifter reads only supported AO3 work pages and sends no story content or generation request merely because the reader visits AO3 or opens the toolbar popup. Opening the popup may refresh the selected NanoGPT model's catalog metadata.
- Onboarding identifies the data sent on Generate: eligible story segments, the transformation instruction, and essential request metadata.
- Before the multi-chapter feature is used, onboarding additionally explains that selected and causal prior chapter bodies may be sent for continuity planning, that AI-produced planning artifacts are retained only while a job is resumable, and that the extension requests larger local storage for work-sized data.
- Onboarding states that the configured provider receives content directly, charges the reader, and applies its own retention and content policies.
- Onboarding explains that credentials and transformations are stored locally, extension storage is not a dedicated secrets vault, backups exclude credentials, and CanonShifter sends no telemetry.
- Onboarding states that AI transformation and content softening are best-effort and may omit, invent, or preserve unwanted material.
- The reader must explicitly acknowledge the disclosure before first provider setup.
- Provider-origin permission is requested only from the reader-initiated Test connection action.
- Before every Generate action, the UI identifies the destination origin, model, estimated input tokens, reserved output tokens, and maximum estimated charge when both request-time input and output prices are known; otherwise it explicitly states that cost is unknown.
- The disclosure remains accessible from the options page.

### Provider setup

- CanonShifter retains exactly one active provider configuration.
- Provider setup offers exactly three retained Context profiles: **1M** (1,000,000 tokens, default), **262k** (262,144), and **131k** (131,072). Effective capacity is capped by a lower provider-reported limit; no custom or additional Context profile is offered.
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
- The numeric AO3 work ID is the work identity; query parameters and alternate URL forms do not create different works. Multi-chapter results additionally use stable AO3 chapter IDs.
- The extension fingerprints each chapter's normalized source segments eligible for transformation.
- The source text remains recoverable for the lifetime of the page without requiring a network reload.
- If extraction is uncertain or empty, the extension stops rather than transforming unrelated page content.

### Transformation request

- The reader can review or enter an instruction before starting.
- Before generation, CanonShifter displays estimated input tokens and reserved output tokens.
- Length guardrails provide reader-adjustable minimum and maximum bars from 25% through 200%. Their upper bound determines reserved output capacity, and they are best-effort model instructions rather than exact counters.
- Checking **AI’s choice** disables and visually mutes both length bars, omits the word-count contract from the prompt, and retains a 200% API output ceiling rather than authorizing an unbounded response.
- Dialogue guardrails offer Preserve meaning, Keep verbatim, and Allow rewriting. Strict editing asks the model to change only what the instruction requires and is enabled by default.
- Source-style fidelity is enabled by default and asks the model to preserve observable source voice unless the transformation instruction explicitly requests a stylistic change.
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
- Closing the toolbar popup, Range workspace, originating tab, or navigating that tab does not cancel a background-owned range job. Any still-open supported page may reattach to current progress; browser or extension shutdown discards the active partial output and leaves the job Interrupted for manual resume.
- Globally pausing CanonShifter stops the active provider operation, restores source views, and leaves the range job resumable without automatically restarting provider calls.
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
- When versions exist, the popup separately shows a tab-scoped **Show source** checkbox, a persistent **Apply automatically on future visits** checkbox, and a **Version history** launch action. Destructive version and branch deletion lives on the history page.
- Before generation, the provider origin, model, token reservation, and available cost estimate remain visibly adjacent to Generate without another disclosure click. After completion, that area shows the saved transformation receipt and restores it whenever the popup is reopened for the work.
- A compact persistent control near the AO3 work heading indicates Source, Generating, Transformed, or Stale and provides only the source/transformed presentation toggle; it does not change transformation enablement.
- The options page contains provider setup and testing, privacy disclosure, backup and restore, credential clearing, deletion of all data, and infrequent preferences.
- The Preset library is separate from provider options and contains the larger instruction and guardrail editors needed to manage User presets.
- An active transformation request continues if the toolbar popup closes, and reopening the popup restores its current progress and controls.
- Pre-job transformation instruction drafts and guardrails are retained temporarily per tab and work identity for the browser session, but are cleared after success, tab closure, navigation to another work, or browser restart and are excluded from backups. Once a range job starts, its frozen instruction and guardrails belong to resumable job state rather than the draft.
- Page presentation is temporary browser-session state excluded from backups; transformation enablement is retained local data included in backups.
- Progress uses honest phases and elapsed time rather than a fabricated percentage. A compact in-page control shows phase, received characters, elapsed time, and Cancel while generation is active.
- Cancellation and stream failure discard partial output, restore the pre-generation presentation, retain the instruction for manual retry, and never retry automatically.
- Quiet providers show “Still waiting” after 15 seconds; an active request has a 30-minute hard safety limit.
- After success, completion duration and character count remain visible for 10 seconds before the normal Transformed state returns.
- The first release has no draggable panel, browser context menu, sidebar, or full-page transformation editor.
- The compact in-page control and options page do not show cost details; V1 has no spending dashboard or cross-transformation cost history.

### Local retention

- Source story text is persisted only inside a temporary work snapshot while a range job is resumable; completed chapter results retain fingerprints rather than AO3 source bodies, and finishing or cancelling removes the snapshot.
- Each chapter retains an immutable, storage-bounded lineage of accepted versions and one reading selection. A transformed work may group lineages for many chapters under one work-level enablement.
- A successful explicit Generate appends and selects a new version, enables the work, and presents it in the initiating tab. Other open tabs retain their current presentation; future visits use the retained reading selections while the work is enabled.
- Existing versions, selections, enablement, and receipts remain intact while generation is pending and whenever it fails or is cancelled.
- A saved chapter version contains transformed text, immutable version and parent identities, a chapter-local creation number, exact effective transformation instruction and guardrails, AO3 work/chapter identity, source fingerprint, provider/model identifier, creation time, adherence outcome, and an optional transformation receipt.
- Saved transformations do not expire automatically in the first release.
- Reloading or revisiting the same page reapplies each fresh reading selection while that transformed work is enabled.
- The reader can disable a transformed work without deleting its versions or reading selections.
- The reader can delete a leaf version, a confirmed version branch, a chapter lineage, a selected range's lineages, or all transformed data for a work.
- The reader can delete all locally retained CanonShifter data.
- Provider configuration and API credentials are retained separately from transformations and can be cleared independently.
- Provider configuration, credentials, and transformations use local extension storage only and are never placed in browser synchronization storage.
- CanonShifter discloses that local browser extension storage is not a dedicated secrets vault.
- Pausing CanonShifter does not delete retained data.
- A selected version is reapplied only when its AO3 work/chapter identity and source fingerprint match.
- If the source fingerprint has changed, its version lineage is marked stale, its reading selection falls back to Source, and the reader can preview, regenerate from current Source, or delete the stale lineage.
- A stale version is never silently applied to revised source text or used as a transformation base.
- If a valid result cannot be persisted because storage is full, CanonShifter displays it in the current tab as Unsaved while preserving the previous saved transformation.
- An unsaved result clearly warns that it will be lost when the page, browser, or extension closes.
- The reader can manage retained transformations and retry saving the in-memory result without another AI request.
- CanonShifter never deletes older transformations automatically to free space.
- Reload presents each fresh reading selection when the work is enabled; otherwise it shows source text.

### Data portability

- The extension provides a manual V6 `.canonshifter` backup containing chapter-version lineages, chapter descriptors, reading selections, work enablement, transformation receipts, exact effective instructions and guardrails, User presets, non-secret provider configuration, and extension preferences.
- API keys and other credentials are never included in a backup.
- Restore validates the entire file and supported schema version before changing local data.
- V1 through V5 backups remain importable through documented migrations. Each legacy transformation becomes a Source-rooted V1 chapter version after any required fingerprint reconciliation; V5 preserves its existing version graph and gains descriptors only from later live observations. Unknown versions and malformed data are rejected without partial import.
- Restore is transactional and replaces all backup-owned state, including User presets, only after the complete backup validates successfully. It does not merge presets or support preset-only import files in V1.
- After validation and before mutation, restore shows the backup schema version plus transformation and User preset counts and states that current backup-owned data will be replaced. The reader must choose **Restore and replace** to proceed.
- When an older backup lacks User presets while current User presets exist, the confirmation explicitly warns that continuing will remove the current presets.
- Existing legacy local state is migrated with the same version-specific defaults before use, without deleting transformations or credentials.
- Pricing is accepted only when model metadata explicitly declares USD per million tokens and supplies finite non-negative prompt and completion prices. The selected model metadata is refreshed when the popup opens; refresh failure makes cost unknown without blocking generation.
- Accepted pricing snapshots record their retrieval time. V1 has no manual price entry and no provider-specific pricing interpretation outside NanoGPT's documented contract.
- A valid restore replaces all existing non-credential CanonShifter data only after explicit reader confirmation; the first release does not merge or partially import backups.
- A failed validation changes nothing.
- Restored transformations undergo normal work-ID and source-fingerprint checks when their AO3 pages are visited.
- Backup export is distinct from PDF, EPUB, Markdown, or TXT Reading export.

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
- Storage tests cover atomic version append/selection, branch deletion, quota failure, per-work enablement, per-tab presentation, transformation receipts, backup round-trip, invalid-backup rejection, and every supported schema migration.
- Automated Firefox 140 ESR tests cover initial streaming transformation, popup close/reopen, same-work reload during streaming, cancellation baseline restoration, reload restoration, pause, source/transformed presentation, transformation enablement, stale detection, provider permission denial, and malicious-output sanitization.
- Automated accessibility checks cover the toolbar popup, options page, and every state of the in-page control, including active progress and errors.
- Production artifacts pass Mozilla `web-ext lint` against the declared minimum Firefox version.
- Automated tests call neither live AO3 nor a paid AI provider.
- A live NanoGPT smoke test is manual and opt-in before release.

### Permissions

- V1 requires local storage. The multi-chapter release additionally requires `unlimitedStorage` for persistent work-sized IndexedDB data and discloses that purpose.
- Required host access is limited to `https://archiveofourown.org/*`, and content-script matching is further limited to AO3 work-page patterns.
- CanonShifter does not request tabs, browsing history, cookies, downloads, clipboard, or notifications permissions.
- Provider origins are optional host permissions requested only as part of the reader-initiated Test connection action.
- CanonShifter requests only the configured provider's exact origin at runtime, even when a broader optional HTTPS match pattern must be declared in the manifest.
- Custom provider endpoints require HTTPS, except loopback HTTP endpoints for local models; loopback configurations must not require an API key.
- Authenticated provider requests reject redirects. CanonShifter grants only the active provider's Firefox scheme-and-host permission scope, revokes the previous scope when the provider changes or its credential is cleared, and pins requests to the configured base URL because Firefox host permissions cannot restrict ports.
- Provider credentials remain background-owned in local extension storage, are disclosed as non-vault storage, and never enter content-script messages, diagnostics, or backups. The options page provides a separate credential-clear action.
- Model-produced and restored markup is reconstructed through a fixed grammar limited to paragraphs, line breaks, headings, emphasis, strong emphasis, block quotes, and horizontal rules. Elements outside that grammar contribute no attributes; executable and foreign-namespace subtrees are discarded.
- Backup restore treats files as hostile input: legacy JSON backups retain their schema-specific limits, while V5 and V6 archives apply bounded entries, a total expanded-size limit, hashes, exact paths, duplicate-entry rejection, graph validation, and compression-ratio limits before replacement begins.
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

## Confirmed first-release decisions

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
- Supporting arbitrary websites may require reader-assisted story selection rather than a growing collection of fragile automatic extractors.
