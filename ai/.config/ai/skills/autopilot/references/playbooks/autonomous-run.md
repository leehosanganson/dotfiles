# Autonomous run

**Trigger:** The user asks for work to continue until a checkable condition holds, such as "run until done", "keep going overnight", or "loop until the tests pass", within an authorized sustained run. Authorization, delivery, and merge rules come from `Playbook: autopilot`; this playbook adds the loop discipline.

The run owns its exit condition: define done, then drive to it.

1. State the done predicate before the first iteration as a check that can pass or fail, such as a command and its pass condition, a reproduction that no longer fails, or N named PRs at their requested outcome. A duration is not a predicate. Record it as the first `/show-me-your-work` row and, for multi-item work, in the plan file from `Playbook: multi-phase-plan`.
2. Choose how the run wakes, using the runtime's native mechanism. An event to watch (CI, a merge, a branch moving) gets a bounded watcher contributor that reports on the event, with a long time-based fallback. Without an event, use a fixed interval sized to when the result is worth re-checking. Do not poll in a tight loop. When the run must continue across sessions, wake it with `Playbook: supervisor-check` through the runtime's scheduler adapter.
3. Each iteration makes the smallest change the evidence justifies, checks it against the predicate, keeps it if the predicate moved, and reverts it in full if not. Do not keep changes that "might help". Verify each unit before starting the next (`/principle-sequence-verifiable-units`).
4. Log one trail row per iteration: what changed, the check run, and whether the predicate moved.
5. Mid-run discoveries that block the goal (a flaky check, a broken skill, a related bug) may be fixed within the run's authorized scope, each as its own change. Record out-of-scope findings for the user instead of fixing them. Return to the predicate after each side fix.
6. A plateau is not a stop: after several iterations without progress, change approach (re-read the source, try a different category of change) before concluding. Invoke `/principle-attack-the-premise` when two fixes resting on the same assumption fail. Surface a genuine dead end with evidence rather than spinning.
7. Stop when the predicate passes, when a dead end is reached, or at any boundary in `Playbook: autopilot`. Never relax or reinterpret the predicate to declare success.

**Boundary:** The loop grants no permission beyond the sustained run's authorization. Irreversible actions, deployment, and unauthorized merges still stop the run for the user.

**Reply:** the predicate, iterations run, what was kept and what was reverted, the final predicate state with evidence, and the trail path.
