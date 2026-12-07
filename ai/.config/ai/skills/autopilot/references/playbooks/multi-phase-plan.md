# Multi-phase plan

**Trigger:** The user asks for a plan spanning several phases or PRs, or a sustained run, `/figure-it-out`, or `/self-improvement` needs a durable plan before execution. The plan is the deliverable; do not implement.

The plan file is a checklist an owner runs box by box and the user audits from evidence. It is the durable source of truth for what the work is and what is done; native todos are a session view of it, and the `/show-me-your-work` trail records why each step went the way it did.

1. Skip the plan when the change is one or two files with an obvious approach. Say so and stop.
2. Invoke `/project-context` and `/principle-outcome-oriented-execution`. State the done predicate: a check that can pass or fail, never a duration. Settle open questions that a quick run could answer with `Playbook: prototype` before writing. Ask the user only about product or preference calls no experiment can settle.
3. Write the plan file at the repository's documented plan location, otherwise `docs/plans/<slug>.md`, only when the user explicitly asked for a plan file or durable plan, or an authorized sustained run or `/figure-it-out` request needs one. Otherwise deliver the plan inline in the same format and offer to save it. Commit the plan file only when commits are authorized for the task (for example, an explicit Autopilot implementation or an authorized sustained run); otherwise leave it in the working tree and say so. Open with:
   - the goal and done predicate;
   - the PR or phase ids in landing order;
   - a dependency graph naming which items are independent and branch from the base, which wait for which, and the files each may touch (one owner per file at a time, per `/principle-safe-concurrency`).
4. Write one section per item. One item is one change with its own evidence (`/principle-sequence-verifiable-units`). Tests alone do not verify an item whose live box applies. Mark an item `review-gated` when it changes a user interaction or needs human review before merge. Each section has unchecked boxes for:
   - `Depends on:` items or `none`;
   - `Files:` paths it may edit;
   - `Change:` the one change it builds;
   - `Visible result:` what a user or reviewer can observe;
   - `Verify (unit):` the exact command and its pass condition;
   - `Verify (live):` a concrete scenario on the real surface and its pass condition, when the item changes runtime behavior;
   - `Verify (perf):` metric, probe, base measurement taken first, and failing number, only when performance is in scope.
5. Execution updates the plan in place: tick a box only with an evidence pointer beside it (commit, PR, log path, or trail row), record the item's state (`todo`, `active`, `blocked: <reason>`, `done`), and keep the dependency graph current. Never tick a box from a self-report.
6. When a plan file is written, start the decision trail with `/show-me-your-work` and log the predicate as its first row.
7. Hand back the plan path (or the inline plan) and stop. Execution starts only on the user's explicit go and follows the authorization of the playbook that runs it.

**Boundary:** Planning is read-only apart from a plan file and local trail written under the conditions in step 3. Do not push, publish, or open PRs from this playbook.

**Reply:** the plan path or inline plan, the done predicate, item ids with dependencies, the review-gated set, and what remains unproven.
