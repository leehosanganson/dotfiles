# Claude Code adapters

Runtime-specific wiring for the shared stack in `ai/.config/ai`. Shared skills stay vendor-neutral; anything that names Claude Code features lives here.

## Supervisor check

`Playbook: supervisor-check` needs a wake mechanism. In Claude Code:

- **Local runs (plan files and trails on this machine):** in the session that owns the run, start a loop that repeats the check, for example `/loop 30m Follow Playbook: supervisor-check for docs/plans/<run>.md`. Omit the interval to let the session pace itself. The loop stops when the playbook says to stop the schedule, or when you stop it.
- **Runs whose plan and trail are pushed:** `/schedule` creates a cloud scheduled task with the same prompt. A cloud agent sees only what is pushed, so it cannot pick up local-only trails, and it inherits no local permissions. Nobody is watching a cloud tick, so only the playbook's gates and the run's recorded authorization stop it: start one only for a run whose merge gate and scope are written down.

Unattended `claude -p` from cron is not provided: headless runs cannot ask for approvals, so any gated step would silently fail rather than stop for you.

## Evals

`evals/` holds the Claude Code adapter for `Playbook: eval`; see `evals/README.md`.
