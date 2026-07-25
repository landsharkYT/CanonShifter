# Keep one active provider job across sources

CanonShifter will permit one provider-owning Quick or Range job globally even when multiple Source adapters are enabled. Source-qualified works may retain dormant resumable jobs, with at most one per Work identity, but another job cannot begin calls until the active job finishes, pauses, or is cancelled. This preserves deterministic Pause, streaming, credential ownership, and spending behavior instead of introducing source-specific concurrency or a hidden queue.
