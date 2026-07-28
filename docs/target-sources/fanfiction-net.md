# FanFiction.net desktop target-source dossier

This dossier defines the first production target for CanonShifter's multi-source adapter architecture. It records permitted structures and expected capability boundaries without retaining public story content.

## Scope

- Source identity: `fanfiction-net`
- First-pass Page family: desktop story pages on `www.fanfiction.net`
- Canonical story route: `/s/{work}/{chapter}/{slug}`
- Separate Page family: `m.fanfiction.net`, governed by the [mobile Page-family dossier](./fanfiction-net-mobile.md)
- A valid loaded desktop story page is eligible regardless of Fiction rating.
- Login, consent, challenge, and error pages are ineligible until the reader legitimately reaches a story page.

## Identity

- Native Work identity is the bounded Work ID in the canonical story route.
- Chapter identity is the Work identity plus the positive chapter ordinal in that route.
- Slugs and chapter titles are not identities.
- Editing or reordering prose at an ordinal is detected by source fingerprint drift; CanonShifter does not heuristically reconcile moved chapters.
- A missing title is displayed as **Chapter N** without changing identity.

## Capabilities

| Capability | First-pass state | Boundary |
| --- | --- | --- |
| Page extraction and rendering | Available | Current desktop story page only |
| Quick generation | Available | Loaded chapter |
| Version history | Available | Source-qualified Work and ordinal identities |
| Current-chapter Reading export | Available | Loaded chapter |
| Work acquisition | Available | Sequential validated same-origin requests |
| Range | Available | Complete Work snapshot required |
| Entire-work Reading export | Available | Complete Work snapshot required |
| Story details | Available | Category, rating, language, genres, characters/pairings, completion state |
| Structured Author notes | Unsupported | Embedded notes have no reliable boundary |
| Fixed images | Unsupported | Cover images are outside the Story body |

## Story details

The FFN-facing control is **Include story details in context**. The adapter maps FFN's categorical labels into the shared Tag-context capability:

- Category, preserving a crossover's exact combined label as one value
- Rating
- Language
- Genres
- Characters, retaining only unbracketed names
- Pairings, retaining each bracketed relationship as one ordered `Character A / Character B` value
- Completion state: explicit **Complete**, otherwise **In progress** only after the full metadata block validates

Title, author, summary, dates, chapter/word/engagement counts, and native identifiers are excluded.

## Chapter content

- Preserve all text in the recognized chapter-content container.
- Embedded author commentary remains Story body because heuristic removal could delete narrative prose.
- Normalize representable structure into existing Safe transformed markup.
- Unsupported centering, underlining, fonts, colors, links, and styles lose presentation but not text.
- Cover images are neither Story body nor Fixed story images.

## Work acquisition

- A loaded single-chapter page is already a complete one-chapter Work snapshot.
- Before multi-chapter acquisition, metadata count and selector must agree on one unique contiguous inventory `1…N`.
- Duplicates, gaps, invalid ordinals, count disagreement, or a selector-free page whose metadata claims multiple chapters make work-scoped capabilities unavailable.
- Every fetched page must retain the frozen initial identity and inventory; additions, deletions, or reordering abort acquisition, while title-only drift is accepted when identity and order remain stable.
- A multi-chapter Work is fetched sequentially with concurrency one through the reader's existing same-origin browser session.
- Wait at least one second after each successful response completes before requesting the next chapter; do not add jitter or challenge-evasion behavior.
- Every response must match the expected Work and chapter before parsing.
- Network errors, HTTP 429, and HTTP 5xx receive at most two automatic retries.
- `Retry-After` or conservative backoff is capped at 60 seconds per retry.
- Challenges, login pages, parse failures, and identity mismatches are never retried automatically.
- Failure creates no partial Work snapshot, identifies the failed chapter, and leaves page-local workflows available.
- Reader retry begins a fresh acquisition.
- Progress and cancellation are visible.
- There is no arbitrary chapter/request ceiling; existing resource limits remain authoritative.
- Hidden tabs and challenge bypasses are forbidden.

## Permission lifecycle

- The adapter begins disabled and visiting FFN never triggers a permission prompt.
- The desktop Page-family permission is exactly `https://www.fanfiction.net/*`; HTTP, wildcard and mobile/new subdomains, FictionPress, and asset hosts are excluded.
- **Enable www.fanfiction.net** explains desktop host access and invokes the browser prompt only after explicit reader action.
- Granting permission registers the adapter and refreshes extraction in the current tab without a manual reload.
- Settings exposes paired **Enable/Disable www.fanfiction.net** actions alongside the independently managed mobile row.
- Desktop revocation disables only the desktop Page adapter and removes its permission without deleting shared retained data or affecting mobile access.
- Confirmation is required only when the desktop Page family owns the active operation.

## Synthetic contract fixtures

Fixtures must retain only the minimum relevant DOM and URL structure and use invented IDs, labels, metadata, and prose.

1. Valid single-chapter page with no selector and no extra acquisition.
2. Valid multi-chapter page with numbered selector, custom and missing titles, formatting, and ordered acquisition.
3. Crossover page with one combined Category, genres, characters, and a bracketed pairing.
4. Embedded author commentary that remains inside Story body.
5. Public Fiction M page with the same eligibility as other ratings.
6. Transient network, HTTP 429, and HTTP 5xx acquisition responses.
7. Challenge, login, consent, error, parse-failure, and wrong-Work/chapter responses.
8. Chapter disappearance or ordinal drift during acquisition.

No fixture may retain a public story's prose, title, author, summary, native ID, date, or engagement count.

## Public structures reviewed

- Desktop multi-chapter story route and selector: `https://www.fanfiction.net/s/10746230/1/As-a-Ninja`
- Desktop crossover metadata and bracketed pairing: `https://www.fanfiction.net/s/1618954/1/It-s-Tuesday`
- Public Fiction M structure: `https://www.fanfiction.net/s/7620735/1/It-Could-be-Perfect`
- FFN content ratings and chapter rules: `https://www.fanfiction.net/guidelines/`
