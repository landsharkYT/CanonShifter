---
status: superseded by ADR-0039
---

# Package V4 backups as bounded chapter-entry archives

CanonShifter V4 backups will be one `.canonshifter` archive containing a small versioned manifest plus separately bounded JSON entries for chapter results. Credentials, source work snapshots, continuity and partition briefs, and resumable jobs remain excluded; existing V1–V3 JSON backups remain importable. Before transactional replacement, restore validates exact entry paths and schemas, stable identities, hashes, safe markup, entry counts, per-entry size, total expanded size, and compression ratio to reject traversal, duplicate-entry, oversized, and decompression-bomb inputs without loading an arbitrarily large library JSON object into memory.
