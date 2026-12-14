---
name: delegate-to-pi
description: >-
  Hand one bounded, verifiable task to a separate headless pi process from the
  command line, then verify its result. Use when the work should run on another
  model or quota, in a fresh context, or in a sandbox or CLI without a UI. Not
  for tasks that need the user mid-way, work the current runtime's own subagents
  already handle, or tasks without a check the caller can run afterwards.
---

## When

Use when a task is bounded, has a check the caller can run afterwards (tests, a diff to read, a file to inspect), and one of these holds: it should run on a different or cheaper model or quota than the caller's, it needs a fresh context without the caller's history, or the caller is a script, CI job, or sandbox with only a shell. Typical tasks: a scoped bug fix with tests, a documentation update, a read-only investigation that returns a short answer.

Do not use when the task needs user decisions partway, when it cannot be checked independently, when the caller's own subagent dispatch already gives the same model and isolation (inside pi, prefer its native subagents), or when pi or its model gateway is not available (check first).

## Strict

- Run the bundled [`scripts/run-pi.mjs`](scripts/run-pi.mjs). It starts the real pi binary in print mode, never a shell function or alias that wraps it, and adds a worker preamble: no questions, no further delegation, no push or publish, commit only if the brief says so.
- pi in print mode runs its tools, including shell commands, without asking. Give it a disposable checkout or a separate worktree for any task that writes, never the user's only working copy of unrelated work. The script refuses a dirty working tree unless `--allow-dirty` is passed.
- Use `--read-only` for investigation; it limits pi to read, grep, find, and ls.
- Do not put keys or secrets in the brief or on the command line. pi reads its own credentials.
- One level only: the script refuses to run inside another delegated pi unless `--allow-delegation` is passed, and it removes pi's subagent tool unless that flag is set. It marks the worker with `PI_DELEGATE_DEPTH`, which pi's workflow checks treat as a child session, so the caller keeps planning, review, and integration.
- pi's final answer is a claim. Accept the work only after the caller runs the checks itself.

## Steps

1. Confirm pi is usable: `pi --version`, and `pi --list-models <name>` for the model you plan to use. If the binary is not on `PATH`, set `PI_BIN`.
2. Isolate: for a writing task, create a worktree or scratch clone on a new branch, with a clean working tree.
3. Write the brief to a file outside that checkout, so it does not show up as a change. Include the goal, exact scope and files, what not to touch, acceptance criteria, the command that verifies the result, and whether to commit locally.
4. Pick the model: omit `--model` so pi uses its configured default for any task that writes or needs judgment. Pass a smaller model with `--model` only for a `--read-only` lookup, where a wrong answer is cheap to catch. Add `--thinking` if needed.
5. Run `node <this skill>/scripts/run-pi.mjs --cwd <checkout> --brief <file> [--model <id>] [--read-only] [--timeout-min N]`. For long tasks, run it in the background and wait for it to exit.
6. Read the short report: status, models and token use, tools used, new commits, uncommitted changes, the log folder, and pi's final answer. Exit code 0 means pi completed, 1 failed, 124 timed out, 2 refused or bad usage.
7. Verify in the checkout: review the diff, run the acceptance command, and check that nothing outside scope changed. On failure, either fix it yourself or send a narrower brief once; do not loop.
8. Integrate: merge or cherry-pick the verified branch, then remove the worktree and the log folder when no longer needed.

## Asks You?

Ask before delegating work that writes outside a disposable checkout, that would use a paid model the user has not approved, or that could expose private data to another model. Otherwise proceed when the task meets the When criteria.

## Output

The verified change or answer, plus a short note: the model used, token use from the report, what the caller checked and its result, and any rework. Keep pi's event log path only if someone may need to audit the run.

## Best Size

One task a capable engineer could finish in under an hour, with one clear check. Split larger work into separate briefs run one after another, or keep it in the caller. Do not delegate a one-line edit: writing the brief costs more than the edit.

## Speed

Short briefs with exact file names save the worker's search time. Keep pi's default model for writing tasks, and keep the caller's context lean by reading only the report, not the event log. Run independent briefs in parallel only in separate checkouts.

## Edge

- Status `failed` with an `error:` line: usually the gateway, the model name, or quota. Check `stderr.log` in the log folder before retrying.
- Status `timeout`: pi was stopped, and partial changes may remain. Inspect or discard the checkout.
- A completed run with no changes on a writing task: read the final answer; pi may have refused or misread the brief.
- Project-local pi settings are ignored in print mode unless the project is trusted; pass `-- --approve` only for a repository you trust.
- The caller's own workflow gate blocks writing the brief (for example, a lifecycle gate that wants a plan first): satisfy the gate, then write the brief; check the brief file exists before running the script.
- No git repository: the report skips the git lines, and the caller must find the changes another way.
