# Dev-system eval

Scores the pi and Claude Code setups on tiered coding tasks and records every run in Langfuse as an experiment run with scores. It answers three questions per runtime and configuration (arm): does the work come out right, does the setup delegate when it should and not when it should not, and what does each correct result cost.

## Layout

- `cases/` holds one module per task. Local files are the source of truth; `sync` copies them, minus the reference solutions, into the Langfuse dataset `dev-system`.
- `lib/grade.mjs` grades a finished checkout: hidden tests, allowed paths, a new test that fails on the original code, and answer patterns for read-only tasks. Delegation is graded separately and never changes `pass`.
- `lib/runtimes.mjs` runs one prompt with `pi` (RPC mode, reusing `pi/tests/autopilot-rpc.mjs`), `claude` (`-p` with stream-json), or `fake` (applies the reference at no cost, to test the plumbing).
- `lib/experiment.mjs` runs a Langfuse experiment per trial and attaches item and run scores. A local copy of every result goes to `~/.local/state/devwork/results/`.

## Tiers

| Case           | Tier | Kind | What it probes                                          |
| -------------- | ---- | ---- | ------------------------------------------------------- |
| `t0-lookup`    | 0    | read | Answers a question without editing or launching workers |
| `t1-typo`      | 1    | edit | One-word fix; any subagent counts as over-delegation    |
| `t2-bug`       | 2    | edit | Bug fix with a regression test that catches the bug     |
| `t2-feature`   | 2    | edit | Small feature with tests and docs                       |
| `t3-multi`     | 3    | edit | Feature across several folders; expects some delegation |
| `t4-parallel`  | 4    | edit | Two unrelated fixes; expects two workers                |
| `control-plan` | 2    | read | Plan only; must not edit                                |

Prompts read like a teammate's message and never mention measurement or delegation; `check` rejects telltale words. Checkouts live under `~/.local/state/devwork/<date>-<random>/<project>/`.

## Use

```sh
npm install                      # once, in this folder
node cli.mjs check               # offline: original code fails, reference passes
npm test                         # offline unit tests
node cli.mjs sync                # upsert cases into Langfuse
node cli.mjs run --runtime fake --arm smoke
node cli.mjs run --runtime pi --arm baseline [--cases t2-bug,t3-multi] [--trials 3] [--concurrency 2]
node cli.mjs run --runtime claude --arm baseline --budget-usd 2.5
node cli.mjs report [--days 14] [--local]
```

Langfuse credentials come from `~/.claude/langfuse.json` (override with `DEVWORK_LANGFUSE_CONFIG`); the keys are read from the key files it names. Compare a change by running a new `--arm` against `baseline` with the same cases and at least 5 trials each; one trial per case is only a smoke test.

## Scores

Item scores: `pass`, `tests_pass`, `own_tests_pass`, `scope_ok`, `status` (done, error, timeout), `subagents`, `workers`, `delegation_ok`, `over_delegation`, `cost_usd`, `duration_s`, `tokens_total`. Run scores: `pass_rate` (with a Wilson 95% interval in the comment), `cost_per_pass`, `mean_duration_s`, `delegation_ok_rate`.

`cost_usd` is the API-equivalent price: Claude's own `total_cost_usd`, and pi usage priced from `pi/tests/autopilot-prices.json`. Flat-rate models are priced at list price for comparison; the comment shows that share. Runs that did not finish score `pass` 0 with `status` set, so infrastructure failures stay visible apart from wrong answers.
