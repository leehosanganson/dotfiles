# Pause safely

**Trigger:** The user asks to pause, context is about to be compacted, or the session is going offline during substantive in-flight work. "Keep going" or "don't stop" is not a pause.

Leave a checkpoint a cold-start agent, in any harness, can resume from.

1. Stop at a safe boundary: finish the current atomic step or back it out. Start nothing new.
2. Invoke `/principle-safe-concurrency` to list background processes and contributors. Stop or record each one; leave none unmanaged. Record any pending publish, merge, or deploy as an open gate; do not perform it to pause.
3. Make the work durable. When commits are authorized for the task, commit uncommitted edits as one local `wip:` checkpoint on the task branch, noting a broken tree in one line of the body. A checkpoint is not a verified commit: squash or amend it into verified work before any push or PR. Otherwise leave the edits in the task worktree and list them. Do not push unless the task already publishes this branch.
4. Update the plan file from `Playbook: multi-phase-plan`, if one exists: item states, ticked boxes with evidence, and blockers.
5. Write the resume note: intent, done predicate, progress and what is verified, current state (branch, worktree, head, open gates, live contributors), the exact next safe step, key files, and gotchas. Put it in the task worktree next to the trail (for example `.audit/<task-slug>.resume.md`, kept out of version control like the trail), or inline in the reply for a short session. Point to the plan file and trail instead of duplicating them.
6. If a `/show-me-your-work` trail exists, append a `pause` row pointing to the resume note.

Do not continue speculatively after the pause request. Do not claim transient state persists unless it is recorded on disk.

**Reply:** where the work stopped, what is on disk (paths, not diffs), commits made and whether the tree is clean, open gates, and the first action on resume. This is a pause, not a final report.
