# CanonShifter

CanonShifter presents reader-requested variations of online stories while preserving a clear boundary between the published source and the reader's local experience.

## Language

**Source text**:
The story text published in a supported source chapter before CanonShifter changes its presentation.
_Avoid_: Original, canonical text

**Transformation instruction**:
The reader-selected direction describing how source text should be changed.
_Avoid_: Command, query

**Preset**:
A named reusable transformation instruction with guardrail defaults that are copied into the current instruction draft when selected.
_Avoid_: Prompt, transformation engine

**Built-in preset**:
A read-only preset shipped with CanonShifter that may be copied into a new User preset but cannot be edited or deleted.
_Avoid_: Default User preset, locked prompt

**User preset**:
A reader-created preset with a stable internal identity containing a name, transformation instruction, and guardrail defaults. It is retained locally and included in backups. It never owns provider, presentation, pause, or site/work state. Editing a draft created from it does not change the preset without an explicit update action.
_Avoid_: Manual preset, saved prompt, custom setting

**Preset library**:
The extension surface where readers create and manage User presets while built-in and User presets remain selectable from the reader popup.
_Avoid_: Preset popup, provider settings, prompt manager

**Range workspace**:
The extension surface where readers select a chapter range, review cost and call estimates, start or resume a range job, and resolve chapter statuses while the supported website remains the reading surface.
_Avoid_: Reader popup, transformed-work viewer, provider settings

**Transformation**:
A reader-requested relationship between source chapter text, a transformation instruction, and resulting transformed text, retained as a chapter result after acceptance.
_Avoid_: Edit, revision

**Page presentation**:
The reader-visible choice between source text and available transformed text for one AO3 work in one browser tab. A multi-chapter page may be mixed when only some visible chapters have chapter results.
_Avoid_: Transformation enabled, saved view, Show source setting

**Mixed presentation**:
A multi-chapter page presentation in which completed chapters show transformed text while active, failed, stale, or unfinished chapters show their clearly labeled current state or source text.
_Avoid_: Partial transformed text, broken transformation, inconsistent view

**Chapter status**:
The reader-visible state of one chapter in a multi-chapter presentation: Source, Generating, Transformed, Needs review, Skipped, Failed, or Stale.
_Avoid_: Range progress, transformation enabled, page presentation

**Adherence review**:
A bounded AI evaluation of a candidate chapter result against its source chronology, transformation instruction, continuity brief, guardrails, and style-fidelity choice. It may trigger at most one repair attempt.
_Avoid_: Agent loop, content moderation, proofreading

**Needs review**:
A paused chapter status indicating that a candidate chapter result still violates one or more adherence requirements after its permitted repair attempt and requires an explicit reader decision.
_Avoid_: Failed, Stale, provider refusal

**Skipped chapter**:
A selected chapter whose candidate was explicitly discarded so a range job could continue while that chapter remained source text.
_Avoid_: Unselected chapter, Failed, deleted chapter result

**Transformation enabled**:
The retained per-work choice that determines whether a saved transformation is automatically presented on visits while keeping the transformation available for later use.
_Avoid_: Page presentation, Paused, deleted

**Transformation receipt**:
The retained provider-reported token usage and request-time pricing snapshot associated with a completed transformation, used to show a calculated token cost or an explicitly provider-reported charge without maintaining spending history.
_Avoid_: Invoice, budget, current price estimate

**Job spending cap**:
The reader-approved maximum estimated or provider-reported charge a range job may incur before it pauses ahead of another provider call. It is enforceable only when usable pricing information exists.
_Avoid_: Account budget, provider credit limit, guaranteed final charge

**Generation session**:
The active attempt to produce one chapter result inside a range job, bound to its chapter identity and including its instruction, progress, and partial transformed text until it completes, fails, or is cancelled.
_Avoid_: Request, popup state

**Partial transformed text**:
Incomplete AI-produced text shown live in the story body during a generation session. It is temporary and never a saved transformation.
_Avoid_: Draft transformation, saved text, final output

**Generation phase**:
The reader-visible stage of a generation session: sending, waiting for first text, writing, finalizing, or saving.
_Avoid_: Busy, percentage complete, loading

**Instruction draft**:
The transformation instruction temporarily retained for one browser tab and work identity while the reader edits it before starting a range job. It may survive popup closure within the current browser session, but is not a saved preference or backup datum.
_Avoid_: Saved prompt, preset, generation request

**Generation baseline**:
The exact chapter presentation that existed when a generation session began: either source text or its last accepted chapter result. Cancellation or failure restores this presentation and discards partial transformed text.
_Avoid_: Source text, partial output, fallback text

**Paused**:
The global state that temporarily masks page presentation with source text and suppresses automatic transformation reapplication while retaining saved transformations and eligible pre-Pause presentation choices.
_Avoid_: Disabled, deleted, turned off

**Transformed text**:
AI-produced story text displayed locally in place of source text without changing the publishing site.
_Avoid_: New original, published revision

**Safe transformed markup**:
The reconstructive markup format permitted for transformed text: a fixed set of structural and emphasis elements with no attributes, URLs, styles, executable elements, foreign namespaces, or unknown elements.
_Avoid_: Sanitized HTML, trusted AI output

**Supported page**:
A publicly accessible AO3 work page whose single-chapter or Entire Work structure CanonShifter can identify with sufficient confidence to extract and render safely.
_Avoid_: Any webpage, compatible website

**Story body**:
The narrative text eligible for transformation, excluding author notes, site navigation, comments, ratings, and other surrounding page content.
_Avoid_: Page content, document

**Chapter range**:
A reader-selected, contiguous sequence of chapters from one AO3 work that a range job may transform. A range containing the work's first through last chapters is the entire work, not a separate generation mode.
_Avoid_: Batch, chapter list, whole-work mode

**Work snapshot**:
An immutable, locally parsed view of an AO3 work's ordered chapters and eligible story bodies acquired for one range job. Every selection, context input, and source fingerprint in that job derives from the same snapshot.
_Avoid_: AO3 download, cached work, provider payload

**Range job**:
One reader-initiated attempt to prepare context and transform a chapter range using a frozen instruction, guardrails, style-fidelity choice, provider model, work snapshot, and continuity brief. It tracks ordered chapter progress without making the range an all-or-nothing transaction.
_Avoid_: Atomic generation, whole-work request, queue

**Range job phase**:
A factual reader-visible stage of range processing: preparing a snapshot, planning context, transforming a chapter, reviewing, repairing, or saving. Overall progress is expressed with chapter and partition counts rather than a predicted percentage.
_Avoid_: Completion percentage, spinner state, chapter status

**Interrupted range job**:
A retained range job paused because its active provider operation ended with a browser or extension restart. Completed chapter results remain available, partial streamed output is discarded, and continuation requires explicit reader action.
_Avoid_: Failed job, automatically resumed request, cancelled job

**Chaptered work**:
A supported story represented as an ordered collection of stable chapter identities and eligible story bodies, independent of how a particular website publishes or displays those chapters.
_Avoid_: AO3 work, multi-page scrape, chapter range

**Chapter result**:
A completed, independently retained transformation of one chapter within a range job. Completed chapter results survive cancellation or failure of another chapter in the same job.
_Avoid_: Partial transformed text, range fragment, checkpoint file

**Transformed work**:
The locally retained collection of chapter results for one AO3 work together with its work-level transformation enablement.
_Avoid_: Whole-work output, merged transformation, range job

**Current reading**:
The causal chapter history visible to the reader, using a fresh accepted chapter result where one exists and AO3 source text otherwise. It may guide later range jobs but never replaces AO3 source as the input for a selected target chapter.
_Avoid_: Transformed source, alternate canon, work snapshot

**Context chapter**:
An unselected chapter preceding a chapter range that is supplied to the AI provider only to improve continuity and adherence. Its text is not rewritten or included in the transformed result; later unselected chapters are not context chapters.
_Avoid_: Hidden target, memory chapter, reference document

**Continuity brief**:
A compact, AI-produced account of the identities, relationships, viewpoint, tense, timeline, terminology, and unresolved facts needed to transform a chapter range coherently. It guides chapter transformations but is not transformed story text.
_Avoid_: Story summary, long-term memory, generated outline

**Continuity ledger**:
A strictly bounded, replace-in-place account of reader-version facts established by accepted chapter results and needed by later chapters in the same range job. It supplements but does not modify the source-derived continuity brief.
_Avoid_: Append-only memory, partition brief, transformed chapter summary

**Partition brief**:
A compact continuity account produced from one chapter-boundary partition when the relevant source cannot fit in a single continuity-planning call. Partition briefs are synthesized into the range job's continuity brief and are not transformed story text.
_Avoid_: Chapter result, recursive memory, chunk summary

**Style fidelity**:
The default transformation constraint that preserves the source author's observable narrative voice unless the transformation instruction explicitly requests a stylistic change.
_Avoid_: Style cloning, author identity, unchanged prose

**Style profile**:
An identity-free account of observable source traits such as viewpoint, narrative distance, tense, diction, sentence rhythm, dialogue conventions, tone, figurative density, interiority, and distinct character voices. It supports style fidelity without sending or prompting from an author's username or identity.
_Avoid_: Author persona, imitation target, authorship metadata

**Fixed story image**:
A chapter-owned image already present inside a story body that remains unchanged and ordered among transformed text without sending its binary data or URL to the AI provider. Its reconstructive placeholder is local to that chapter.
_Avoid_: Generated image, attachment, transformed content

**Author notes**:
Site-structured notes attached to a work but outside its story body. In the first release, these are AO3's beginning and ending note sections.
_Avoid_: Story text, content warning

**Author intrusion**:
Clearly extradiegetic author commentary embedded inside a story body, such as an update, apology, review request, or author-to-reader aside. Intentional narrator or character fourth-wall breaks are not author intrusions by default.
_Avoid_: Author notes, narrative voice

**Work identity**:
The AO3 work ID used to associate chapter results and work-level transformation enablement across reloads, revisits, query parameters, and alternate URL forms.
_Avoid_: Page identity, URL

**Chapter identity**:
The stable pair of an AO3 work ID and AO3 chapter ID used to associate a chapter result with its source chapter. A single-chapter work receives a stable synthetic chapter ID.
_Avoid_: Chapter number, chapter URL, DOM position

**Source fingerprint**:
A stable digest of one chapter's normalized source segments eligible for transformation, used to recognize whether that chapter's source has changed since its chapter result was produced.
_Avoid_: Page version, work ID

**Stale transformation**:
A chapter result whose source fingerprint no longer matches its current source chapter and therefore cannot be presented until replaced or deleted. Staleness in one chapter does not invalidate matching chapter results in the same transformed work.
_Avoid_: Broken transformation, old version, stale work

**AI provider**:
The reader-selected external service that receives a transformation request and returns transformed text using the reader's own credential.
_Avoid_: CanonShifter server, AI backend

**Provider configuration**:
The base URL, credential, model identifier, and context limit that tell CanonShifter which OpenAI-compatible AI provider to call safely.
_Avoid_: Provider integration, account

**Provider credential**:
The reader-supplied secret used to authenticate directly with an AI provider, retained in local extension storage for convenience but excluded from backups, diagnostics, content-script messages, and other retained records.
_Avoid_: CanonShifter key, encrypted key

**Active provider origin**:
The single Firefox permission scope for the configured provider's scheme and host. Firefox match patterns cannot restrict ports, so credential-bearing requests remain pinned to the configured base URL and reject redirects; replacing or clearing the active provider revokes the previous scope.
_Avoid_: Allowed websites, provider allowlist

**Backup**:
A bounded, versioned, strictly validated, credential-free package of CanonShifter's retained chapter results, non-secret configuration, and preferences that can replace local extension data during restore. Imported backups are untrusted; supported older schemas receive documented defaults, while unknown versions and unsafe transformed markup are rejected.
_Avoid_: Story export, synchronization

**Release-security baseline**:
The minimum evidence required before publishing CanonShifter: no known reachable vulnerability of any severity in shipped extension code, documented acceptance of build-only vulnerabilities, reviewed protection of provider credentials and permissions, and tested sanitization of AI-produced content before DOM insertion.
_Avoid_: Zero audit findings, security complete

**Accepted build-time vulnerability**:
A known dependency advisory that is absent from the packaged extension, receives no untrusted input in the release workflow, has no safe maintained fix, and is documented with a reachability assessment, owner, and expiration no more than 90 days away. Renewal requires a fresh assessment, and every release reviews the acceptance.
_Avoid_: Ignored vulnerability, harmless advisory

**Release-security gate**:
The automated and manual checks that demonstrate a build meets the release-security baseline, rejecting unknown high- or critical-severity advisories and expired vulnerability acceptances before publication.
_Avoid_: Audit script, security checklist

**V1 verification gate**:
The deterministic automated and explicit manual evidence required to show CanonShifter's first-release reader workflow, failure recovery, storage compatibility, accessibility, and NanoGPT-first provider boundary behave as accepted. Publication requires a live NanoGPT smoke test; provider unavailability delays the release rather than waiving its primary provider path.
_Avoid_: Release-security gate, unit tests, smoke test

**Multi-chapter verification gate**:
The automated adapter, orchestration, storage, migration, backup, rendering, and Firefox evidence plus one recorded live NanoGPT two-chapter smoke test required before multi-chapter behavior is published.
_Avoid_: V1 verification gate, parser tests, manual browsing

**Release build**:
A clean, reproducible build from one identified commit and pinned Node, npm, and lockfile inputs, producing extension and source archives accompanied by artifact hashes, verification results, and vulnerability-acceptance evidence.
_Avoid_: Production build, ZIP command
