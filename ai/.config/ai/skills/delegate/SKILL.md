---
name: delegate
description: >-
  Use for multi-step goals when bounded contributor tasks can usefully reduce
  effort or add independent evidence, including fanning out independent workers
  for broad exploration or parallel verification. The main agent retains lifecycle and stage
  ownership, tracks concrete todos, integrates work, and verifies the result.
  Skip delegation for single-step tasks, planning-only requests, or work too
  tightly coupled to split.
---

## When

Use for multi-step work when bounded contributor tasks can reduce effort or add independent evidence. Prefer parallel contributors when multiple safe, independently verifiable tasks can proceed at once and the time or evidence benefit justifies coordination. Do not use delegation for planning-only work, single-step tasks, whole stages, or work too tightly coupled to split.

## Strict

The main agent owns the lifecycle and each active stage. Use the current runtime's native agent or task mechanism only for bounded, useful contributor tasks; never delegate a whole stage or its ownership. Contributors do not need to spawn or delegate to other contributors. The main agent tracks tasks, integrates contributions, and verifies outcomes. For optional contributor tasks only, if dispatch is unavailable or not useful, the main agent performs the stage work and records any material limitation. A required independent evaluator is not optional: if unavailable, report a blocker rather than substitute main-agent review or claim completion.

## Steps

1. Read project instructions, relevant documentation, architecture, and conventions. Clarify ambiguities; state assumptions and measurable success criteria.
2. Draft plausible bounded tasks. Identify dependencies, shared files/state, context-transfer cost, and task risk. Choose a proportionate strategy: main-agent-only, one bounded contributor, parallel contributors, or serial contributors. Prefer parallel contributors for independent tasks likely to save meaningful time or add independent evidence; do not default to serial handling when safe parallel slices are available. Delegate serial work only when it removes enough effort or improves the time/cost tradeoff. Keep work with the main agent when tasks are weakly bounded or coordination cost outweighs the benefit.
3. When the speed/cost tradeoff is genuinely uncertain and a bounded decision capability is available, consult it once with the evidence: which strategy fits, whether delegation is likely to reduce elapsed time, and whether it is likely to reduce total model cost. Include candidate tasks, model assignments, and coordination overhead. Treat the answer as advice, not authorization. Skip this step for obvious choices.
4. Split only into independently testable tasks with explicit interfaces, permitted files/actions, exclusions, dependencies, risks, and verification. Include implementation and tests in a contribution where applicable. Assign one owner per mutable file or state; serialize conflicting work. Do not delegate tasks with unresolved dependencies.
5. Brief each contributor with the task card in [references/task-card.md](references/task-card.md): goal, task, context pointers, scope and exclusions, permitted actions, and a done-when list that maps each criterion to a check. Name the relevant playbook, skills, and `principle-*` skills; direct contributors to load and apply their own guidance rather than relying on copied summaries. Require the card's report format. Assign implementation and independent-review contributions when useful.
   - **Model ladder.** Use the runtime's configured role tiers. Start each task on the cheapest tier its role allows: exploration, mechanical edits, check runs, and verification against a written bar go to the cheap tier. Use a stronger tier from the start only for ambiguous design, high-risk changes, or final independent review; the required Autopilot `evaluator` review is final independent review. Escalate one tier only after two attempts on the cheaper tier have failed the same written check, and record why in the report and, when a trail exists, as a `/show-me-your-work` row; difficulty alone is not a reason. Above the strongest own tier, the next step is `/delegate-to-pi`.
   - **Fresh contributors.** Give a retry, fix round, follow-up, or the next queue item to a fresh contributor with the original card, every later directive under `Later directives`, and the prior report and branch under `Prior attempts`. Resume an existing contributor only when the work needs state that lives in it and is costly to move, such as uncommitted changes in its checkout or a process it still runs.
6. Keep hard boundaries deterministic regardless of advisory output: no conflicting writes, unapproved external or irreversible actions, or work outside the assigned scope.
7. After each contribution or group completes, return any report that does not follow the card's format, then inspect the actual changes or evidence; never accept a self-report alone. Reconcile conflicts against the task scope and acceptance criteria, integrate in dependency order, and return incomplete or out-of-scope contributions for correction. Verify the integrated outcome: inspect scope and interfaces; run applicable formatting, lint, tests, build/type checks, and cross-task or failure-path checks; confirm documentation and security constraints.
8. Report the delegation decision and rationale, bounded contributions, chosen model tiers and any escalation with its trigger, observed usage/cost when available, changed areas, reconciled decisions, verification (including skipped checks), acceptance status, any speed/cost tradeoff, and remaining risks. Do not claim completion while required checks are blocked or failing.

### Fan-out for coverage

When independent partitions materially improve coverage or elapsed time, such as broad exploration or parallel verification, state the coverage goal and the partition dimensions first, give each contributor a non-overlapping partition, reconcile inconsistent results, and verify across partitions before reporting coverage. Do not fan out for one bounded task. Only the top-level coordinator dispatches; contributors never fan out further. Never claim a partition was covered when its contributor did not run.

## Asks You?

No extra approval is needed for bounded, in-scope local contributor tasks. Ask before concurrent work that could mutate shared or external state. Ask before an external, irreversible, or otherwise gated action unless already authorized.

## Output

A reconciled result verified against the task's acceptance criteria, with the delegation decision, contributions, checks and skipped checks, blockers, and remaining risks reported.

## Best Size

Use for work with independently useful and verifiable tasks. Keep the work with the main agent when slices are weakly bounded or coordination costs more than it saves.

## Speed

Use the smallest useful delegation plan, but prefer useful parallel work over serial execution when tasks are independent and safe to split. Do not parallelize dependent tasks or delegate merely to satisfy a checklist.

## Edge

If no contributor mechanism is available, continue only work that does not depend on a required independent review and report the limitation. Optional tasks may fall back to the main agent; an unavailable required evaluator blocks publication and completion. Do not ask to replace a stage owner because the main agent already owns it.

pi's model is stronger and costlier than the runtime's own tiers. Use `/delegate-to-pi`, if pi is installed, only for a checkable subtask that is still large or complicated after splitting, one that failed the same written check on the strongest own tier, UI design work too large for one own-tier contributor, work near the caller's quota limit, or a caller with no contributor mechanism or only a shell; its `When` section has the details. For two failed fixes at the same gate, high-risk reviews or consequential architecture forks, the main agent applies `/delegate-to-antigravity` for optional read-only advice under its sharing and quota rules, independently of the implementation ladder. Keep all other work, including reviews, judging, and small UI tasks (one screen, one component, a test fix), on the runtime's own contributors, launched in parallel when independent.
