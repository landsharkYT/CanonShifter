# CanonShifter

This is CanonShifter's engineering glossary. It defines the terms used in requirements, ADRs, storage records, and tests. It is not reader-facing copy.

Definitions should identify a concept in one or two sentences. Put lifecycle rules, validation behavior, and implementation constraints in requirements or ADRs.

## Language

**Source text**:
The story text published in a supported source chapter before CanonShifter changes its presentation.
_Avoid_: Original, canonical text

**Transformation instruction**:
The reader-selected direction describing how the transformation base should be changed. A child version does not inherit its parent's instruction, though that prior instruction remains retained as parent metadata.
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
A reader-requested relationship between a transformation base, a transformation instruction, and resulting transformed text retained as a chapter version after acceptance.
_Avoid_: Request, provider call

**Inline editing mode**:
A Quick-only, tab-and-work-scoped transformation mode that limits the AI’s editing authority to one Eligible inline selection while treating the surrounding chapter as continuity context. It follows the current Instruction draft across popup closure but not into presets, backups, another story tab, or a Range job; a successful inline transformation produces one complete ordinary Chapter version, keeps the mode enabled, and consumes the target so another edit requires a new selection.
_Avoid_: Partial chapter mode, text editor, range transformation

**Eligible inline selection**:
Exactly one nonempty contiguous character range wholly contained within one visible Story body and one Chapter; CanonShifter never expands its endpoints to structural boundaries. Ordinary safe text formatting may cross the range, while a selection touching Fixed story images, unsupported structure, author notes, site interface content, multiple chapters, mixed presentation containers, or multiple disjoint ranges is ineligible and receives a boundary-specific explanation.
_Avoid_: Highlight, cursor selection, selected page text

**Inline context**:
The read-only transformation-base prose surrounding an Eligible inline selection. It contains the complete chapter when that safely fits the provider context; otherwise it contains the largest balanced structural windows before and after the selection, prioritizing nearby prose and explicitly disclosing the reduced scope.
_Avoid_: Editable text, Context chapter, Boundary context

**Inline transformation base**:
The complete visible Source or Chapter version that contains an Eligible inline selection and becomes the parent of the resulting complete Chapter version. Inline editing never substitutes a different retained Reading selection for the presentation from which the reader selected text.
_Avoid_: Hidden reading selection, selected fragment, partial version

**Inline edit target**:
The Eligible inline selection atomically frozen with its Inline transformation base when Generate is pressed. Any prior change to its page, presentation, chapter, source fingerprint, selection endpoints, or surrounding structure invalidates it before provider use; after validation, loss of browser focus or selection does not alter the active operation.
_Avoid_: Live cursor range, retained highlight, editable fragment

**Inline target status**:
The popup’s current assessment of the page selection for Inline editing: Missing, Eligible, or Ineligible with a boundary-specific explanation. Eligible status identifies its visible base and bounded preview without retaining story prose as a preference or backup datum.
_Avoid_: Validation toast, saved selection, generation status

**Inline target visibility**:
Whether the currently registered story page can prove that it contains an active frozen Inline edit target. Navigation after generation begins does not invalidate the operation, but Partial inline replacement is rendered only while the target is visible; completed paginated results may offer a dedicated action to view the edited location without forcing navigation.
_Avoid_: Job validity, active tab, selected page

**Inline replacement**:
The provider-produced safe story fragment that replaces exactly one Inline edit target before CanonShifter assembles a complete Chapter candidate. Complete deletion is an explicit replacement outcome; an empty, missing, or incomplete provider response is never inferred to mean deletion.
_Avoid_: Partial Chapter version, empty provider output, DOM patch

**Partial inline replacement**:
Incomplete validated provider output shown only inside the frozen Inline edit target while the unchanged remainder of its Inline transformation base stays visible. Failure or cancellation restores the complete base, and a possible deletion remains visibly pending until its explicit final result validates.
_Avoid_: Partial Chapter version, disappearing selection, saved replacement

**Inline insertion anchor**:
An Eligible inline selection containing only one or more whitespace characters, used to add story text at an exact position without granting authority over neighboring prose. Because it has no source words, percentage-based replacement length is undefined and optional fixed Length limits use absolute added-word counts instead.
_Avoid_: Collapsed cursor, empty selection, paragraph target

**Inline replacement length**:
The word-count relationship between an Inline replacement and the selected text it replaces, rather than the complete assembled Chapter. Fixed minimum and maximum percentages remain authoritative, while an Inline insertion anchor has no percentage baseline.
_Avoid_: Chapter length, output-token limit, inserted character count

**Sectioned inline generation**:
The use of ordinary Generation sections wholly inside an oversized Inline edit target, producing one assembled Inline replacement and ultimately one complete Chapter version. Its outer context remains read-only and no Generation section may cross the frozen target endpoints.
_Avoid_: Whole-chapter sectioning, multiple inline versions, expanded target

**Inline structural reflow**:
The minimum safe-container restructuring required to splice an Inline replacement at exact character endpoints, including splitting or joining paragraphs around newly added block content. It may change story structure inside the splice but must preserve all unselected story text equivalently after normalization.
_Avoid_: Expanded selection, neighboring prose rewrite, page reformatting

**Inline preservation invariant**:
The application-enforced requirement that assembling an Inline replacement preserves the normalized story content before and after its frozen target exactly. Provider instructions reinforce this boundary but cannot weaken it; a candidate that violates it creates no Chapter version.
_Avoid_: Best-effort constraint, adherence preference, full-chapter diff

**Inline validation**:
The local acceptance check applied to an Inline replacement and its assembled complete Chapter candidate, covering safe markup, preservation, scoped Length limits, surrounding-context leakage, structural reflow, and explicit deletion. It adds no mandatory AI review call.
_Avoid_: Adherence review, seam review, provider self-check

**Inline preflight**:
The scope, capacity, call-count, and charge disclosure for a frozen Inline edit target, including selected size or insertion status, full or bounded context, any Sectioned inline generation, reserved replacement output, and the maximum cost of one possible Inline contract repair.
_Avoid_: Range preflight, confirmation dialog, chapter cost estimate

**Inline contract repair**:
The single automatically permitted regeneration of an Inline replacement after a locally identified correctable contract violation. Its possible charge is included in preflight and the approved spending cap; a refusal, post-output transport failure, unsafe result, or second violation is not retried automatically.
_Avoid_: Adherence repair, unbounded retry, provider network retry

**Resumable inline edit**:
A failed Inline edit whose frozen target remains temporarily reusable without reselection while the same browser-session tab, work, chapter, visible base fingerprint, and surrounding structure still match. Success, cancellation, replacement, restart, or drift discards that target, which is never included in a backup.
_Avoid_: Saved selection, persistent highlight, automatic retry

**Inline transformation metadata**:
The durable indication that a Chapter version resulted from Inline editing together with selected and replacement character and word counts. It excludes selected prose, Inline context, browser endpoints, source-page position, and previews.
_Avoid_: Saved selection, inline diff, retained target

**Inline selection mapping**:
A Source-adapter proof that both browser-selection endpoints identify one exact character range in one normalized visible Story body and Chapter. It preserves occurrence and source-page identity where needed; matching selected prose by text alone is not a valid mapping.
_Avoid_: Text search, DOM range retention, fuzzy anchor

**Transformation base**:
The source text or selected chapter version whose story text is directly transformed. A descendant version sends its selected parent's text rather than its ancestry as transformation input, while source text remains the immutable lineage root and local drift reference.
_Avoid_: Generation baseline, context version, prompt context

**Version lineage**:
The immutable ancestry connecting source text to its descendant chapter versions through each version's transformation base.
_Avoid_: Undo stack, mutable draft history, provider conversation

**Version branch**:
A lineage path created when a reader transforms an older selected chapter version while retaining descendants that were created from another version. Versions remain numbered by creation order and identify their parent; deleting a non-leaf version deletes its branch so descendants are never orphaned.
_Avoid_: Overwritten history, forked work, duplicate chapter

**Version number**:
A stable, monotonically increasing display number assigned in chapter-local commit order across every branch and source fingerprint. Concurrent accepted siblings receive distinct numbers; deletion never reuses a number, while an aborted checkpoint creates no version and consumes none.
_Avoid_: Work revision, lineage depth, array index

**Page presentation**:
The temporary reader-visible choice between showing source text or each chapter's reading selection for one supported work in one browser tab. Showing source does not change retained reading selections, and a multi-chapter page may be mixed when chapters select different versions or Source.
_Avoid_: Transformation enabled, saved view, Show source setting

**Reading selection**:
The retained per-chapter choice of Source or one fresh chapter version used for future visits, transformed presentation, and as that chapter's transformation base. An accepted new version becomes the selection atomically; if unexpected concurrent checkpoints succeed, the last committed checkpoint becomes selected without discarding either version.
_Avoid_: Page presentation, latest version, transformation enabled

**Word-count comparison**:
A reader-visible comparison between a chapter's Source text and its visible Transformed text, including complete Unsaved output. It remains anchored to Source even when the visible version was transformed from another version; Source presentation exposes only the Source count, and a Stale selection has no comparable transformed count.
_Avoid_: Original-versus-new count, transformation-base count, OG count

**Word-count difference**:
The relative change from Source word count to visible Transformed-text word count, expressed as a whole percentage: larger, smaller, or the same length.
_Avoid_: Growth score, length quality, token difference

**Visible chapter**:
The chapter containing the reading viewport's center line. A single-chapter page has one Visible chapter; on an Entire Work page it changes as the reader scrolls and remains the prior chapter while the center crosses inter-chapter space.
_Avoid_: First chapter, current URL chapter, selected range chapter

**Version history**:
The storage-bounded, work-wide collection of immutable chapter versions and their lineage, retained until explicit deletion without a fixed version-count limit or silent eviction. Its dedicated reading surface permits exactly one Source or version selection per chapter and becomes available when any chapter in the work has multiple versions.
_Avoid_: Work revision, provider chat history, undo buffer

**Mixed presentation**:
A multi-chapter page presentation in which chapters may show different reading selections while active, failed, stale, unfinished, or Source-selected chapters show their clearly labeled state or source text.
_Avoid_: Partial transformed text, broken transformation, inconsistent view

**Chapter status**:
The reader-visible state of one chapter in a multi-chapter presentation: Source, Generating, Transformed, Needs review, Skipped, Failed, or Stale.
_Avoid_: Range progress, transformation enabled, page presentation

**Adherence review**:
A bounded AI evaluation of a candidate chapter version against its transformation base, transformation instruction, current-reading continuity, guardrails, and style-fidelity choice. It may trigger at most one repair attempt without treating AO3 Source as the before-state of a descendant version.
_Avoid_: Agent loop, content moderation, proofreading

**Needs review**:
A paused chapter status indicating that a candidate chapter version still violates one or more adherence requirements after its permitted repair attempt and requires an explicit reader decision.
_Avoid_: Failed, Stale, provider refusal

**Skipped chapter**:
A selected chapter whose candidate was explicitly discarded so a range job could continue while that chapter remained source text.
_Avoid_: Unselected chapter, Failed, deleted chapter version

**Transformation enabled**:
The retained per-work choice that determines whether chapter reading selections are automatically presented on visits while keeping version history and selections available when disabled.
_Avoid_: Page presentation, Paused, deleted

**Transformation receipt**:
The retained provider-reported token usage and request-time pricing snapshot associated with a completed transformation, used to show a calculated token cost or an explicitly provider-reported charge without maintaining spending history. For Sectioned generation it contains a chapter total and bounded phase/section call breakdown without provider payloads.
_Avoid_: Invoice, budget, current price estimate

**Job spending cap**:
The reader-approved maximum estimated or provider-reported charge a range job may incur before it pauses ahead of another provider call. It is enforceable only when usable pricing information exists.
_Avoid_: Account budget, provider credit limit, guaranteed final charge

**Generation session**:
The active attempt to produce one chapter version inside a range job, bound to its chapter identity and including its instruction, progress, and partial transformed text until it completes, fails, or is cancelled.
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

**Instruction improvement**:
An AI-assisted, materially more actionable proposal that optimizes an Instruction draft for the downstream rewrite AI while preserving the reader’s intent and authoritative guardrails. When the reader explicitly enables Target context, the proposal may tailor that guidance to the exact transformation bases selected for the operation, but it never invents transformation goals, story events, or unresolved intent.
_Avoid_: Prompt generation, guardrail optimization, automatic preset

**Target context**:
The current transformation target supplied only when explicitly included in an Instruction improvement request: complete transformation bases for ordinary Quick or Range work, or the Inline edit target with its Inline context for Inline editing. It excludes unselected and prior-continuity chapters, Author’s Notes, and optional Source-provided story details; changing an included target or base makes the resulting proposal stale.
_Avoid_: Chapter context, Story details, Tag context, entire Work context

**AI charge confirmation**:
The optional warning shown before a reader explicitly requests a bounded AI-backed operation such as Instruction improvement. It identifies the actual provider inputs and shows a maximum estimated charge when pricing is known; suppressing it never enables Target context or authorizes automatic provider calls.
_Avoid_: AI permission, automatic AI consent, provider authorization

**Generation baseline**:
The exact chapter presentation that existed when a generation session began: either source text or its selected chapter version. Cancellation or failure restores this presentation and discards partial transformed text.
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

**Source adapter**:
The source-owned boundary that recognizes eligible pages, supplies stable identities, extracts story structure, and renders transformed reading for one Source identity. It declares optional capabilities rather than simulating features its source cannot support safely.
_Avoid_: Generic scraper, site plugin, format adapter

**Source manifest**:
The compiled identity, display name, permission patterns, and capability declarations for one Adapter registry entry. It contains no page state or remotely supplied configuration.
_Avoid_: Extension manifest, source settings, adapter code

**Page adapter**:
The mandatory source-specific component that recognizes a Supported page, produces its normalized Page snapshot and current-chapter export data, and proves Inline selection mapping from eligible visible Story text.
_Avoid_: Generic scraper, Work acquisition adapter, DOM snapshot

**Reading renderer**:
The mandatory source-specific component that owns live DOM anchors and applies Source, generating, stale, and transformed presentation to a Supported page using sanitized CanonShifter content.
_Avoid_: HTML sanitizer, Export renderer, page scraper

**Work acquisition adapter**:
The optional source-specific component that acquires one complete ordered Work snapshot for Range and Entire-work export workflows. Failure produces no partial Work snapshot.
_Avoid_: Page adapter, chapter crawler, cached work

**Tag-context adapter**:
The optional source-specific component that maps a publication source's safely extractable labeled taxonomy into Tag context.
_Avoid_: Universal tag parser, metadata scraper, preset

**Adapter registry**:
The release-owned catalog of compiled first-party Source adapters keyed by Source identity. It is fixed by the signed extension build and never loads adapter code or extraction rules from a website, provider, backup, or community package.
_Avoid_: Plugin marketplace, adapter discovery, remote registry

**Reference adapter**:
A fixture-only Source adapter with non-AO3 identities, markup, capabilities, and permission states used to prove shared behavior without registering or granting access to another production source.
_Avoid_: Demo source, generic adapter, beta integration

**Target-source dossier**:
The pre-implementation record for one named prospective source covering representative page structures, stable native identities, available capabilities, ambiguous or unsupported states, and sanitized contract fixtures. It grants no Source access and does not make the source supported.
_Avoid_: Source adapter, generic research, production integration

**Adapter-boundary gate**:
The automated import, vocabulary, contract, and build checks that keep source-specific types, selectors, URL rules, and behavior inside approved adapter locations. Both AO3 and the Reference adapter must pass it.
_Avoid_: Architecture review, naming convention, adapter lint suggestion

**Source access**:
The reader-granted authority that allows CanonShifter to operate on at least one Page family of an optional Supported source. A source with multiple Page families may expose independently managed host permissions without splitting its identity or retained data.
_Avoid_: Provider-origin permission, source deletion, account connection, host permission

**FanFiction.net Page-family access**:
The independently managed reader permission for CanonShifter to operate on either the `www.fanfiction.net` or `m.fanfiction.net` Page family under the shared `fanfiction-net` Source identity. Settings names each hostname explicitly through paired **Enable** and **Disable** actions; changing one does not grant or revoke the other.
_Avoid_: Mobile Source, FanFiction.net Source access, bundled host permission

**Page-family operation ownership**:
The Page family through which an active acquisition or provider-owning operation received its source material. Revoking that Page family's access interrupts its operation without affecting operations from another Page family of the same Source.
_Avoid_: Source ownership, active tab, permission owner

**Dormant source data**:
Strictly validated retained work from a Source identity that has no adapter in the current build. It may be listed, previewed safely, backed up, or deleted, but cannot be refreshed, transformed, rendered into a source page, or exported.
_Avoid_: Corrupt backup, disabled source, orphaned data

**Adapter capability**:
An explicit promise that a Source adapter can safely provide an optional CanonShifter workflow, such as Range acquisition, Tag context, Entire-work export, structured Author notes, or Fixed images. Missing capability never triggers a best-effort fallback.
_Avoid_: Feature detection, experimental support, adapter setting

**Capability availability**:
The work-specific state of an optional Adapter capability: **Unsupported** by the source, **Unavailable** for this work with a stable reason, or **Available**. It distinguishes a missing source feature from a temporarily or structurally ineligible work.
_Avoid_: Enabled flag, feature detection, capability error

**Supported source**:
A publication source with a registered Source adapter that meets CanonShifter's minimum identity, extraction, rendering, exact Inline selection mapping, Quick generation, Version history, current-chapter Reading export, retention, and backup contract.
_Avoid_: Supported page, compatible website, arbitrary source

**Supported page**:
A public work page from a Supported source that its Source adapter can identify with sufficient confidence to extract and render safely.
_Avoid_: Any webpage, compatible website

**FanFiction.net story eligibility**:
A valid story page from an enabled FanFiction.net Page family that the reader's browser session has successfully loaded, regardless of its Fiction rating. A login, consent, challenge, error, or cross-family response is not a Supported page until the reader legitimately reaches the requested story within that Page family; CanonShifter never bypasses or silently crosses the gate.
_Avoid_: Desktop-only eligibility, mature-story exclusion, challenge bypass, recognizable host

**Literotica Series Work**:
An explicit Literotica Series identified by its stable site Series identity and treated as one CanonShifter Work whose ordered story submissions are Chapters. A standalone submission is a one-Chapter Work, while its internal reading pages remain parts of that Chapter rather than separate Chapters.
_Avoid_: Author catalog, paginated Work, one Work per Series entry

**Literotica story submission**:
One standard English `/s/` story publication identified by Literotica's stable site story identity, independently of its title or URL slug, and represented as a Chapter when it belongs to a Series or as a one-Chapter Work when standalone. Ordinary inline story formatting and images remain eligible fixed structure, while image/comic and interactive publication routes are different content models outside the Literotica adapter.
_Avoid_: Reading page, Series, author work

**Literotica reading page**:
One source-controlled pagination slice of a Literotica story submission. It has no Chapter or Version identity; CanonShifter combines every validated reading page before transforming the submission and restores source pagination when showing Source.
_Avoid_: Chapter, story submission, transformation range

**Generation section**:
One application-planned, provider-bounded, exclusively owned slice of a Chapter transformation. Adjacent transformed and Source excerpts are continuity context only; a Generation section is never a Source page, Transformed reading page, Chapter, or Version.
_Avoid_: Reading page, provider page, partial Version

**Transformed reading page**:
One deterministic application-owned presentation slice of a complete retained Literotica Chapter Version. Its stable retained boundaries may produce fewer or more pages than the Source and never determine provider Generation sections.
_Avoid_: Literotica reading page, Generation section, Version

**Literotica submission word count**:
CanonShifter's computed word count across every validated reading page of one Literotica story submission. It is the Source-side value compared with the complete transformed Chapter even when native Source presentation currently shows only one reading page; a dedicated tooltip discloses that complete-submission scope.
_Avoid_: Current-page count, source-reported statistic, Series word count

**Literotica submission details**:
The category, ordered free-form story tags, and explicitly source-declared language belonging to one Literotica story submission. When story details are included in provider context, each target Chapter contributes only its own submission details; Series-wide tag unions and engagement statistics such as ratings, views, favorites, and list placement are excluded.
_Avoid_: Series tags, popularity context, author profile

**Literotica Series adoption**:
The one-way reassignment of a formerly standalone submission's Version lineage to its Chapter in an explicit Literotica Series, permitted only when the stable submission identity and current source fingerprint match exactly and no conflicting destination lineage exists. An unsafe adoption remains separately retained and is reported as a conflict rather than heuristically merged.
_Avoid_: Title matching, automatic history merge, Series import

**Literotica Page families**:
The English Current and Classic reader layouts that publish Literotica submissions through distinct extraction and rendering structures under one Source. One Literotica enablement requests only the bounded Current `www.literotica.com` and Classic `classic.literotica.com` origins, and CanonShifter detects the active layout rather than asking the reader to enable each layout separately. Language-specific Literotica domains are outside this capability and fail closed.
_Avoid_: Separate Literotica Sources, separate site permissions, responsive breakpoint

**Eligible Literotica reader**:
A validated standard `/s/` story page in either supported Literotica Page family. Transformation controls activate only here: Quick targets the complete current submission, while Range targets its explicit Series or the standalone one-Chapter Work; Series indexes, author profiles, search results, and category listings remain discovery surfaces and direct the reader to open a story.
_Avoid_: Literotica catalog page, Series index transformation, any Literotica URL

**Literotica Source access**:
The reader-granted optional authority for both supported Literotica Page families. After the source-access disclosure is acknowledged, one explicit **Enable Literotica** action requests exactly the Current and Classic English origin patterns from that click; **Disable Literotica** revokes both and stops the adapter without deleting retained Work data.
_Avoid_: Automatic permission, layout-specific enablement, language-domain permission

**Literotica continuity gap**:
An explicitly ordered Series position whose story submission CanonShifter cannot currently validate or acquire. It remains visible as **Unavailable** without renumbering; Quick remains available on other validated submissions, but Range selection and continuity context may not cross the gap, and preflight blocks an invalid selection before any provider request. Retained lineage for a now-missing submission is preserved but is not treated as current Source.
_Avoid_: Missing ordinal, skipped context, stale-source fallback

**Page family**:
A source-specific group of pages that shares one extraction, navigation, and rendering structure. FanFiction.net’s desktop and mobile sites are separate Page families even though they publish the same Works and Chapter identities.
_Avoid_: Supported source, responsive layout, separate work

**Cross-family source equivalence**:
The requirement that two Page families for one Source normalize the same published chapter to the same Work identity, Chapter identity, and source fingerprint before sharing its version lineage. A mismatch is treated as stale or ineligible rather than as a separate family-specific history.
_Avoid_: Similar text, mobile version, cross-site migration

**Story body**:
The chapter content eligible for transformation, excluding reliably distinguishable author notes, site navigation, comments, ratings, and other surrounding page content. When a source embeds author notes without a safe structural boundary, they remain part of the Story body rather than being removed heuristically.
_Avoid_: Page content, document

**Embedded author note**:
Author-written commentary published inside chapter content without a reliable source-provided boundary from narrative prose. It remains part of the Story body, and its presence does not imply structured Author-note capability.
_Avoid_: Structured Author note, site navigation, removable preface

**Tag context**:
The source-labeled tag groups that a supported site's adapter declares useful as optional transformation reference data. The taxonomy is source-specific; AO3 Tag context contains every displayed tag group, while unsupported sites provide none.
_Avoid_: Universal tags, story body, page metadata

**FanFiction.net Tag context**:
The optional transformation reference composed of FanFiction.net's categorical story labels: Category, rating, language, genres, Characters, Pairings, and completion state. A bracketed relationship remains one ordered Pairing value rendered with `/`, while unbracketed names remain separate Characters and never imply a relationship. It uses **Story details** as its reader-facing wording within the shared Tag-context system and excludes title, author, summary, dates, counts, and native identifiers.
_Avoid_: AO3 tags, all story metadata, free-text context

**FanFiction.net Category**:
The source-owned work classification displayed by FanFiction.net and included in Story details as one value. For a crossover, the exact combined label and source ordering remain intact rather than being heuristically split into separate fandom identities.
_Avoid_: CanonShifter fandom identity, parsed crossover pair, genre

**FanFiction.net completion state**:
The categorical Story detail **Complete** when FFN's validated metadata explicitly supplies that status, or **In progress** when the status is absent from an otherwise complete valid metadata block. Missing or malformed metadata makes Story details unavailable rather than implying a state.
_Avoid_: CanonShifter job status, inferred abandonment, missing metadata

**Tag-context capability**:
A site-adapter declaration that its source has a comparable, safely extractable tag taxonomy suitable for Tag context. Capability does not imply that every work has tags.
_Avoid_: Tag detection, arbitrary metadata support, AO3-only flag

**Tag-context inclusion**:
The explicit per-job reader choice to send available Tag context as untrusted transformation reference data. It begins off and is never enabled or retained by a preset.
_Avoid_: Tag preset default, site preference, transformation guardrail

**Tag-directed transformation**:
A transformation that strengthens, introduces, or removes manifestations of one reader-named tag within the selected chapter range. It changes only local transformed prose, not source-site metadata, and makes no claim that a work-level tag applies or no longer applies outside that range.
_Avoid_: Tag editing, retagging, whole-work guarantee

**Chapter range**:
A reader-selected, contiguous sequence of chapters from one supported work that a range job may transform. A range containing the work's first through last chapters is the entire work, not a separate generation mode.
_Avoid_: Batch, chapter list, whole-work mode

**Page snapshot**:
A structured-clone-safe account of one Supported page containing source-qualified identities, normalized story structure, fingerprints, and Capability availability. Source DOM, selectors, acquisition URLs, and rendering anchors never cross this adapter boundary.
_Avoid_: DOM snapshot, page HTML, adapter state

**Page registration**:
The browser-session association between a tab and its successfully extracted Source, Work, and current Chapter identities. It routes work updates to exact pages, is replaced on navigation, and contains no story content.
_Avoid_: Page snapshot, retained work, tab broadcast

**Work snapshot**:
An immutable, locally parsed view of a supported work's ordered chapters and eligible story bodies acquired by its Source adapter for one range job. Every selection, context input, and source fingerprint in that job derives from the same snapshot.
_Avoid_: Source download, cached work, provider payload

**Work acquisition failure**:
The inability to validate every expected chapter of a Chaptered work, which prevents creation of any Work snapshot and makes work-scoped capabilities temporarily Unavailable with the failing chapter identified. Page-local workflows remain independent of the failed acquisition.
_Avoid_: Partial Work snapshot, unsupported source, failed Range job

**Range job**:
One reader-initiated attempt to prepare context and transform a chapter range using a frozen instruction, guardrails, style-fidelity choice, provider model, work snapshot, per-chapter transformation-base map, and continuity brief. It tracks ordered chapter progress without making the range an all-or-nothing transaction.
_Avoid_: Atomic generation, whole-work request, queue

**Active provider job**:
The single Quick or Range job currently permitted to own provider calls across all Supported sources. Other works may retain dormant resumable jobs, but CanonShifter never streams or spends for two jobs concurrently.
_Avoid_: Active tab, per-source job, provider queue

**Transformation-base map**:
The immutable range-job mapping from each selected chapter identity to the Source or chapter version frozen as its transformation base when the job starts. Version numbers and parents remain chapter-local rather than forming one work-wide revision.
_Avoid_: Work version, synchronized revision, live reading selection

**Range job phase**:
A factual reader-visible stage of range processing: preparing a snapshot, planning context, transforming a chapter, reviewing, repairing, or saving. Overall progress is expressed with chapter and partition counts rather than a predicted percentage.
_Avoid_: Completion percentage, spinner state, chapter status

**Interrupted range job**:
A retained range job paused because its active provider operation ended with a browser or extension restart. Completed chapter versions remain available, partial streamed output is discarded, and continuation requires explicit reader action.
_Avoid_: Failed job, automatically resumed request, cancelled job

**Chaptered work**:
A supported story represented as an ordered collection of stable chapter identities and eligible story bodies, independent of how a particular website publishes or displays those chapters.
_Avoid_: AO3 work, multi-page scrape, chapter range

**Published chapter inventory**:
The validated contiguous sequence of Chapter identities and display titles a Source currently declares for one Chaptered work. FanFiction.net Work acquisition requires its chapter count and selector to agree on `1…N`; disagreement makes work-scoped capabilities Unavailable without affecting page-local workflows.
_Avoid_: Chapter range, partial Work snapshot, fetched chapter cache

**FanFiction.net chapter identity**:
The source-qualified Work identity plus the positive chapter ordinal in a canonical desktop `/s/{work}/{chapter}/` URL. It identifies a published chapter slot rather than immutable prose; source fingerprint drift makes retained versions Stale after edits or reordering.
_Avoid_: Chapter title, content-derived ID, locally reconciled chapter

**Chapter display title**:
The reader-facing chapter label supplied by the Source or, when absent, synthesized as **Chapter N** from published Work order. A synthesized title is presentation only and never becomes Chapter identity.
_Avoid_: Chapter identity, native chapter ID, generated story heading

**Chapter version**:
An immutable accepted transformation of one chapter, retaining its transformation base as a parent in the version lineage. Chapter versions survive cancellation or failure elsewhere in a range job and may become the transformation base for a descendant version.
_Avoid_: Chapter result, revision, partial transformed text, checkpoint file

**Transformation section**:
A bounded, ordered portion of an oversized chapter transformed as temporary range-job work. It is never independently selected for reading, retained as a Chapter version, or included in a Reading export.
_Avoid_: Partial chapter, subchapter, chapter version

**Sectioned generation**:
The oversized-chapter path that transforms ordered Transformation sections and assembles them into one chapter-shaped candidate. It is disclosed during preflight but is not a separate generation mode or additional consent step.
_Avoid_: Chunking mode, batch generation, split export

**Section checkpoint**:
A validated Transformation section retained only inside a resumable Range job so interrupted oversized-chapter work can continue without repeating completed provider calls. Because each checkpoint depends on its predecessors, replacing one invalidates every later checkpoint; all disappear when the job completes or is cancelled and are excluded from backups.
_Avoid_: Chapter version, saved draft, partial stream

**Section boundary**:
A structural point that gives adjacent Transformation sections exclusive, non-overlapping ownership of chapter content. Scene breaks and headings are preferred over ordinary paragraph boundaries; a sentence boundary inside an otherwise oversized paragraph is the final fallback.
_Avoid_: Model-selected cut, overlapping passage, mid-sentence cut, arbitrary character offset

**Boundary context**:
A bounded excerpt from content neighboring a Transformation section, supplied only to preserve continuity across a Section boundary. It belongs to another section and must not be reproduced in the current section's output.
_Avoid_: Overlap, repeated source, section content

**Chapter seam**:
The join between two adjacent transformed sections in an Assembled chapter candidate, reviewed for duplication, omission, broken formatting, grammar, and narrative continuity.
_Avoid_: Chapter boundary, simple concatenation point, new scene

**Seam review**:
The mandatory bounded review of every Chapter seam before an Assembled chapter candidate may become a Chapter version. It checks stitching integrity independently of the reader's optional adherence-review choice.
_Avoid_: Adherence review, proofreading pass, chapter rewrite

**Seam repair**:
A bounded replacement spanning a failing Chapter seam and preserving the surrounding accepted section prose. It may reconcile both sides of the join but is not a new Transformation section or Chapter version.
_Avoid_: Section rewrite, chapter rewrite, recursive repair

**Assembled chapter candidate**:
The complete chapter-shaped candidate formed from every ordered Transformation section of one oversized chapter. It must pass chapter-level validation before it can become a Chapter version.
_Avoid_: Stitched version, section result, partial transformation

**Chapter transformation plan**:
A compact, instruction-specific account of where and how a requested change should develop across an oversized chapter. It assigns relevant intent and shared constraints to Transformation sections without containing replacement prose.
_Avoid_: Continuity brief, generated outline, section draft

**Transformed work**:
The locally retained collection of chapter versions, their lineages, and reading selections for one supported work together with its work-level transformation enablement.
_Avoid_: Whole-work output, merged transformation, range job

**Current reading**:
The causal chapter history formed by each chapter's fresh reading selection, using source text for Source-selected or stale chapters. During a range job it advances with each newly accepted earlier chapter version while every selected target keeps its frozen transformation base.
_Avoid_: Transformed source, alternate canon, work snapshot

**Reading export**:
A PDF, EPUB, Markdown, or plain-text rendering of the composed current reading, using each included chapter's Source or selected fresh version without embedding version lineage, instructions, receipts, or provider metadata.
_Avoid_: Backup, version archive, provider transcript

**Reading export scope**:
The reader's choice to export either the Current chapter or the Entire work. It is based on stable chapter identity and published work order rather than which chapters happen to be visible in the source page layout.
_Avoid_: Current page, visible chapters, page export

**Export notes**:
Author notes optionally retained in their published scope: work-level notes appear in the export preamble, while chapter beginning and end notes remain labeled alongside their chapter. Their default-on export choice is independent of temporary page presentation.
_Avoid_: Combined notes, flattened notes, story text

**Export snapshot**:
A fresh live account of a supported work's metadata and active published chapters supplied by its site adapter, reconciled with local reading selections to compose a Reading export. Export is unavailable when this snapshot cannot be acquired; CanonShifter does not retain published Source bodies merely for offline export.
_Avoid_: Backup snapshot, cached work, offline source archive

**Export source adapter**:
The source-specific boundary that acquires a supported work and maps its identity, metadata, notes, ordered chapters, safe story structure, and images into an Export snapshot. Export composition and format renderers operate only on that site-neutral snapshot.
_Avoid_: Generic scraper, format adapter, AO3 exporter

**Export metadata**:
The required work title plus any source-provided authors, canonical source URL, grouped source tags, summary, and work-level notes rendered as the Reading export preamble. Missing optional sections are omitted, tag groups retain their source-specific meaning, and formats may additionally encode fields in their native document metadata; export is unavailable when required identity metadata cannot be parsed.
_Avoid_: Export header, flattened tags, version metadata

**Export tag group**:
An ordered source-labeled collection of tag values in Export metadata. Preambles preserve group labels and order without hard-coding one site's taxonomy, while native format metadata may additionally represent individual values as subjects.
_Avoid_: AO3 tag field, flattened tag list, freeform metadata

**Export preamble**:
The compact, non-decorative front matter rendered from Export metadata before story chapters. EPUB represents it as **About this work**; other formats place it directly before the first chapter without generating a cover image.
_Avoid_: Cover, title page, version summary

**Export image**:
A story-body image retained at its original position using the live snapshot's source and alt text. User-initiated export retrieves available image data without credentials, referrer, or broader persistent host access; portable formats embed successful results, while an unavailable image degrades to a labeled alt-text marker without failing the export.
_Avoid_: Version attachment, decorative page image, required download

**Export workspace**:
The dedicated extension surface for choosing a Reading export scope and format from any eligible work, independent of whether Version history is available. Quick controls, the Range workspace, and Version history may open the same workspace.
_Avoid_: Version export, export dialog, backup page

**Export composition**:
The export-time binding of each included active chapter to fresh Source or its latest selected fresh version, independent of temporary page presentation and work enablement. It contains only accepted selections, is unavailable while that work is actively mutating, and may represent already accepted reading during paused or unresolved work; the workspace identifies each binding as Source or `Vn`, and a source or selection change after review requires a new export action.
_Avoid_: Workspace snapshot, frozen range base, silent refresh

**Export story formatting**:
The portable story structure shared by Source and selected-version chapters: paragraphs, line breaks, headings, emphasis, strong text, blockquotes, horizontal rules, and Export images without source-page styling or clickable external links.
_Avoid_: Source page markup, source CSS, raw transformed HTML

**Export document tree**:
The site-neutral typed representation of Export story formatting consumed by every format renderer. Export source adapters parse Source into the tree, while selected transformed HTML is sanitized and parsed into the same tree during composition.
_Avoid_: Raw HTML, Markdown intermediate, browser DOM snapshot

**Export language**:
The source-declared BCP 47 language associated with an Export artifact, or `und` when the source value cannot be mapped reliably. It controls document metadata only; export never translates, transliterates, or corrects content.
_Avoid_: Detected language, default English, translation target

**Export chapter boundary**:
The semantic separation between ordered chapters, rendered as a new page in PDF, a spine document in EPUB, or a prominent heading and separator in Markdown and plain text. A Current chapter export keeps its chapter heading without creating an empty title page.
_Avoid_: File split, range checkpoint, page boundary

**Export filename**:
A deterministic filesystem-safe name derived from work title and, for Current chapter scope, chapter ordinal and title, with the supported work identity as fallback. It excludes authors, version numbers, provider details, and timestamps.
_Avoid_: Backup filename, version label, generated title

**Export artifact**:
The ephemeral PDF print document, EPUB package, Markdown file, or plain-text file produced for browser handoff. CanonShifter retains no generated artifact, embedded image bytes, or export history in local data or backups.
_Avoid_: Saved export, backup payload, retained document

**Export preflight**:
The Export workspace review of parsed preamble metadata, scope, note inclusion, ordered chapters, each Source or `Vn` binding, image counts, and actionable warnings before artifact creation. It is not a format-specific rendered preview.
_Avoid_: Document preview, version preview, cost estimate

**Export attempt**:
An atomic rebuild from a fresh Export snapshot and composition that either hands off one complete artifact or produces no download. Unavailable Export images are the sole non-fatal degradation and become labeled markers with an explicit warning.
_Avoid_: Partial export, cached retry, best-effort document

**Export format contract**:
The requirement that PDF, EPUB 3, CommonMark-compatible Markdown, and UTF-8 plain text express the same preamble, note choice, chapter order, reading selections, story structure, and image fallbacks using each format's native representation.
_Avoid_: Format-specific composition, backup serialization, rendered parity

**Export responsibility notice**:
Non-blocking Export workspace guidance reminding readers to export only content they may use and to respect author rights and the source platform's terms. It is neither a repeated consent gate nor content in an Export artifact.
_Avoid_: Legal guarantee, export watermark, copyright checkbox

**Context chapter**:
An unselected chapter preceding a chapter range that is supplied to the AI provider only to improve continuity and adherence. Its text is not rewritten or included in the transformed result; later unselected chapters are not context chapters.
_Avoid_: Hidden target, memory chapter, reference document

**Continuity brief**:
A compact, AI-produced account of the identities, relationships, viewpoint, tense, timeline, terminology, and unresolved facts needed to transform a chapter range coherently. It guides chapter transformations but is not transformed story text.
_Avoid_: Story summary, long-term memory, generated outline

**Continuity ledger**:
A strictly bounded, replace-in-place account of reader-version facts established by accepted chapter versions and needed by later chapters in the same range job. It supplements but does not modify the source-derived continuity brief.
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
A chapter-owned image already present inside a story body that remains unchanged and ordered among transformed text without sending its binary data or URL to the AI provider. Its reconstructive placeholder is local to that chapter and, during Sectioned generation, is owned by exactly one Transformation section while retaining its chapter-global identity.
_Avoid_: Generated image, attachment, transformed content

**FanFiction.net cover image**:
A work-level publication image displayed outside FanFiction.net's Story body. It is not a Fixed story image, transformation input, or Reading-export element, so the FanFiction.net adapter declares Fixed images Unsupported.
_Avoid_: Fixed story image, chapter illustration, export image

**FanFiction.net story formatting**:
The source chapter structure normalized into CanonShifter's existing Safe transformed markup, preserving representable paragraphs, breaks, emphasis, headings, blockquotes, and thematic breaks. Unsupported centering, underlining, fonts, colors, links, and styles lose presentation but never their text.
_Avoid_: Raw FanFiction.net HTML, source styles, expanded safe markup

**Author notes**:
Site-structured notes attached to a work or chapter but outside its story body. These include AO3's beginning and ending note sections and a Literotica submission's positively identified Author's Note; they remain unchanged and outside provider story input.

**Literotica Author's Note**:
A source-labeled beginning note belonging to one Literotica story submission. When the active Page family provides a proven structural boundary, CanonShifter preserves it unchanged outside provider input and retains it beside that Chapter in transformed presentation and exports; without that boundary, the text remains in the Story body rather than being removed heuristically.
_Avoid_: Story introduction, inferred author aside, Series note
_Avoid_: Story text, content warning

**Author intrusion**:
Clearly extradiegetic author commentary embedded inside a story body, such as an update, apology, review request, or author-to-reader aside. Intentional narrator or character fourth-wall breaks are not author intrusions by default.
_Avoid_: Author notes, narrative voice

**Source identity**:
The stable CanonShifter key for one supported publication source, independent of its current hostname or page URL. An adapter owns exactly one Source identity, such as AO3's `ao3` identity.
_Avoid_: Site URL, hostname, adapter name

**FanFiction.net Source identity**:
The stable `fanfiction-net` Source identity shared by every supported FanFiction.net Page family and retained independently of current hostnames.
_Avoid_: `ffn`, `fanfiction.net`, desktop-source identity

**Native work ID**:
The bounded, nonempty canonical string that a Source adapter obtains from its publication source to distinguish one work within that source. Shared code compares it exactly but never parses, normalizes, or embeds it raw in an archive path.
_Avoid_: Work identity, work URL, numeric work ID

**Native chapter ID**:
The bounded, nonempty canonical string that a Source adapter obtains or deterministically synthesizes to distinguish one chapter within a work. Shared code treats its format as opaque.
_Avoid_: Chapter identity, chapter number, chapter URL

**Work identity**:
The structured pair of a Source identity and Native work ID, used to associate chapter versions, reading selections, and work-level transformation enablement without collisions between sources.
_Avoid_: Page identity, URL, namespaced string

**Chapter identity**:
The structured combination of a Work identity and Native chapter ID used to associate a version lineage with its source chapter. An adapter may supply a stable synthetic Native chapter ID for a single-chapter work.
_Avoid_: Chapter number, chapter URL, DOM position

**Chapter descriptor**:
The backed-up last-seen published ordinal and title associated with a chapter identity so its version lineage remains recognizable after the chapter disappears. A legacy lineage without one falls back to its stable chapter ID until observed live; the descriptor contains no story text and does not affect source fingerprints or provider context.
_Avoid_: Chapter identity, cached chapter, source metadata snapshot

**Work descriptor**:
The backed-up Source identity, native work ID, and last-seen published title that keep retained work data recognizable without Source access. It excludes authors, tags, URLs, summaries, notes, and story text, and never enters provider context.
_Avoid_: Work identity, cached work, Export metadata

**Source fingerprint**:
A stable digest of one chapter's normalized source segments eligible for transformation, used to recognize whether that chapter's source has changed since its version lineage began without retaining historical published source bodies.
_Avoid_: Page version, work ID

**Stale lineage**:
A version lineage whose source fingerprint no longer matches its current source chapter. It remains available for explicit preview or deletion but cannot be a reading selection or transformation base; staleness in one chapter does not invalidate fresh lineages in the same transformed work.
_Avoid_: Broken transformation, stale work, automatically rebased version

**Removed chapter lineage**:
A retained version lineage whose stable chapter identity no longer appears in the currently published work. Its chapter descriptor keeps it recognizable for preview, deletion, and backup, while it remains excluded from presentation, reading selections, ranges, continuity context, and reading exports until the same chapter identity and source fingerprint reappear.
_Avoid_: Deleted version, stale active chapter, orphaned result

**AI provider**:
The reader-selected external service that receives a transformation request and returns transformed text using the reader's own credential.
_Avoid_: CanonShifter server, AI backend

**Provider configuration**:
The base URL, credential, model identifier, Context profile, provider limits, and pricing metadata that tell CanonShifter which OpenAI-compatible AI provider to call safely. Its non-secret fields are retained in backups.
_Avoid_: Provider integration, account

**Context profile**:
One of three reader-selectable conservative context caps used for planning and generation: 1M, 262k, or 131k tokens. The 1M profile is the default; Context profiles are not transformation Presets.
_Avoid_: Preset, model, custom context limit

**Effective context capacity**:
The smaller of the selected Context profile and the provider's known context limit. CanonShifter budgets every request against this capacity and never uses a profile to claim more capacity than the provider declares.
_Avoid_: Advertised context, profile size, maximum output

**Provider credential**:
The reader-supplied secret used to authenticate directly with an AI provider, retained in local extension storage for convenience but excluded from backups, diagnostics, content-script messages, and other retained records.
_Avoid_: CanonShifter key, encrypted key

**Active provider origin**:
The single Firefox permission scope for the configured provider's scheme and host. Firefox match patterns cannot restrict ports, so credential-bearing requests remain pinned to the configured base URL and reject redirects; replacing or clearing the active provider revokes the previous scope.
_Avoid_: Allowed websites, provider allowlist

**Backup**:
A bounded, versioned, strictly validated, credential-free package of CanonShifter's retained chapter versions, lineages, reading selections, non-secret configuration, and preferences that can replace local extension data during restore. Imported backups are untrusted; supported older schemas receive documented defaults, while unknown versions and unsafe transformed markup are rejected.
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

**Evidence carry-forward**:
The reuse of recorded paid qualitative evidence across a later commit only when the prompts, provider requests, and generation behavior exercised by that evidence are unchanged. The later commit still requires its own deterministic verification, supported-Firefox results, and live regression smoke.
_Avoid_: Skipped retest, permanent attestation, unchanged version number

**Release build**:
A clean, reproducible build from one identified commit and pinned Node, npm, and lockfile inputs, producing extension and source archives accompanied by artifact hashes, verification results, and vulnerability-acceptance evidence.
_Avoid_: Production build, ZIP command
