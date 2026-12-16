# SDLC readiness checklist

Use the section for each pillar being scored. Signals are examples, not an exhaustive list; adapt them to the repo's stack.

## Scoring scale

- **0 missing:** no evidence found.
- **1 ad hoc:** exists in places, but is optional, inconsistent, or only run by hand.
- **2 present:** exists across the codebase and runs locally with one documented command.
- **3 enforced and fast:** runs in CI as a required gate, fails the build on violation, and gives an agent a clear message in seconds to a few minutes.
- **N/A:** the project's risk does not justify it. Give the reason.

## 1. Codebase shape — the right thing is the easy thing

Why it matters: agents copy what they see. A clean shape makes the correct change the obvious change.

| Item                              | Look for                                                                                                                         | Red flags                                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Type system strength              | Strict compiler flags (`strict`, `noImplicitAny`, `mypy --strict`, `#![deny(...)]`), typed languages                             | `any`, `# type: ignore`, `unsafe`, untyped dicts passed between modules; count them                  |
| Illegal states unrepresentable    | Sum types, enums, branded or newtype IDs, parse-don't-validate at boundaries                                                     | Many optional fields with rules like "if A then B", stringly-typed status fields, boolean flag pairs |
| Deep modules, clear boundaries    | Small public interfaces hiding real work; one owner per concept; package or module per domain                                    | Shallow pass-through layers, god files, circular imports, `utils`/`helpers` dumping grounds          |
| Codemods for repo-wide change     | AST-based tools in the repo or docs: `jscodeshift`, `ts-morph`, `comby`, `ast-grep`, `libcst`, `rerast`, OpenRewrite, `gofmt -r` | Past large changes made by regex find-and-replace; no recorded migration scripts                     |
| Dead code and legacy APIs removed | Deprecations with removal dates, migration guides, few `@deprecated` markers still in use                                        | Two or more ways to do the same thing; old and new APIs both called; commented-out code              |

## 2. Static analysis — catch problems before anything runs

| Item                               | Look for                                                                                                               | Red flags                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Type checking in CI                | `tsc --noEmit`, `mypy`, `pyright`, `cargo check`, `go vet` as a CI job                                                 | Type check only in the editor, or allowed to fail                 |
| Formatter                          | `prettier`, `black`/`ruff format`, `gofmt`, `rustfmt`, `nixfmt`, with a `--check` CI step                              | Style debates in review; no check mode in CI                      |
| Lint, including custom rules       | ESLint/Ruff/Clippy/golangci-lint configs; local rule plugins; `semgrep` or `ast-grep` rules for project patterns       | Only default rules; repeated review comments that no rule encodes |
| Architecture and import boundaries | `dependency-cruiser`, `eslint-plugin-boundaries`, `import-linter`, ArchUnit, Bazel visibility, Go `internal/`, Nx tags | Any module can import any other; layering only in docs            |
| Dependency rules                   | Lockfiles committed, allow-lists, `renovate`/`dependabot`, license and vulnerability scans                             | Unpinned versions, duplicate libraries for the same job           |
| Dead code and unused exports       | `knip`, `ts-prune`, `vulture`, `deadcode`, `cargo udeps`, `unused` lints                                               | Large unused-export reports, or no tool at all                    |

## 3. Testing — check behaviour on examples

Prefer tests that check behaviour through real boundaries. Many mock-heavy unit tests give agents false confidence.

| Item                                          | Look for                                                                                                                 | Red flags                                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Integration and end-to-end tests              | Tests against real databases (testcontainers), HTTP-level tests, Playwright or Cypress flows                             | Only unit tests with mocks of the thing under test             |
| Snapshot, expect, and golden tests            | `insta`, Jest snapshots, `expect`-style inline snapshots, golden files with an update command                            | Snapshots nobody reviews; no documented update command         |
| Property-based testing and fuzzing            | Hypothesis, fast-check, proptest, QuickCheck, `go test -fuzz`, cargo-fuzz, OSS-Fuzz                                      | Parsers, serializers, or math with only hand-picked examples   |
| Model-based, differential, and contract tests | State-machine tests, comparing against a reference or old implementation, Pact or schema contract tests between services | Services that change APIs without a consumer check             |
| Mutation testing                              | Stryker, mutmut, cargo-mutants, PIT, run on critical modules                                                             | High line coverage claimed as proof of test quality            |
| Test health                                   | Few skipped or flaky tests, quarantine process, deterministic seeds                                                      | Many `skip`/`xfail`/`.only`, retries hiding flakes; count them |

## 4. Formal methods — prove behaviour on all inputs

Usually N/A unless the project has concurrency, distributed protocols, money, security, or safety risk. Score only what the risk justifies.

| Item                     | Look for                                                                                                      | Red flags (only when risk is high)                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Model checking           | TLA+/PlusCal specs, Alloy, P, with a checked config                                                           | Hand-rolled consensus, locking, or retry protocols with no model      |
| Proof assistants and SMT | Lean, Coq, Isabelle, Dafny, Verus, Kani, Z3 or CVC5 used in checks                                            | Critical arithmetic or access rules with no proof or exhaustive check |
| Design by contract       | Pre/postconditions (`icontract`, `deal`, Ada/SPARK, Kotlin `require`, Eiffel-style asserts), checked in tests | Invariants written only in comments                                   |

## 5. Runtime — check what actually happens in production

| Item                                         | Look for                                                                                                      | Red flags                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Runtime verification, assertions, invariants | Assertions left on in production for key invariants, invariant checkers, schema validation at boundaries      | Silent fallbacks, swallowed exceptions, `catch {}`                              |
| Deterministic simulation testing             | Injectable clock, randomness, network, and disk; simulators (FoundationDB-style, Antithesis, madsim, turmoil) | Global time and random calls; timing-dependent tests                            |
| Observability and tracing                    | Structured logs, metrics, OpenTelemetry traces, dashboards and alerts in code, logs an agent can query        | `print` debugging, no correlation IDs, no way for an agent to read prod signals |
| Feature flags                                | Flag system with ownership and cleanup, flags testable in both states                                         | Flags that never get removed; no kill switch for risky paths                    |
| Canary and progressive releases              | Canary, blue-green, or staged rollout with automatic rollback on metrics                                      | All-at-once deploys; manual rollback only                                       |

## 6. Feedback loop — what makes all of the above usable by agents

| Item                             | Look for                                                                                                                                 | Red flags                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| CI gates                         | Required checks on the default branch, branch protection, merge queue                                                                    | Checks that can fail and still merge; red main branch                        |
| Hermetic and reproducible builds | Nix, Bazel, Docker builds with pinned bases, lockfiles, devcontainers, pinned tool versions (`.tool-versions`, `mise`, `rust-toolchain`) | "Works on my machine", tools from the global PATH, network calls in tests    |
| Sandboxed environments           | Devcontainer, Nix shell, ephemeral preview environments, local stack via compose, seeded test data                                       | Tests need shared staging or real secrets                                    |
| Fast test loop                   | One documented command; can run one test or the affected tests; measured wall time                                                       | Full suite only; over 10 minutes for the inner loop; no watch or filter mode |
| Clear failure output             | Errors name the file, line, and fix; machine-readable reports (JUnit, SARIF)                                                             | Wall-of-log failures; failures only visible in a web UI                      |
| Evals                            | For AI features or agent tooling: eval suites with fixed datasets and pass thresholds in CI                                              | Prompt or model changes shipped without an eval                              |
| Clean baseline                   | Current default branch passes all checks                                                                                                 | Pre-existing failures; agents cannot tell their breakage from old breakage   |

## 7. Agent judgement — rules, skills, prompts, code review

| Item                       | Look for                                                                                                                   | Red flags                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Rules files                | `AGENTS.md`, runtime-specific rule files, `CONTRIBUTING.md` with commands, conventions, and no-go zones; short and current | Missing, stale commands, or long prose that contradicts the code                        |
| Skills and playbooks       | Repo-specific skills or scripts for recurring tasks (release, migration, adding an endpoint)                               | Same multi-step task explained by hand in every PR                                      |
| Prompts and task templates | Issue and PR templates with acceptance criteria; plan templates                                                            | Tasks with no definition of done                                                        |
| Code review                | Required human or automated review, `CODEOWNERS`, review bots with project rules                                           | Self-merge without review; reviewers repeat the same comment (it should be a lint rule) |
| Encoded corrections        | Past review feedback turned into rules, tests, or checks                                                                   | The same mistake fixed many times in history                                            |

## Useful search commands

Adapt to the repo; prefer the repo's own scripts first.

- Build and CI entry points: `ls Makefile justfile package.json pyproject.toml Cargo.toml go.mod flake.nix .github/workflows .gitlab-ci.yml`
- Escape-hatch counts: `rg -c 'any\b|as any|@ts-ignore|type: ignore|noqa|eslint-disable|#\[allow' --stats`
- Skipped tests: `rg -c '\.skip\(|\.only\(|@pytest\.mark\.skip|xfail|#\[ignore\]|t\.Skip\('`
- Property, fuzz, and mutation tools: `rg -l 'hypothesis|fast-check|proptest|quickcheck|fuzz|stryker|mutmut|cargo-mutants'`
- Boundary tools: `rg -l 'dependency-cruiser|eslint-plugin-boundaries|import-linter|archunit|knip|ts-prune|vulture'`
- Formal methods: `fd -e tla -e als -e lean -e dfy` and `rg -l 'z3|kani|verus|icontract|deal\b'`
- Runtime: `rg -l 'opentelemetry|tracing::|structlog|launchdarkly|unleash|flagd|openfeature|canary|argo-rollouts|flagger'`
- Agent rules: `ls AGENTS.md CONTRIBUTING.md CODEOWNERS .github/pull_request_template.md`
