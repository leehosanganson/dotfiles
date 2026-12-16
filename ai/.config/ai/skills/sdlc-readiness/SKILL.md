---
name: sdlc-readiness
description: >-
  Audit, read-only, how well a codebase is set up for agents to develop it
  automatically, across seven pillars: codebase shape, static analysis,
  testing, formal methods, runtime checks, feedback loop, and agent judgement.
  Gives each pillar a maturity score with file evidence and a ranked list of
  the highest-leverage fixes. Use when the user asks whether a repo is
  agent-ready, where automated development will break, or what to invest in
  first. Don't use to review a diff (use /code-review), to fix the gaps
  (plan them with /plan), or to explain how the code works (use /how).
---

## When

Use when the user wants to know whether a repository, or one service in it, is ready for agent-driven development: agents that plan, change, verify, and ship code with little human help. Also use before a self-improvement run to find which guardrails are missing, or to compare a repo with an earlier audit. Do not use to review a change set (`/code-review`), to judge a single test suite's design (`/stage-test`), to implement the fixes (route them through `/autopilot` after the audit), or to answer a narrow question such as "do we have a linter?"; answer that directly.

## Strict

- Read-only. Do not edit files, install tools, change CI, or push. Running commands is allowed only when they are local, non-destructive, and documented by the repo (for example `make test`, `npm run lint`, a type check). Never run deploys, migrations, or anything that needs production credentials.
- Every score cites evidence: a file path, a config entry, a CI job, or command output. Without evidence, score the item as missing and say "not found", not "absent"; the search may have missed it.
- Score what is enforced, not what is written. A lint rule that CI does not run, or a test suite nobody can run locally, counts as partial at best.
- Judge fit, not fashion. Mark a practice not applicable when the project's risk does not justify it (for example TLA+ for a static site), and do not lower the score for it. Explain each N/A in one line.
- Do not invent numbers. If you did not time the test loop or measure coverage, say "not measured".

## Steps

1. **Fix the scope.** Identify the repo or subdirectory, its languages, its build tool, and what it ships (library, service, CLI, infrastructure, site). Note what failure costs: data loss, money, safety, or only inconvenience. This sets which pillars matter most.
2. **Gather evidence.** Read the build files, CI workflows, lint and type configs, test directories, agent rules (`AGENTS.md`, runtime-specific rule files, skills, prompts), and deploy config. Use [the checklist](references/checklist.md) for the signals per pillar and the commands that find them. For a large repo, fan out read-only explorers, one per group of pillars, and give each the checklist section it owns.
3. **Measure the loop.** When a documented fast check exists and is safe, run it once and record the wall time and result. Record whether it needs network, secrets, or a manual step.
4. **Score each pillar** from 0 to 3 using the scale in the checklist: 0 missing, 1 ad hoc, 2 present, 3 enforced and fast. Score each sub-item, then give the pillar the score that best fits its important items; do not average N/A items.
5. **Find the agent failure modes.** For each low score, state in one sentence how an agent will go wrong because of it, for example "two date helpers exist, so an agent will copy the deprecated one" or "no CI type check, so type errors ship".
6. **Rank the fixes.** List the top 5 to 10 improvements by leverage: how many future agent mistakes it prevents, divided by effort. Prefer cheap guardrails that turn judgement into a machine check (a lint rule, a CI gate, a boundary check) before expensive ones (formal proofs). Give each fix a size (S, M, L) and the first concrete step.
7. **Report.** Write the output below. Offer, do not start, the follow-up work.

## Asks You?

Ask only when the scope is unclear in a monorepo with many unrelated projects, or when a check you want to run needs secrets, network, or a long time (over about 5 minutes). Otherwise state the scope and proceed. Ask before turning findings into issues, PRs, or code changes.

## Output

- **Scope line:** what was audited, its stack, and its risk level.
- **Scorecard:** one row per pillar with score 0–3, a one-line verdict, and the key evidence paths. Include sub-item scores in a collapsed or second table when useful.
- **Measured loop:** the fast check command, wall time, pass or fail, and whether it is hermetic. Or "not measured" with the reason.
- **Agent failure modes:** the concrete ways agents will go wrong today, each tied to a pillar.
- **Ranked fixes:** top 5 to 10, each with leverage reason, size, and first step.
- **Not applicable:** items marked N/A with a one-line reason.
- **Limits:** what was not checked or could not be run.

## Best Size

One repository or one deployable service per audit. For a monorepo, audit the shared tooling once and then each project that has its own build and tests, or ask which project matters. For a single question about one pillar, answer from the checklist section for that pillar without a full report.

## Speed

Start with build files, CI config, and agent rule files; they answer most items fast. Search for signals before reading code in depth. Run at most one fast check command per language unless the user asks for more. Stop gathering evidence for a pillar once its score is clear. Use explorers only when the repo is too large to scan in a few searches.

## Edge

- **No CI at all:** score the feedback loop 0 and make a CI gate the first fix; still score the local tools, since they are what the CI gate will run.
- **Tools present but disabled or allow-listed to death** (for example a lint config with most rules off, `skip` on many tests, `any` everywhere): score by what is really enforced and list the escape hatches with counts.
- **Generated or vendored code:** exclude it from dead-code and shape findings; check that it is marked as generated so agents do not edit it.
- **Infrastructure or config-only repos** (Nix, Kubernetes, Terraform): map the pillars to their equivalents: schema validation and policy checks for static analysis, dry runs and `plan` diffs for tests, staged rollouts for runtime.
- **The checks fail when you run them:** record the failure as evidence. A red baseline is a top finding, because agents cannot tell their breakage from existing breakage.
- **An earlier audit exists:** compare scores per pillar and report what moved.
