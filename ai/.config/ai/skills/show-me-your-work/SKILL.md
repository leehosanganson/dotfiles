---
name: show-me-your-work
description: Keep a reviewable decision trail for long, multi-phase, unattended, or review-later work as an append-only TSV with one row per decision. Not for ordinary bounded tasks.
---

## When

Use for multi-phase work, sustained or unattended runs, multi-PR plans, and work the user will review after stepping away. Other skills and playbooks route their decision trail here instead of inventing one; reference this skill and let it own the format. Skip ordinary bounded tasks.

## Strict

- Keep one canonical log per effort: `decisions.tsv` in the work directory, or `.audit/<task-slug>.tsv` when several efforts share a directory.
- The log is a local working artifact by default. Keep `decisions.tsv` and `.audit/` (which also holds resume notes) out of version control with the repository's local exclude file (for Git, `.git/info/exclude`), not by editing a tracked ignore file. Excluded files do not show as uncommitted changes, so worktree cleanup must archive them first (see `Playbook: worktree-cleanup`). Commit it only when the work is ambitious enough that a reviewer needs the trail to trust the result, or the user asks.
- Append-only. Correct a wrong row by appending a row that supersedes it; never edit or delete history.
- Cells are single-line. Evidence is a pointer (commit, PR, `file:line`, artifact or log path, agent id), never prose.
- Do not log secrets, credentials, or private chain-of-thought.

## Format

Columns, tab-separated, header row first: `ts`, `phase`, `decision`, `why`, `evidence`, `result`.

- `ts`: ISO 8601 UTC timestamp.
- `phase`: the phase, workstream, or plan item id. Reserved values are `start`, `agent`, and `pause`.
- `decision`: what was chosen or done, one plain line.
- `why`: the reason in plain words.
- `evidence`: a pointer that proves it.
- `result`: the outcome or predicate state, such as `tests green`, `reverted`, `VERIFIED`, `NOT VERIFIED`, `INCONCLUSIVE`, `blocked`, or `open`.

Append rows with this skill's `scripts/log.sh` helper, which stamps `ts`, writes the header on first use, strips tabs and newlines from cells, and neutralizes cells that spreadsheet tools would treat as formulas:

```bash
bash <this skill's directory>/scripts/log.sh <logfile> <phase> <decision> <why> <evidence> <result>
```

## Steps

1. **Start or join the log.** Before the first row, read the log's last rows. If another run wrote rows since this run last did, or this run is new to an existing log, append a `start` row whose `decision` names the `ts` range of rows this run did not write and whose `evidence` identifies this run (session or agent id when available).
2. **Log decision points, not every action.** Record the done predicate when it is set, a fork chosen, each verified unit with its check result, a pivot or revert with its trigger, a blocker, and a gate fixed. For loop runs, write one row per iteration.
3. **Register contributors.** When the coordinator starts a contributor for a long or unattended run, append an `agent` row: `decision` names the role, task, and branch or worktree; `evidence` is the contributor id; `result` is `running, stuck after <duration>`, where the duration comes from past runs of similar work. Append another `agent` row when it finishes, fails, or is replaced. A later coordinator uses these rows to find and probe contributors.
4. **Pause rows.** On a pause, append a `pause` row whose `evidence` points to the resume note and whose `result` names the next safe step.
5. **Audit before handing back.** Walk this run's rows against what actually happened: every row maps to a real decision or action, every evidence pointer resolves and shows what the row claims, and every fork, pivot, or abandoned approach that shaped the work has a row. Fix gaps or wrong rows by appending superseding rows.
6. **Independent review for committed or unattended trails.** When the trail will be committed or the run was unattended, have an independent read-only reviewer, preferably on a different model family than the one that did the work (for example, a `--read-only` run through `/delegate-to-pi` when pi uses another family), read the trail and flag weak evidence, unproven verification claims, risky choices, and gaps. Skip this for short attended runs to save cost.

## Asks You?

Ask before committing a trail the user did not request, or before writing the log outside the work directory, except the archive copy made during authorized worktree cleanup.

## Output

End the run's reply with an **Attention** section listing rows or moments that deserve the user's scrutiny, with who reviewed the trail (or `self-audited`). `No flags` is a valid value. Render the log for reading with `column -s$'\t' -t <logfile>`.

## Best Size

Long-running or consequential work. Skip ordinary bounded tasks.

## Speed

Append only material state changes. Prefer evidence produced by committed scripts and checks over hand-made one-offs.

## Edge

A decision log does not authorize continuing past an approval gate, and a logged plan is not a grant of permission.
