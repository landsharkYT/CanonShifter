# Use copy-on-apply User presets

CanonShifter will model a Preset as a named reusable transformation instruction plus guardrail defaults that are copied into a temporary instruction draft when applied. A User preset never becomes a live dependency of a draft or completed transformation. Draft edits affect only that generation unless the reader explicitly opens **Update preset…**, while completed transformations snapshot the exact effective instruction and guardrails used.

This prevents later preset edits, renames, or deletion from changing existing work and makes the saved generation record truthful even when a reader modifies a preset-derived draft. The tradeoff is an explicit update workflow and temporary origin metadata for the popup. Provider settings, display state, pause state, and site/work identity remain outside presets so applying one cannot unexpectedly mutate unrelated extension behavior.
