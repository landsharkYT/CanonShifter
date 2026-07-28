---
status: superseded by ADR-0065
---

# Improve instructions without story content or guardrail mutation

CanonShifter will improve a non-empty Instruction draft using only a snapshot of that draft and its structured transformation guardrails. It will not send chapter text, story metadata, notes, prior versions, or the selected transformation base. Guardrails remain authoritative inputs: improvement may reconcile conflicting prose but cannot alter or redundantly replace the reader-controlled length, dialogue, strict-editing, or style-fidelity values. The configured provider, model, and profile perform one bounded call and return only a proposed instruction.

The proposal remains separate from the authoritative draft until the reader explicitly applies it. This prevents a charged convenience feature from silently changing reader intent, presets, or generation controls. It also keeps provider disclosure narrow, lowers input cost, and produces instructions reusable across chapters. The tradeoff is that improvement cannot tailor wording to a story or resolve ambiguities that require source context; it must preserve or neutrally express those ambiguities instead.

The background owns the request so it can survive popup closure. CanonShifter retains at most one unapplied proposal per work, including reader edits to that proposal, detects when its input snapshot has become stale, and requires background-validated confirmation before replacing either an unapplied proposal or a newer draft. Global Pause aborts an active improvement, and provider configuration or destructive state replacement remains locked until the call ends. Failures and retries never mutate the draft or initiate another charged call automatically.
