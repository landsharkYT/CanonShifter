# CanonShifter

CanonShifter presents reader-requested variations of online stories while preserving a clear boundary between the published source and the reader's local experience.

## Language

**Source text**:
The story text published on a supported page before CanonShifter changes its presentation.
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

**Transformation**:
A locally retained relationship between source text, a transformation instruction, and the resulting transformed text.
_Avoid_: Edit, revision

**Page presentation**:
The reader-visible choice between source text and transformed text for one supported page in one browser tab.
_Avoid_: Transformation enabled, saved view, Show source setting

**Transformation enabled**:
The retained per-work choice that determines whether a saved transformation is automatically presented on visits while keeping the transformation available for later use.
_Avoid_: Page presentation, Paused, deleted

**Transformation receipt**:
The retained provider-reported token usage and request-time pricing snapshot associated with a completed transformation, used to show a calculated token cost or an explicitly provider-reported charge without maintaining spending history.
_Avoid_: Invoice, budget, current price estimate

**Generation session**:
The active attempt to produce one transformation for a supported page, bound to its page identity and initiating browser tab and including its instruction, progress, and partial transformed text until it completes, fails, or is cancelled.
_Avoid_: Request, popup state

**Partial transformed text**:
Incomplete AI-produced text shown live in the story body during a generation session. It is temporary and never a saved transformation.
_Avoid_: Draft transformation, saved text, final output

**Generation phase**:
The reader-visible stage of a generation session: sending, waiting for first text, writing, finalizing, or saving.
_Avoid_: Busy, percentage complete, loading

**Instruction draft**:
The transformation instruction temporarily retained for one tab and page identity while the reader edits it or a generation session is active. It may survive popup closure and an extension background restart within the current browser session, but is not a saved preference or backup datum.
_Avoid_: Saved prompt, preset, generation request

**Generation baseline**:
The exact reader-visible presentation that existed when a generation session began: either source text or the last completed transformation. Cancellation or failure restores this presentation and discards partial transformed text.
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
A publicly accessible, single-chapter AO3 work page whose story body CanonShifter can identify with sufficient confidence to transform safely.
_Avoid_: Any webpage, compatible website

**Story body**:
The narrative text eligible for transformation, excluding author notes, site navigation, comments, ratings, and other surrounding page content.
_Avoid_: Page content, document

**Fixed story image**:
An image already present inside a story body that remains unchanged and ordered among transformed text without sending its binary data to the AI provider.
_Avoid_: Generated image, attachment, transformed content

**Author notes**:
Site-structured notes attached to a work but outside its story body. In the first release, these are AO3's beginning and ending note sections.
_Avoid_: Story text, content warning

**Author intrusion**:
Clearly extradiegetic author commentary embedded inside a story body, such as an update, apology, review request, or author-to-reader aside. Intentional narrator or character fourth-wall breaks are not author intrusions by default.
_Avoid_: Author notes, narrative voice

**Page identity**:
The AO3 work ID used to associate a supported page with a saved transformation across reloads, revisits, query parameters, and alternate URL forms.
_Avoid_: URL

**Source fingerprint**:
A stable digest of the normalized source segments eligible for a transformation, used to recognize whether that source has changed.
_Avoid_: Page version, work ID

**Stale transformation**:
A saved transformation whose source fingerprint no longer matches the current source text and therefore cannot be presented until replaced or deleted.
_Avoid_: Broken transformation, old version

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
A bounded, versioned, strictly validated, credential-free snapshot of CanonShifter's retained transformations, non-secret configuration, and preferences that can replace local extension data during restore. Imported backups are untrusted; supported older schemas receive documented defaults, while unknown versions and unsafe transformed markup are rejected.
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

**Release build**:
A clean, reproducible build from one identified commit and pinned Node, npm, and lockfile inputs, producing extension and source archives accompanied by artifact hashes, verification results, and vulnerability-acceptance evidence.
_Avoid_: Production build, ZIP command
