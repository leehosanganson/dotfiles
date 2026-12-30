---
name: delegate-to-pi
description: >-
  Hand one bounded, verifiable task to a separate headless pi process from the
  command line, then verify its result. pi's model is stronger and costlier
  than the runtime's own subagents, so use it only for a subtask that is still
  large or complicated after splitting, one that failed its checks on the
  runtime's strongest subagent tier, or UI design work too large for one of the runtime's own workers (small UI tasks stay with its own parallel workers); also
  when the caller is near its quota or has only a shell (scripts, scheduled
  jobs, CI). Not for work the runtime's own subagents can do, one-line or
  mechanical edits, reviews or judging, tasks that need the user mid-way, or
  tasks without a check the caller can run afterwards.
---

## When

pi's default model is more capable than the runtime's own subagent tiers, and it costs more. Treat pi as the last step up, not the first choice. Split the work first through `/delegate`, give each piece to the runtime's own subagents, and send a piece to pi only when one of these holds:

- **Still large or complicated after splitting.** One subtask cannot be split further without losing coherence, and it needs deep reasoning across many parts. Examples: a tricky concurrency fix or a cross-module redesign of one interface.
- **Failed its checks on the strongest own tier.** The `/delegate` model ladder has already escalated the subtask to the runtime's strongest tier, and it still fails the same written check. Send it to pi once with the prior attempts in the brief.
- **UI work that needs design.** A new page, component, or substantial redesign where visual quality matters (`/frontend-design`). pi's model does this better than the runtime's own tiers. Small UI fixes that do not change the design stay with the runtime's own subagents.
- **The caller's quota or rate limit is close.** Hand the remaining bounded tasks to pi while the caller keeps planning, reviewing, and integrating.
- **No interactive agent available.** Scripts, scheduled jobs, git hooks, and CI with only a shell. The exit code, short report, and on-disk logs fit automation and later audit.

Do not use pi for work the runtime's own subagents can finish (inside pi, use its native subagents); for mechanical edits, lookups, reviews, or judging; for a one-line edit, where the brief costs more than the work; when the task needs user decisions partway, the caller's conversation, or tools only the caller has; when the data should not reach pi's model provider; when the result cannot be checked independently; or when pi or its model gateway is not available (check first).

## Strict

- Run the bundled [`scripts/run-pi.mjs`](scripts/run-pi.mjs). It starts the real pi binary in print mode, never a shell function or alias that wraps it, and adds a short preamble: no questions, no push or publish, commit only if the brief says so, and wait for subagents before the final report. Everything else is normal pi: its settings, skills, tools, and subagents.
- pi in print mode runs its tools, including shell commands, without asking. Give it a disposable checkout or a separate worktree for any task that writes, never the user's only working copy of unrelated work. The script refuses a dirty working tree unless `--allow-dirty` is passed.
- Use `--read-only` for investigation; it limits pi to read, grep, find, and ls.
- Do not put keys or secrets in the brief or on the command line. pi reads its own credentials.
- pi may use its own subagents, such as a cheaper one for searches. It may not start another delegated pi: the script refuses to run inside one unless `--allow-delegation` is passed. `--read-only` runs have no subagents, because a subagent could write. It marks the worker with `PI_DELEGATE_DEPTH`, which pi's workflow checks treat as a child session, so the caller keeps planning, review, and integration.
- pi's final answer is a claim. Accept the work only after the caller runs the checks itself.

## Steps

1. Confirm pi is usable: `pi --version`, and `pi --list-models <name>` for the model you plan to use. If the binary is not on `PATH`, set `PI_BIN`.
2. Isolate: for a writing task, create a worktree or scratch clone on a new branch, with a clean working tree.
3. Write the brief to a file outside that checkout, so it does not show up as a change. Include the goal, exact scope and files, what not to touch, acceptance criteria, the command that verifies the result, and whether to commit locally. For a task that failed on the runtime's own tiers, add the prior attempts and the failing check output.
4. Pick the model: omit `--model` so pi uses its configured default, the stronger model that is the reason to delegate. Pass another model with `--model` only for the quota or shell-only cases, when the task does not need the stronger model. Add `--thinking` if needed.
5. Run `node <this skill>/scripts/run-pi.mjs --cwd <checkout> --brief <file> [--model <id>] [--read-only] [--timeout-min N]`. For long tasks, run it in the background and wait for it to exit.
6. Read the end of the report: `outcome:` gives the status, exit code, and reason, and `next` lists sensible options. The report also has models and token use (subagents on their own line), tools used, new commits, uncommitted changes, the log folder, and pi's final answer. `result.json` in the log folder holds the same facts for scripts. Exit codes: 0 completed, 1 failed, 2 pi did not start, 3 refused by the model service, 124 timed out, 130 stopped by the caller.
7. Decide the next step yourself; do not ask the user which helper should take over. On `completed`, review the diff, run the acceptance command, and check that nothing outside scope changed. On `timeout`, `stopped`, `temporary`, or `cut-off`, look at what has been done (commits, diff, `finalText`), undo anything wrong, then let pi pick it up with `node <this skill>/scripts/run-pi.mjs --resume-from <log dir>`. It reuses the checkout, brief, and model, accepts the partial changes, and tells pi what is done so it only finishes the rest. Pass `--brief` with a narrower brief if the first was too big, and a longer `--timeout-min` after a timeout. The script allows three attempts in total. On `refused`, `quota`, or `access`, look at what has been done and finish that task with your own subagents; later, separate tasks may still go to pi after a refusal. Mention any switch in the final report.
8. Integrate: merge or cherry-pick the verified branch, then remove the worktree and the log folder when no longer needed.

## Asks You?

Ask before delegating work that writes outside a disposable checkout, that would use a paid model the user has not approved, or that could expose private data to another model. Otherwise proceed when the task meets the When criteria; pi's higher cost is already approved for those cases.

## Output

The verified change or answer, plus a short note: the model used, token use from the report, what the caller checked and its result, and any rework. Keep pi's event log path only if someone may need to audit the run.

## Best Size

One subtask that is left after splitting, with one clear check. It may be large or hard, but it must not hold several separable tasks: split those first and give the easy ones to the runtime's own subagents. Do not delegate a one-line edit: writing the brief costs more than the edit.

## Speed

Short briefs with exact file names save the worker's search time. Keep pi's default model for complicated and UI tasks, and keep the caller's context lean by reading only the report, not the event log. Run independent briefs in parallel only in separate checkouts.

## Edge

- Status `failed` has a reason: `temporary` (service fault, one later call is fine), `quota`, `access` (login or key), `cut-off` (pi stopped before a final answer), `model-error`, `pi-exit`, `no-answer`, or `script-error`. pi can pick up `temporary` and `cut-off` runs with `--resume-from`.
- Status `refused` (`Request blocked`): the model provider's safety check kept stopping the run. It gives no reason, and ordinary work can trigger it. The script already continued the same session, unchanged, up to two times; a `blocks:` line in any report says how often that happened. Do not resend, reword, or split the brief to get past it. Give the same brief to one of the runtime's own subagents, or decide otherwise, and keep the response ids so the user can report a wrong refusal.
- Status `timeout`: pi was stopped, and partial changes may remain. Inspect or discard the checkout.
- A completed run with no changes on a writing task: read the final answer; pi may have refused or misread the brief.
- Project-local pi settings are ignored in print mode unless the project is trusted; pass `-- --approve` only for a repository you trust.
- The caller's own workflow gate blocks writing the brief (for example, a lifecycle gate that wants a plan first): satisfy the gate, then write the brief; check the brief file exists before running the script.
- No git repository: the report skips the git lines, and the caller must find the changes another way.
