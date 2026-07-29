# Treat a Literotica series as one work

## Context

Literotica publishes a series as separate submissions. A submission may also be split across several reading pages. Those two boundaries serve different purposes and should not both become CanonShifter chapters.

## Decision

- A verified Literotica series is one CanonShifter Work.
- Each submission in that series is one Chapter.
- A standalone submission is a one-Chapter Work.
- Reading pages are presentation boundaries inside a Chapter.
- Quick generation reads and transforms the complete submission.
- Source view keeps Literotica's native pagination. Transformed view paginates the completed result locally.
- Word counts compare the complete source submission with the complete transformed Chapter.

Series and submission identities come from stable Literotica identifiers. Titles, URL slugs, displayed part numbers, shared authorship, and prose links do not establish series membership.

## Missing submissions

An expected submission that cannot be read remains visible as **Unavailable**. Readers may still use Quick generation on other submissions, but a Range selection cannot cross the gap. Saved history for the missing submission remains available and does not replace current Source text.

## Story structure

Ordinary inline formatting and story images remain part of the submission. Image/comic and interactive routes are unsupported because they need different extraction and transformation rules.

A clearly labeled author's note stays outside provider story input and remains visible in transformed reading and exports. If CanonShifter cannot identify the note boundary safely, it leaves the text in the Story body.

Story details are submission-specific. A request may include that submission's category, ordered tags, and declared language. It does not include series-wide tag unions or engagement statistics.

## Existing saved history

When a standalone submission later joins a series, CanonShifter moves its saved history to the matching series Chapter only when the stable submission identity and current source fingerprint match and the destination has no conflicting history. Otherwise, it keeps the standalone history separate and reports the conflict.

## Consequences

- A complete submission is the unit sent for Quick generation.
- A transformed Chapter may have more or fewer reading pages than Source.
- Range continuity follows series order and stops at unavailable submissions.
- Native reading pages never become Chapter identities.
