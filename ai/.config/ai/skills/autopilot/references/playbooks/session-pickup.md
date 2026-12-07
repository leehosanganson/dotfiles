# Session pickup

**Trigger:** Resuming substantive in-flight work from an earlier session, handoff, or compaction.

The main agent owns the resume point, user-facing clarification, and the lifecycle stages that follow. Read the prior record; do not redo it. Record concrete work as native todos of the form `(Task Name) - Stage (Plan/Implement/Test/...): (Description)`. Delegate only bounded, useful tasks to contributors, never a whole stage.

1. **Locate the durable record.** Find the plan file from `Playbook: multi-phase-plan` (the repository's plan location or `docs/plans/`), the `/show-me-your-work` trail (`decisions.tsv` or `.audit/<task-slug>.tsv`), any resume note from `Playbook: pause-safely`, and session records the runtime exposes. Read the trail's last rows and the resume note first. Parse a long transcript or trail with a read-only contributor and keep only the reduced timeline in the main thread.
2. **Reconstruct operational state.** Invoke `/project-context` to read branch, worktree, head, and PR state with read-only commands. Compare what landed (log and diff against the base) with the plan's item states and the trail. Treat recorded decisions as authoritative input; do not re-derive them. Treat recorded state (what is merged, green, or running) as a claim to confirm against live state.
3. **Resolve conflicts.** If the record conflicts with live state, invoke `/principle-surface-conflicts` and resolve it with live evidence (`/principle-context-boundaries`). Append a superseding trail row and correct the plan's item state; never edit old rows.
4. **Probe contributors.** For each `agent` row without a terminal row, check the contributor's side effects (commits, pushes, trail rows, output files) rather than its status text. Treat one with nothing new past its recorded stuck-after time as stuck: stop it if it is still running and hand its task to a fresh contributor with the original brief, later directives, and its last report.
5. **Append a `start` row** to the trail per `/show-me-your-work`, then diff done against pending. Name the resume point and do not repeat completed work. Invoke `/principle-outcome-oriented-execution` to restate the done predicate and choose the next bounded step.
6. **Route and verify.** Route the remaining work to its playbook. Before building on an inherited claim of success, verify it against the done predicate on the real artifact (`/principle-prove-it-works`); a prior self-report is not proof.
7. Return outstanding Autopilot delivery work to `/stage-deploy` to reconcile live PR state and intended task work before syncing or cleaning up, including when the PR is already merged. For other worktrees and local branches left by earlier tasks, use `/feature-worktree` step 7 when the PR is verified merged. Preserve anything dirty, active, or uncertain and report it.
8. For other active branches behind their target, follow "Sync with the target branch" in `/stage-deploy` before continuing only when the update is authorized.

A record of earlier authorization is evidence of intent, not a current grant; reconcile permissions with the current user request.

**Reply:** where the prior session stopped, what was inherited versus redone (ideally nothing redone), conflicts resolved, the resume point, and the next step.
