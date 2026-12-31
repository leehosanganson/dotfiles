# Evaluation harness

Scores agent setups on tiered coding tasks and records every run in Langfuse as an experiment run with scores. It answers three questions per runtime and configuration (arm): does the work come out right, does the setup delegate when it should and not when it should not, and what does each correct result cost.

This folder holds only the runtime-neutral core. Each runtime brings its own adapter (see [Adapters](#adapters)).

## Layout

- `cli.ts` is the entry point. Run it with Node 24 or later, which runs TypeScript directly by removing the types; there is no build step.
- `cases/` holds one module per task. Local files are the source of truth; `sync` copies them, minus the reference solutions, into the Langfuse dataset `dev-system`.
- `lib/types.ts` defines the shared shapes: `Case`, `Adapter`, `RunResult`, and the stored records.
- `lib/grade.ts` grades a finished checkout: hidden tests and the workspace's own tests must pass for edits. It also checks allowed paths, a new test that fails on the original code, and answer patterns for read-only tasks. Delegation is graded separately and never changes `pass`.
- `lib/adapters.ts` finds and loads runtime adapters, and holds the built-in `fake` runtime, which applies the reference solution at no cost to test the plumbing.
- `lib/cases.ts` loads the cases and computes each case version; `lib/check.ts` checks them offline.
- `lib/experiment.ts` runs one Langfuse experiment per trial and attaches item and run scores; `lib/scores.ts` computes the run summaries.
- `lib/langfuse.ts` reads the Langfuse config and syncs the dataset.
- `lib/report.ts` prints a scorecard from Langfuse or from local copies.
- `lib/process.ts` and `lib/usage.ts` are helpers for adapters: launching a process with a timeout, and pricing token usage.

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

Prompts read like a teammate's message and never mention measurement or delegation; `check` rejects telltale words. Checkouts live under `$DEVWORK_ROOT/<date>-<random>/<project>/`.

## Adapters

An adapter connects one runtime to the harness. It is a file named `<runtime>.eval-adapter.mts`, kept next to that runtime's own configuration in this repository, whose default export is an `Adapter` (see `lib/types.ts`):

- `name`: the value passed to `--runtime`.
- `run(request)`: runs one prompt in the prepared checkout and returns a `RunResult` with status, final text, subagent roles, skills loaded, tool counts, token usage, cost, and duration. Subagent names are mapped to shared roles: `explorer`, `worker`, `planner`, `evaluator`.
- `version()` (optional): the runtime's version, recorded with every run.
- `sessionVars` (optional): environment variables that would attach a child process to the caller's own session. The harness removes the variables of every adapter before a run, so one runtime can drive the measurement of another.
- `langfuseConfig` (optional): the runtime's Langfuse config file, used when `DEVWORK_LANGFUSE_CONFIG` is not set.

The harness finds adapters with `git ls-files`, so only files in this repository load, including new files not yet committed but not ignored files. `DEVWORK_ADAPTERS` adds more paths, separated by colons; a path that does not exist is an error. Two adapters with the same name, or a file whose default export is not an adapter, stop the run with an error. Each adapter folder needs a `tsconfig.json` that extends this folder's `tsconfig.json`, so `npm run typecheck` checks it. Run `node cli.ts runtimes` to see what loaded.

## Use

```sh
npm install                      # once, in this folder
node cli.ts check                # offline: original code fails, reference passes
npm test                         # offline unit tests
npm run typecheck                # strict type check of the core and every adapter folder
DEVWORK_DEBUG=1 node cli.ts ...  # show the stack trace on errors
node cli.ts runtimes             # adapters found, with versions
node cli.ts sync                 # upsert cases into Langfuse
node cli.ts run --runtime fake --arm smoke
node cli.ts run --runtime NAME --arm baseline [--cases t2-bug,t3-multi] [--trials 3] [--concurrency 2] [--budget-usd 3] [--timeout-min 20]
node cli.ts report [--days 14] [--local]
```

Compare a change by running a new `--arm` against `baseline` with the same cases and at least 5 trials each; one trial per case is only a smoke test.

| Variable                  | Effect                                                                 |
| ------------------------- | ---------------------------------------------------------------------- |
| `DEVWORK_LANGFUSE_CONFIG` | Langfuse config file; otherwise the first adapter's config that exists |
| `DEVWORK_ADAPTERS`        | Extra adapter paths, separated by colons                               |
| `DEVWORK_ROOT`            | State folder for checkouts and results (`~/.local/state/devwork`)      |

The Langfuse config names a base URL and the files that hold the keys; the harness reads the key files and never prints them.

## Repeatability

Every run records what it needs to be compared later:

- `caseVersion`: a short hash of the case definition, including its reference solution. `sync` stores it on the dataset item, and `run` refuses to start when the Langfuse items differ from the local cases. The scorecard marks rows that mix case versions as not comparable.
- Run metadata: runtime, runtime version, arm, harness commit, Node version, and trial number. The commit gets `-dirty` when this folder or an adapter's folder has uncommitted changes; changes elsewhere in the repository do not count.
- A local copy of every result in `$DEVWORK_ROOT/results/`, read by `report --local`.

Change a case only on purpose: any edit gives it a new version, so older results for it no longer compare.

## Scores

Item scores: `pass`, `tests_pass`, `own_tests_pass`, `scope_ok`, `status` (done, error, timeout), `subagents`, `workers`, `skills_loaded`, `delegation_ok`, `over_delegation`, `cost_usd`, `duration_s`, `tokens_total`. Run scores: `pass_rate` (with a Wilson 95% interval in the comment), `cost_per_pass`, `mean_duration_s`, `delegation_ok_rate`.

`cost_usd` is the API-equivalent price as each adapter reports it. Flat-rate models are priced at list price for comparison; the comment shows that share. Runs that did not finish score `pass` 0 with `status` set, so infrastructure failures stay visible apart from wrong answers.
