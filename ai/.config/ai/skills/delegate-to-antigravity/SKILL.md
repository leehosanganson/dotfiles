---
name: delegate-to-antigravity
description: >-
  Delegate fixes, features and tests to Google Antigravity (agy) when asked
  to use it for implementation. Use read-only mode for questions, reviews
  and automatic second opinions after two failed fixes, on high-risk changes
  or for consequential architecture choices. Do not start edits automatically.
---

# Delegate to Antigravity

## When

Choose the mode from the requested outcome. "Use agy to fix this" means edit files in an isolated worktree. "Ask agy why this fails" means investigate without edits. If the user asks to use agy for an existing task, follow that task's scope; no separate request for write mode is needed.

The main agent automatically requests a read-only opinion when local evidence leaves a material question open and one of these applies:

- Two fixes failed the same acceptance check. Ask for a different diagnosis and a test before trying again.
- A high-risk change affects authentication, migrations, concurrency or destructive operations. Ask for concrete failure cases before delivery.
- Multiple viable architectural options have significant long-term consequences. Ask which assumption could reverse the choice.

Skip automatic calls for routine reviews, mechanical work and questions a local check can settle. Keep ownership of scope, integration and verification; this advice never replaces required reviews or approvals.

## Strict

Automatic use requires standing permission to share this repository's relevant material with Google. Without it, skip the call and continue locally. Use an empty temporary workspace and `--read-only --brief-only` for automatic calls. Share only authorized material with Google. Never pass secrets, private configuration, or unrelated context. The user allows the same rights as pi for implementation: `--full-rights` lets it run commands without asking. Use it only for implementation in a disposable worktree, never for reviews or in the user's own checkout. Otherwise do not bypass permissions. Do not grant extra directories, or authorize further delegation, commits, publication, or deployment. A working directory is not a security boundary.

## Steps

1. Check `agy --version`. Choose a workspace containing only the necessary material. For a second opinion, prefer an empty temporary directory and a sanitized excerpt. For edits, use an isolated worktree and record its initial status.
2. Write a private brief outside the checkout with the goal, allowed paths, exclusions, acceptance check and requested evidence. Do not include secrets: the prompt is visible in process arguments.
3. For headless reviews, use an empty workspace and add `--brief-only` to the read-only command below. Include the full diff, actual test logs, review instructions and complete safe contents of relevant inaccessible files in the brief, not paths to read. Do not include secrets or unrelated files. This mode instructs the reviewer not to use tools; it does not enforce isolation. Keep the full prompt below the operating system argument limit (128 KiB on typical Linux systems). If the evidence cannot fit, report the limitation rather than silently truncating it. Use ordinary read-only mode only when workspace inspection is needed and already permitted.
4. Set `skill_dir` to the directory containing this file. For questions and reviews use the [runner](scripts/run-agy.mjs) with `--read-only`:

```sh
node "$skill_dir/scripts/run-agy.mjs" --cwd "$workspace" --brief "$brief_file" --read-only
```

5. For implementation, run the following command in a clean, isolated worktree. It defaults to `accept-edits`:

```sh
node "$skill_dir/scripts/run-agy.mjs" --cwd "$worktree" --brief "$brief_file"
```

Add `--full-rights` when it must run commands, such as installs and tests; without it the first command ends the run. Use a clean worktree; never pass `--allow-dirty` without approval. Plan mode and Git status checks are not a sandbox. Optional flags: `--model ID`, `--thinking LEVEL` (agy effort), `--timeout-min N` (default 30), and `--log-dir NEW_DIR` outside the repository. Direct runs default to 250K compaction unless `AGY_CLI_AUTO_COMPACT_OVERRIDE` is set. 6. Check the exit status and response. Verify claims against the source. Inspect all changes, including new files, before integrating only in-scope work. Run the acceptance check yourself.

## Asks You?

If the requested outcome is unclear, ask whether to investigate or make changes. For explicit requests, ask before sharing material if permission is unclear. If sign-in is required, have the user run `agy` interactively and authenticate locally. Never request an authorization code in chat.

## Output

Use the printed log directory to find `result.json`, `stdout.json`, `agy.log` and `stderr.log`. Keep logs private. Report the selected model when available, the result, changed paths, checks you ran, and unresolved issues. Distinguish Antigravity's claims from verified facts.

## Best Size

One review question or one independently testable change per invocation.

## Speed

Batch related questions into one call across all skills per task. Allow at most one additional automatic call for a distinct, consequential risk on an unusually difficult task. Never retry a failed call automatically. Avoid sending full transcripts or repeating a successful task.

## Edge

On exit 75 (`quota-exhausted`), notify the caller of the affected model if known and the earliest suggested retry (`retryAt` in `result.json`, UTC). If null, report that the reset time is unknown. Skip further calls for this task and respect known cooldowns. Report unavailable automatic advice and continue locally without weakening required checks.

On cancellation, stop the process and do not retry. On timeout, denied access, missing CLI, or empty output, report the blocker. Inspect partial edits and preserve them for review; do not assume failure left the workspace clean.
