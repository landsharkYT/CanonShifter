---
status: superseded by ADR-0044
---

# Checkpoint multi-chapter results per chapter

A range job will retain each completed chapter result immediately instead of committing or rolling back the selected range as one transaction. A failure stops further chapters, retry targets only the failed chapter, resume starts from the first unfinished chapter, and cancellation discards only the active chapter's partial output. When a selected chapter already has a result, that accepted result remains its baseline and is replaced only after the new result passes review and storage; failure, cancellation, interruption, or skipping preserves it. This makes long and whole-work transformations recoverable and viewable incrementally at the cost of allowing a work to contain a deliberate mix of completed and unfinished chapter results.
