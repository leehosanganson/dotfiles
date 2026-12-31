---
name: delegate-to-antigravity
description: >-
  Hand one task to Google Antigravity CLI (agy) when the user requests an
  Antigravity review, second opinion, or implementation. Not for installing
  Antigravity, troubleshooting login, or generic delegation.
---

# Delegate to Antigravity

## When

Use for an explicit handoff to Antigravity. Keep ownership of scope, integration, and final verification.

## Strict

Share only authorized material with Google. Never pass secrets, private configuration, or unrelated context. Do not bypass permissions, grant extra directories, or authorize further delegation, commits, publication, or deployment. A working directory is not a security boundary.

## Steps

1. Check `agy --version`. Choose a workspace containing only the necessary material. For a second opinion, prefer an empty temporary directory and a sanitized excerpt. For edits, use an isolated worktree and record its initial status.
2. Write a private brief outside the checkout with the goal, allowed paths, exclusions, acceptance check and requested evidence. Do not include secrets: the prompt is visible in process arguments.
3. Set `skill_dir` to the directory containing this file. For questions and reviews use the [runner](scripts/run-agy.mjs) with `--read-only`:

```sh
node "$skill_dir/scripts/run-agy.mjs" --cwd "$workspace" --brief "$brief_file" --read-only
```

4. For explicitly authorized implementation only, omit `--read-only` to use accept-edits. Use a clean worktree; never pass `--allow-dirty` without approval. Plan mode and Git status checks are not a sandbox. Optional flags: `--model ID`, `--thinking LEVEL` (agy effort), `--timeout-min N` (default 30), and `--log-dir NEW_DIR` outside the repository. Direct runs default to 250K compaction unless `AGY_CLI_AUTO_COMPACT_OVERRIDE` is set.
5. Check the exit status and response. Verify claims against the source. Inspect all changes, including new files, before integrating only in-scope work. Run the acceptance check yourself.

## Asks You?

Ask before sharing material if permission is unclear. If sign-in is required, have the user run `agy` interactively and authenticate locally. Never request an authorization code in chat.

## Output

Use the printed log directory to find `result.json`, `stdout.json`, `agy.log` and `stderr.log`. Keep logs private. Report the selected model when available, the result, changed paths, checks you ran, and unresolved issues. Distinguish Antigravity's claims from verified facts.

## Best Size

One review question or one independently testable change per invocation.

## Speed

Use a single print run. Avoid sending full transcripts or repeating a successful task.

## Edge

On cancellation, stop the process and do not retry. On timeout, denied access, missing CLI, or empty output, report the blocker. Inspect partial edits and preserve them for review; do not assume failure left the workspace clean.
