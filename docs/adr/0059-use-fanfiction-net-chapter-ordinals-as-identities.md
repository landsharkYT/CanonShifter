# Use FanFiction.net chapter ordinals as identities

The FanFiction.net desktop adapter will identify a chapter by its source-qualified Work ID and canonical URL ordinal because public story pages expose no stronger native chapter ID. CanonShifter will rely on existing source fingerprints to make retained versions Stale when editing or reordering changes the prose at that slot, accepting lost association in rare reorder cases instead of adding heuristic chapter reconciliation that could attach a version to the wrong chapter.
