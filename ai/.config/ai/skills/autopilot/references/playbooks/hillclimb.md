# Hillclimb

**Trigger:** Sustained, iterative improvement of one measurable quantity toward a target, such as latency, bundle size, memory, eval pass rate, or cost. A one-off fix uses `Playbook: bug-fix` or `Playbook: performance`.

The main agent owns the metric and the experiment's integrity: supervise and review, and delegate the attempts. One change, one measurement, keep or revert. Never stack untested changes, and never claim a win from code inspection (`/principle-prove-it-works`).

1. **Ground the workload.** Trace the target and name the realistic workload dimensions that move the result (data size, state, concurrency). Select a case that reproduces the user's complaint; if none does, fix the reproduction first. Fix one metric, the direction that counts as better, and a stop predicate that pairs a target with a minimum number of attempts, so a lucky early win does not end the run (for example, "at least 30% better than base and at least 8 attempts"). Use the user's numbers when given.
2. **Build and freeze the harness.** Make one repeatable command that prints the metric (median of several samples, not a single run), its error count, and a count of work done. Confirm it separates the target case from easier cases. Vet it with `/benchmark-checklist` and `/principle-explain-the-number`, then freeze it. Record the base metric and a green run of the regression checks before any change (`/principle-build-the-lever`).
3. **Open the trail** with `/show-me-your-work`: one row per attempt, with `phase` set to the attempt id, `decision` the hypothesis and change, `evidence` the before and after metric, delta, and regression result, and `result` `kept` or `reverted`. Read the trail before each attempt.
4. **Ground each hypothesis** in a specific mechanism ("move X off the startup path because it blocks first render"), not "try caching something". For performance, profile before choosing (`Playbook: performance` step 3).
5. **Loop, one hypothesis per attempt:**
   - Hand the change to a bounded contributor with a tight scope; review its diff rather than writing it yourself. Fan independent hypotheses out to parallel contributors only in separate worktrees (`/principle-safe-concurrency`).
   - Measure before and after with the frozen harness and run the regression checks.
   - Keep the change only when the metric moves beyond noise and the checks stay green; otherwise revert it in full.
   - Commit each kept change alone when commits are authorized, staging only its files. Log the row either way.
6. **Push past the first plateau.** After several rejects in a row, change category, combine near-misses, or re-read the source before concluding. Correctness and simplicity outrank the number: revert a win that breaks behavior, and keep a simplification that holds the number.
7. **Stop** when the predicate is met, or when the remaining ideas are marginal for their cost. Do not relax the predicate, and do not stop while cheap untried hypotheses remain. Surface a dead end instead of spinning.
8. Deliver kept changes in the order they landed through the applicable delivery workflow and its authorization.

**Boundary:** Keep the harness frozen during the run; a harness change restarts the base measurement. Do not publish or merge beyond the task's authorization.

**Reply:** metric and target, base to final with percent change, attempts run (kept versus reverted), each kept change in one line, the trail path, and the next idea worth trying.
