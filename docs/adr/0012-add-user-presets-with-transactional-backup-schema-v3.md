# Add User presets with transactional backup schema V3

CanonShifter will export backup schema V3 with a `userPresets` collection. V1 and V2 backups remain importable by defaulting User presets to an empty collection, while the existing V1 transformation defaults still apply. Restore validates the complete document before transactionally replacing all backup-owned state, including User presets. It will not merge presets or support preset-only files in V1 because either feature would require durable conflict, identity, and duplicate-resolution rules that the core preset workflow does not need.

This preserves predictable disaster recovery and strict rejection of unknown future schemas. The tradeoff is that restoring an older backup removes current User presets, consistent with full-backup replacement semantics; readers can cancel before confirmation and retain their current state unchanged.

This supersedes ADR 0008 only for the latest exported schema version; ADR 0008's V1 migration rules remain in force.
