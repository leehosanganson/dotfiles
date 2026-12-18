# Supervisor check

**Trigger:** A scheduled or heartbeat wake for one or more authorized sustained runs (`Playbook: autopilot`, `Playbook: autonomous-run`, `Playbook: hillclimb`), or the user asks to check on runs in progress. This is what lets a run outlive a single session.

The supervisor owns one tick: reopen each run it was set up for, take at most one authorized bounded step per run, and stop at every gate. The schedule grants nothing: setting it up names the runs it covers, and each run's own authorization still decides what may happen.

1. **Scope.** List the runs this supervisor covers: the plan files from `Playbook: multi-phase-plan` and trails from `/show-me-your-work` named when the schedule was set up. Skip a run whose plan or trail is missing and report it; do not search for other work to do.
2. **One tick at a time.** Skip a run that another session or contributor is actively working (a live process, a trail row newer than the tick interval without a terminal row, or a state-file tick time newer than half the interval), so two wakes never act on the same run. Every step a tick takes must be safe to repeat (`/principle-make-operations-idempotent`).
3. **Reconcile.** Follow `Playbook: session-pickup` steps 1–4 for the run: read the last trail rows and resume note, confirm recorded state against live state, and handle stuck contributors.
4. **Decide one thing per run:**
   - The done predicate passes on the real artifact: record a terminal row, mark the plan item done, and report.
   - The next step is authorized and bounded: take exactly that one step through its playbook (one slice, one iteration, one PR follow-up), verify it, and log one row. Hand implementation to bounded contributors per `/delegate`.
   - The next step needs the user (a merge outside the run's merge gate, an irreversible action, a product decision, missing access) or is blocked: do not act; report it as an action item.
5. **Keep supervisor state, and stay quiet when nothing changed.** Each run has one small state file beside its trail (`<trail>.supervisor`, local like the trail) that every tick reads first and overwrites: the last tick time, the count of consecutive ticks without progress (reset to 0 when a step is taken or the run's state changes), and the action items already reported with the state each was reported in. A tick that took no step and found nothing new updates only this file, writes no trail row, and sends at most one line. Report a waiting item only when it is absent from the file or its state changed.
6. **Report** with the report-only path of `/catch-up` when a step was taken, a run finished, or an item newly waits on the user.
7. **Stop the schedule** through the runtime adapter when every covered run is done, dead-ended, or paused, or when every run's state file shows three or more consecutive ticks without progress; report the dead end with evidence instead of waking forever.

**Wake mechanism.** Use the runtime's native scheduler or interval through its adapter; adapters live in each runtime's configuration directory. Size the interval to how fast the work's state changes (CI minutes, review hours), not to keep a session warm.

**Boundary:** Never widen scope, relax a done predicate, or skip a gate because the run is unattended. Merging follows only the covered run's own merge gate; deployment and destructive actions always stop for the user.

**Reply:** per run, the step taken or why none was, its predicate state, any new action items, and whether the schedule continues.
