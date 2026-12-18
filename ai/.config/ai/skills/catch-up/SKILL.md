---
name: catch-up
description: Get the user back into flow on an old or paused thread with minimal reading, or clear it out when the work is no longer needed. Checks whether the work is still needed, then either drops it (closes this thread's own PRs and issues, notifies, cleans up) or continues it (rebases onto the latest base and summarizes in plain words). Also gives the read-only report for a supervisor check. Use when the user says "catch up", "catch me up", or asks what happened on a thread. Not for doing the remaining feature work, merging, or auditing a decision trail in depth (use /show-me-your-work).
---

## When

Use when the user says "catch up" or "catch me up", returns to an old or paused thread, or asks what happened while they were away. A supervisor check (`Playbook: supervisor-check`) uses only the report-only path. For a full audit of an unattended run's decisions, use `/show-me-your-work`.

## Strict

- **Authorization.** The user's own "catch up" request authorizes these actions for this thread: closing this thread's own PRs and issues, posting the teammate handoff comment, rebasing and pushing with `--force-with-lease`, cleaning up resources this thread started, and settling the thread on Drop. A supervisor check, a schedule, or a notification does not grant them; use the report-only path then.
- Never merge. Never merge, close, or push to a teammate's PR or branch. Post every GitHub comment through `/github-ops`.
- Check each fact against live state (remote branches, PRs, issues, CI, reviews, processes); say when you correct a recorded claim. Assume the user remembers their own last message and nothing after it.
- Never invent an action item to fill the reply, and never mark something done that still waits on the user.

## Steps

### 1. Check whether the work is still needed

Fetch the latest `origin` and check against live GitHub and the current default branch:

- Was this thread's PR already merged or closed?
- Does the problem still exist on the default branch, or was it fixed, removed, or made obsolete by newer architecture?
- Is a teammate already further along, with a merged fix or a further-along open PR?
- Is it still significant enough to deserve the user's attention?

Choose **Drop** only when the evidence is clear. Choose **Continue** when the work is still needed or the call is borderline. On the report-only path, record the verdict as your pick and skip to step 2C.

### 2A. Drop: close, notify, clean up, settle

1. **Close.** Close this thread's open PRs and the obsolete issues it opened, each with a one-line reason. When closing in favor of a teammate's open PR, leave the shared bug or feature issue open for their PR to close.
2. **Notify.** When closing in favor of a teammate's open PR, comment on their PR: ours (linked) was closed in favor of theirs, and ask them to tell the user directly if theirs will not merge.
3. **Clean up.** Stop processes and resources this thread started (dev servers, watchers, tunnels, preview processes, temporary databases or branches) only by their recorded handle: task id, process id after checking its command line, or database or branch name. Never stop by port, process name, or pattern. Leave shared data, items without a recorded handle, and the user's uncommitted worktree files untouched, and list them. Stop watching the PR if this thread watches it.
4. **Settle.** If every close and comment succeeded, archive or settle the thread when the runtime supports it, as the last action, then post a short receipt. On any failure, report the blocker and leave the thread open.

### 2B. Continue: modernize, then summarize

1. **Modernize.**
   - Check base-branch changes since the branch diverged for conceptual conflicts: changed APIs or invariants, and deleted or moved paths. A clean rebase does not prove the implementation still fits.
   - If the goal still holds but the implementation no longer fits, do not push; name the smallest credible rewrite in the summary.
   - Otherwise rebase onto the freshly fetched base (in a disposable worktree when the active one has uncommitted user edits), confirm intent with `git range-diff`, run focused checks for the touched area, and push with `--force-with-lease` against the pre-rebase head commit.
   - With no PR yet, rebase a clean local branch onto the latest base and leave uncommitted edits untouched.
2. **Summarize** with step 2C, and leave the thread open.

### 2C. Summary

Write it so the user can scan it in 15 seconds, with no commit logs or diff play-by-play:

- **What this is:** one sentence on the problem and why it still matters.
- **Where it's at:** PR or issue link, what is built, rebase or rework status, and live CI and review state.
- **What's left:** one to three bullets on real blockers or remaining work.
- **Next step:** one concrete action or one decision, with your pick first.

Then list every call that only the user can make (a product choice, an approval, a merge, an irreversible step, missing access), riskiest first, each with its link, what it changes for users, the evidence, its risk, and your pick. Write `unknown` for a needed fact you lack. Work you can still do yourself is not one of these calls.

## Asks You?

No. The summary asks the calls that are waiting, each with your pick.

## Output

Plain words and short sentences. Say what changed for the user, not how; leave out hashes, paths, and commands unless the user needs one to act. On Drop, the receipt lists what was closed, commented, and cleaned up, plus anything left untouched. Never drop or shrink a waiting call to meet a length.

## Best Size

One thread, or one supervised run.

## Speed

Read the latest trail rows, the resume note, and live state; do not re-read the whole transcript.

## Edge

- Nothing changed and nothing waits on the user: say so in one line and stop.
- Live state cannot be checked (no network, no GitHub access): report the recorded state as unverified and do not close, push, or clean up.
- The rebase has conflicts you cannot resolve with confidence: abort it, leave the branch as it was, and report the conflict as the next step.
- Several PRs in a chain: use a small diagram of the PRs and their states when it explains the chain better than text.
