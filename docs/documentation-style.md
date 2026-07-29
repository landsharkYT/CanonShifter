# Documentation and interface voice

CanonShifter should sound like a useful Firefox tool, not a legal brief or an implementation report.

## Interface copy

- Report the result first: **Saved**, **Connected**, **Deleted**.
- When something fails, say what happened, whether work was kept, and what to do next.
- Use reader language. Prefer **earlier chapters** to **causal prior chapters** and **story tab** to **reader surface**.
- Put one fact or action in each sentence.
- Explain a distinction once near the controls instead of repeating what every action did not do.
- Use contractions when they sound natural.
- Keep technical estimates behind **Technical details** unless they affect cost or a decision.
- Use em dashes as compact data separators, not as a substitute for sentence structure.

Security, deletion, data transfer, and provider charges still need exact language. State those facts directly and only where the reader makes the related decision.

## Documentation

- README prose should answer reader questions in plain language.
- Glossary entries define terms. They do not carry complete lifecycle or validation requirements.
- Requirements describe observable behavior.
- ADRs use **Context**, **Decision**, **Consequences**, and **Rejected alternatives** when relevant.
- Release checklists contain one checkable action per item.
- Historical plans must say that they are historical at the top.

Avoid recurring scaffolding such as “not X but Y,” “rather than,” “explicitly,” and “never” when a positive statement communicates the rule. Keep an absolute prohibition when weakening it would change a security or data-integrity requirement.

Read new prose aloud before merging it. If a sentence needs several breaths or sounds like it is arguing with an imaginary reviewer, split it or move the background detail elsewhere.
