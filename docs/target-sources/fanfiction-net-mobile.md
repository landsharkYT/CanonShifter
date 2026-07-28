# FanFiction.net mobile Page-family dossier

This dossier defines first-pass support for FanFiction.net's mobile story pages. It extends the existing `fanfiction-net` Source rather than introducing another Source identity.

## Scope

- Source identity: `fanfiction-net`
- Page family: mobile story pages on `m.fanfiction.net`
- Canonical story route: `/s/{work}/{chapter}/{optional-slug}`
- Eligible content: successfully loaded public story pages, regardless of Fiction rating
- Excluded routes: profiles, searches, communities, forums, reviews, account pages, and every non-story route
- Login, consent, challenge, error, and cross-family responses are ineligible until the reader legitimately reaches the requested mobile story page.

## Identity and cross-family equivalence

- Mobile and desktop use the same bounded native Work ID.
- Mobile and desktop use the same positive chapter ordinal as the Native chapter ID.
- Slugs, hostnames, and chapter titles are not identities.
- Equivalent desktop and mobile chapters must normalize to the same Work identity, Chapter identity, canonical Story body, and source fingerprint.
- A mobile page that cannot reproduce the established canonical Story body is ineligible. CanonShifter does not create mobile-only histories or alternate stale lineages.
- A transformed version accepted through either Page family is available through the other only when its source fingerprint remains current.

## Capabilities

| Capability | Target state | Boundary |
| --- | --- | --- |
| Page extraction and rendering | Available | Current validated mobile story page |
| Quick generation | Available | Loaded mobile chapter |
| Version history | Available | Shared FanFiction.net Work and Chapter identities |
| Current-chapter Reading export | Available | Loaded mobile chapter |
| Work acquisition | Available | Complete validated mobile Work snapshot |
| Range | Available | Complete mobile Work snapshot required |
| Entire-work Reading export | Available | Complete mobile Work snapshot required |
| Story details | Available or Unavailable | The complete existing categorical contract must validate |
| Structured Author notes | Unsupported | Embedded notes have no reliable boundary |
| Fixed images | Unsupported | Cover images are outside the Story body |

The mobile adapter never silently supplies a partial Story-details subset. When the mobile page cannot produce the existing Category, rating, language, genres, Characters, Pairings, and completion-state contract safely, **Include story details in context** is disabled with an Unavailable explanation.

## Story body and formatting

- Preserve all eligible text in the recognized mobile chapter-content container.
- Embedded author commentary remains Story body.
- Normalize paragraphs, meaningful line breaks, emphasis, bolding, and scene separators to the same Safe transformed markup and model text as the desktop adapter.
- Presentation differences that carry no supported story meaning may be discarded.
- If mobile markup lacks enough information to reproduce the established desktop canonical Story body, the page is ineligible rather than fingerprinted differently.

## Work acquisition

- A validated single-chapter mobile page is a complete one-chapter Work snapshot.
- Multi-chapter acquisition uses only `m.fanfiction.net` through the reader's authorized browser session.
- Inventory, identity, ordering, throttling, retry, cancellation, and no-partial-snapshot rules match the desktop FanFiction.net acquisition contract.
- Every response must remain on `m.fanfiction.net` and match the frozen Work, expected chapter ordinal, and inventory.
- A redirect or response from `www.fanfiction.net` aborts acquisition as Unavailable even when desktop access is separately granted.
- The adapter never falls back to desktop pages, hidden tabs, challenge bypasses, or partial results.

## Permission and settings lifecycle

- Mobile access begins disabled for new and existing installations.
- Visiting a mobile page never opens a permission prompt.
- The popup offers **Enable m.fanfiction.net** only while the reader is on a matching mobile page without permission.
- The browser permission request occurs directly from that explicit reader action and requests exactly `https://m.fanfiction.net/*`.
- Settings contains one FanFiction.net section with independent hostname rows:
  - **Enable/Disable www.fanfiction.net**
  - **Enable/Disable m.fanfiction.net**
- The section reports **2 of 2 sites enabled**, **1 of 2 sites enabled**, or **No sites enabled** and has no aggregate enable/disable action.
- Enabling one hostname registers its Page adapter and refreshes matching tabs for that hostname only.
- Disabling one hostname restores Source presentation, stops its Page adapter and active family-owned operations, and removes its permission without affecting the sibling Page family.
- Confirmation is required only when the hostname being disabled owns an active acquisition or provider-owning operation.
- Accepted versions, resumable state, shared per-work transformation enablement, and retained data survive either hostname's revocation.

## Synthetic contract fixtures

Fixtures must use invented identities, metadata, and prose while preserving only the structural relationships under test.

1. Valid mobile single-chapter page with no unnecessary acquisition.
2. Valid mobile multi-chapter page with complete ordered acquisition.
3. Mobile and desktop equivalents producing identical identities, Story bodies, formatting, and fingerprints.
4. Paragraphs, meaningful line breaks, emphasis, bolding, and scene separators.
5. Complete Story details and missing or malformed Story details.
6. Embedded author commentary that remains Story body.
7. Public Fiction M page with ordinary eligibility.
8. Challenge, login, consent, error, parse-failure, and wrong-Work/chapter responses.
9. Redirect or response from `www.fanfiction.net` during mobile acquisition.
10. Independent desktop/mobile permission, tab refresh, revocation, and operation-ownership states.

No fixture or release evidence may retain a public story's prose, title, author, summary, native ID, date, or engagement count.

## Release gate

- Run the shared adapter contract against the mobile Page adapter.
- Prove desktop/mobile identity, canonical Story-body, and fingerprint equivalence.
- Exercise independent permission and full workflow behavior in current Firefox and the supported Firefox ESR.
- Record one bounded live mobile extraction and identity smoke without retaining prose.
- Reuse existing paid provider evidence while provider requests and generation behavior remain unchanged; deterministic fixture E2E verifies transformation and rendering through the existing provider seam.

## Public structure to review

- FanFiction.Net Mobile usage guide: `https://m.fanfiction.net/h/`
- Representative live mobile story pages must be inspected only through the reader-authorized browser session because direct non-browser requests may receive a Cloudflare challenge.
