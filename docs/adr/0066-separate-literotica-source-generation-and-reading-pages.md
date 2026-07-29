---
status: accepted
---

# Separate Literotica source, generation, and transformed reading pages

CanonShifter treats Literotica Source pages, provider Generation sections, and Transformed reading pages as three independent boundaries. Source pages are acquired and validated before provider use and remain hard generation-planning boundaries. Each provider call owns exactly one Generation section under a trusted system-level output contract; neighboring prose is untrusted continuity context only. CanonShifter rejects an exact neighboring-section copy or a long verbatim neighboring passage, discards that attempt, and retries only the offending section once while preserving accepted checkpoints. Exact duplicate Source page bodies fail acquisition before a provider job can begin.

After section ownership, Source boundary, seam, adherence, image, and length checks pass, CanonShifter removes Source-page controls and deterministically lays out the complete result into Transformed reading pages. The target size is the median nonempty Source-page word count, boundaries fall only between top-level safe-markup blocks, and the final page count may be smaller or larger than the Source page count. Application-owned reading-page markers are retained inside the transformed Chapter so later visits do not rearrange an existing Version when layout logic changes.

While Transformed presentation is active, CanonShifter hides Literotica's native pager and supplies Previous, Next, and Page X of Y controls without changing the publication URL. Source presentation restores native pagination. Legacy retained results containing Source-page controls remain readable through the same projection boundary.
