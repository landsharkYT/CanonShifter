---
status: accepted
---

# Use sectioned generation for oversized chapters

CanonShifter supersedes ADR-0024 by handling an individually oversized chapter through deterministic, structure-aware sections generated sequentially and assembled into one atomic chapter candidate; sections remain resumable job state rather than reader-facing versions. Bounded tag-free planning at those same boundaries, capped at 131k context per planning call with compact partial-plan synthesis when needed, a separate instruction-specific chapter plan, exclusive content ownership, neighboring context, mandatory seam review, targeted non-recursive repair, and final chapter validation address the omission, duplication, continuity, formatting, image-order, and near-context provider-timeout risks that originally justified blocking. Planning, review, and repair calls request the provider's OpenAI-compatible JSON object response format in addition to retaining strict local field validation; story-generation calls remain ordinary streamed text. The feature uses a reader-selected 1M, 262k, or 131k Context profile capped by current provider limits, requires a known maximum output, retains 25% output headroom, and remains behind an internal flag until its automated and three-example paid MiMo evidence gate passes.
