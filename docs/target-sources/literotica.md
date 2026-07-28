# Literotica target-source dossier

This dossier defines the implemented first-party contract for Literotica story submissions and explicit Series. It records only public structure and synthetic test requirements; it retains no public story prose.

## Resolved scope and identity

- Source identity: `literotica`
- Current story route: `https://www.literotica.com/s/{story-slug}`
- Classic story origin: `https://classic.literotica.com`
- Eligible publication type: standard `/s/` story submissions only
- Required Page families: Current reader and Classic reader
- One Literotica enablement requests the two bounded origins required by the Page families: `https://www.literotica.com/*` and `https://classic.literotica.com/*`.
- The active Page family is detected automatically; readers do not enable Current and Classic separately.
- Literotica begins disabled, and its source controls remain hidden until the existing source-access disclosure is acknowledged.
- Only an explicit **Enable Literotica** click may request both origins; **Disable Literotica** revokes both and stops adapter behavior without deleting retained data.
- Language-specific Literotica domains are unsupported in this release, receive no host permission, and fail closed rather than borrowing English selectors.
- Image/comic and interactive publication routes are unsupported; ordinary inline formatting and fixed images inside an eligible `/s/` story remain part of its validated structure.
- Transformation UI activates only on a validated `/s/` story reader.
- Quick targets the complete current submission; Range targets its explicit Series or standalone one-Chapter Work.
- Series indexes, author profiles, search results, and category listings remain discovery-only; the popup directs the reader to open a Literotica story.
- An explicit Literotica Series is one CanonShifter Work.
- Each ordered story submission in that Series is one Chapter.
- A standalone submission is a one-Chapter Work.
- Only Literotica-declared Series membership and ordering may combine submissions.
- Series and story identities require stable, verifiable source-owned identifiers; titles, slugs, displayed part numbers, authorship, descriptions, and prose links are not identities.
- A formerly standalone lineage may be adopted into a Series chapter only when stable story identity and current source fingerprint match exactly and no conflicting destination lineage exists.
- An ordered Series part that cannot be acquired remains visible and unrenumbered as **Unavailable**.
- Quick remains usable on other validated submissions, but Range selection and continuity context cannot cross an unavailable part; preflight blocks before provider use.
- Retained lineage for a now-missing part remains history and never substitutes for current Source.
- Optional story-details context is submission-scoped: category, ordered free-form tags, and explicitly source-declared language only.
- Series-wide tag unions and engagement signals such as ratings, views, favorites, and list placement are excluded from provider context.
- A positively identified, source-labeled Author's Note is an unchanged chapter beginning note outside provider story input and remains beside transformed presentation and exports.
- If a Page family cannot prove the Author's Note boundary, the text remains in the Story body; CanonShifter does not strip inferred asides.

## Verified public structure

The current public reader exposes:

- a category breadcrumb and free-form story tags;
- source-reported word count and engagement statistics;
- an author identity and a visibly labeled Author's Note area;
- explicit `Part X of the N part series` membership linked to a Series;
- numbered reading-page navigation within one story submission;
- a current **Public Beta** reader with an offered **Switch back to Classic** action.

The Classic reader is served from the `classic.literotica.com` origin, so supporting both layouts requires two host match patterns even though they remain one reader-facing Source enablement.

The public Series index describes Series as episodic stories, lists ordered numbered parts, and may expose a completion label. One inspected Series part contained multiple author-written narrative chapter headings within one submission; those prose headings are not source-owned Chapter identities.

## Submission pagination

- A Literotica reading page is not a CanonShifter Chapter.
- Quick generation acquires every validated reading page and transforms the complete submission as one Chapter.
- Transformed presentation shows the complete transformed submission in the story area.
- Source presentation restores Literotica's native pagination.
- Source word count is computed across every validated reading page and compared with the complete transformed Chapter; it is not the current-page count or Literotica's displayed statistic.
- Reader controls provide dedicated tooltips explaining complete-submission acquisition, generation scope, and charge implications.

## Live verification still required

- Confirm the maintained structural anchors against authorized live Current and Classic sessions before release.
- Record Current and Classic fixtures for login, age/consent, unavailable, deleted, moderation, and challenge states without retaining story prose.
- Exercise reading-page and Series inventory changes, retry/cancellation, fixed images, and Author's Note boundaries in the supported Firefox release.
- Confirm that non-English, image/comic, interactive, and unsupported routes continue to fail closed.

## Public structures reviewed

- Current standalone story reader: `https://www.literotica.com/s/a-my-name-is-alice`
- Current paginated Series part: `https://www.literotica.com/s/the-side-project-ch-01-04`
- Public Series index: `https://www.literotica.com/series`
- Current author Works view: `https://www.literotica.com/authors/Emmah/works/stories`
