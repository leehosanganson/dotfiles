---
name: feature-worktree
description: >-
  Start new feature work in a dedicated Git worktree with its own local feature
  branch, and route the branch through authorized PR creation and follow-up. Use
  at the start of a new feature when a repository supports worktrees; do not use
  for existing PR follow-up, worktree cleanup, or a task the user explicitly
  wants in the current checkout.
---

## When

Use at the beginning of new feature work so it normally starts in a dedicated worktree and feature branch. Skip when the user explicitly requests the current checkout, the task is already in its intended isolated worktree, the repository is not Git-based, or project policy/tooling makes worktrees unsuitable.

## Strict

- Keep the current checkout and its uncommitted work untouched. Never move, stash, stage, discard, reset, or commit existing changes to prepare a worktree.
- Create a separate local feature branch for the worktree. Do not push it or create a remote branch until PR creation is authorized by the user's request or by their explicit invocation of autopilot for implementation and the `/raise-pr` workflow is active.
- `git fetch` is allowed because it only reads remote state. Do not switch, pull, or reset the user's current checkout or local base branch. Base the feature on the fetched remote ref of the base branch, and surface stale or ambiguous base state before proceeding.
- Do not overwrite an existing path or branch, add/change remotes, force-push, merge, or close a PR without the applicable explicit authorization. The user authorizes removal of this feature's local worktree and local feature branch after its changes are verified merged, subject to the cleanup safeguards below. This does not authorize deleting the remote branch.

## Steps

1. Confirm the requested feature and repository root. Inspect the current worktree, branch, status, configured remotes, default/base branch guidance, and repository instructions using read-only operations.
2. Place worktrees in a shared sibling directory named `<repo-name>.worktrees`, with each worktree under it at `<repo-parent>/<repo-name>.worktrees/<feature-name>` (for example, `~/repo/dotfiles.worktrees/update-shell-prompt`). Use a short, descriptive, lowercase, hyphenated feature name. A repository-documented worktree location takes precedence. Choose a clear, unique local feature-branch name consistent with repository conventions; keep the branch distinct from the filesystem path. Select the intended base branch; if it is unclear, stale, or differs from the user's requested base, ask before creating the worktree. Never base the feature on another in-flight feature branch unless the user requests a dependency/stack.
3. Run a read-only `git fetch`, then create a sibling worktree with a new local feature branch from the fetched remote ref of the agreed base using available Git tooling. If worktree/branch creation would collide or fail, stop and report the conflict; do not repurpose an existing path or branch.
4. Verify the new directory is a Git worktree on the intended local branch, based on the agreed base, and has no unexpected changes. Continue feature planning and implementation there; keep unrelated work in other worktrees untouched.
5. For Autopilot PR delivery, hand off to `/stage-deploy` for publication and follow-through. For other authorized PR creation, hand off to `/make-pr-easy-to-review` and `/raise-pr`. Use the exact task branch and repository-configured remote/default base; ask only if their state is ambiguous or requires a non-default choice. The authorized PR workflow may commit scoped changes, push the branch, and create the PR; report the URL and verified head.
6. For an existing Autopilot PR, resume `/stage-deploy`. For other existing PRs, hand off to `/babysit` to track reviews, checks, and conflicts toward the requested terminal state. Stop at merge-ready unless the user explicitly authorizes merging or closing. Verify any authorized terminal action with the provider.
7. After the PR is confirmed merged, or the feature commits are confirmed merged directly into the intended base, invoke `Playbook: worktree-cleanup` to remove this feature's local worktree and local branch. This is pre-authorized by this skill's lifecycle policy: do not ask again when all safeguards pass. First archive any local decision trail or resume notes as that playbook specifies, then confirm the worktree has no uncommitted or untracked work, no active process/task is using it, the feature is included in the intended base (use verified provider merge state for PR/squash merges; use commit ancestry/inclusion for direct merges), and no other worktree is using the branch. Perform cleanup from outside the target worktree, then verify the worktree and local branch are gone. Never delete the remote branch as part of this local cleanup.

## Asks You?

Ask only when a missing decision blocks safe setup: intended base is ambiguous, a branch/worktree collision exists, workspace policy is nonstandard, or the user requests an action beyond the stated delivery. Otherwise create the isolated local worktree and proceed. Explicit autopilot invocation for implementation authorizes scoped commits, branch push, and PR creation; it does not authorize merging, deployment, or closing. Local worktree and branch cleanup is pre-authorized only after verified merge and only when every cleanup safeguard passes.

## Output

Report the worktree path, local branch, base branch, and verification result. For later handoffs, state whether the PR was requested, created, or is awaiting authorization, plus its URL/status when verified and the next safe action.

## Best Size

Use for one feature branch and its ordinary PR lifecycle. For stacked features, concurrent dependent work, or sustained multi-PR runs, coordinate the broader workflow through the relevant playbook rather than multiplying implicit branches.

## Speed

Inspect only the Git and project guidance needed to choose the base and worktree location. Use `<repo-parent>/<repo-name>.worktrees/<feature-name>` unless project guidance specifies otherwise. Avoid rechecking unrelated branches or remotes; verify the created worktree once before implementation.

## Edge

If a task starts in an existing worktree, confirm it is the intended isolated branch before reuse. If the user asks to create a PR and see it through closure, distinguish merge from unmerged closure and obtain explicit authorization for either; routine standalone PR follow-up ends at a merge-ready handoff. For Autopilot, use the handoff in `/stage-deploy`. A closed-but-unmerged PR does not meet the cleanup condition. If the worktree is dirty, active, shared, or merge state is uncertain, preserve it and report the blocker rather than cleaning up.
