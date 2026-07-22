---
status: superseded by ADR-0052
---

# Block oversized chapters instead of stitching section results

Before a range job starts, CanonShifter will verify that every selected chapter can produce one complete result within the configured model's known output capacity and the job's length guardrails. V1 blocks the job and identifies any oversized chapters rather than truncating, summarizing, or splitting and stitching paragraph-level responses. Section stitching is deferred until real workflows justify solving its omission, duplication, dialogue-continuity, image-order, and boundary-repair risks.
