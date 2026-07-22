# Use bounded hierarchical continuity planning for oversized works

When selected chapters and their causal prior context fit the configured model's safe planning budget, CanonShifter will create the continuity brief in one call. Otherwise it will partition only at chapter boundaries, create compact partition briefs, and synthesize them once into the range job's continuity brief before chapter transformation begins. This preserves entire-work selection beyond one context window while keeping the workflow deterministic and cost-estimable; recursive or autonomous agent loops are excluded.
