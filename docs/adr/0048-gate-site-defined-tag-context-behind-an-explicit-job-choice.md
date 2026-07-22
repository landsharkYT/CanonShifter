# Gate site-defined Tag context behind an explicit job choice

CanonShifter will let each source adapter declare a comparable labeled tag taxonomy, but will send that Tag context only when the reader explicitly enables it for the current transformation or range job. Presets cannot enable the choice, continuity planning never receives tags, and resumable jobs retain one temporary frozen snapshot; this keeps the default provider-content boundary narrow while allowing tag-aware transformations without hard-coding AO3's taxonomy into site-neutral prompting.
