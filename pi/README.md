# Pi configuration

## Where to change settings

Start with [`settings.json`](.pi/agent/settings.json). It groups Pi preferences, model defaults, tools and packages, and extension settings. The `$schema` entry enables validation and completion for core settings in compatible editors; the table below identifies which extensions own the other keys.

`<agent-dir>` defaults to `~/.pi/agent` and can be set with `PI_CODING_AGENT_DIR`. Pi merges supported settings from a trusted project's `.pi/settings.json` over user settings. Extensions that read their own files follow their own rules. Run `/reload` after editing `settings.json`.

| What you want to change                                                | Where to change it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Theme, thinking display, and project trust                             | `theme`, `hideThinkingBlock`, and `defaultProjectTrust` in `<agent-dir>/settings.json`. Trust is user-only; `ask` prompts when no trust decision is saved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Startup model and thinking, model cycling, tool defaults, package list | `<agent-dir>/settings.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Model and provider definitions                                         | `<agent-dir>/models.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Response style                                                         | `outputStyle` in `settings.json`; Markdown in `<agent-dir>/output-styles/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Status footer                                                          | `/powerline` for toggles and presets; `powerline` in `<agent-dir>/settings.json` for more options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Subagent availability, models, and effort                              | `subagents` in `<agent-dir>/settings.json`; see [subagent policy](subagents.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| System One decision provider                                           | `/so config` or `<agent-dir>/pi-system-one.json`; `/so status` shows the current mode                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Language servers and web access                                        | `<agent-dir>/lsp.json` and `<agent-dir>/web-search.json`, respectively                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Langfuse tracing                                                       | The pinned `git:github.com/leehosanganson/pi-observability-plugin` fork in `packages`, for the trace name template ([upstream PR](https://github.com/langfuse/pi-observability-plugin/pull/61)) and key files in `langfuse.json`; return to `npm:@langfuse/pi-observability-plugin` once both are released. [`<agent-dir>/langfuse.json`](.pi/agent/langfuse.json) names the sops-nix key files and sets the trace name and `mediaUploadEnabled: false` (clients cannot reach the cluster-internal media storage), so no shell environment variables are needed. `LANGFUSE_TRACING_ENABLED=false pi` turns it off for one run. |
| Session focus, todo display, and automatic continuation                | `/goal`, `/todos`, `/todo-continue`, `/auto-continue`; these do not edit `settings.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Bring-up on a new machine or sandbox

Requirements:

- pi-coding-agent 1.6.1, the version this configuration is tested with, and Node.js 22.19 or later (pi's own requirement). `pi/bootstrap.sh` checks both.
- The `pi/` and `ai/` trees from one checkout, with `ai/` beside `pi/`. The checkout can live anywhere: the agent-directory links are relative, and the System One package is reached through the link `pi/.pi/agent/system-one`.
- Network for the first run. pi installs the packages listed in `settings.json`, which are pinned to the versions this setup was tested with, into `~/.pi/agent/npm` and `~/.pi/agent/git`. A machine without network needs those two directories copied from a machine that has them.

Steps:

1. Run `bash pi/bootstrap.sh` from the checkout. It checks pi and Node, then links `~/.pi` to `pi/.pi`. It is idempotent and refuses to replace a different `~/.pi`. On a stow workstation, the existing stow link already matches, so it changes nothing.
2. Model access. The LiteLLM provider in `models.json` uses `LITELLM_API_KEY` when it is set, and otherwise reads `~/.config/sops-nix/secrets/litellm-pi-api-key`. Pi's models documentation lists environment interpolation only for `apiKey` and headers, so edit `providers.litellm.baseUrl` in `models.json` when your LiteLLM host differs. System One's decision provider in `pi-system-one.json` has its own `baseUrl`, and reads its key file on each call with no environment override, so create the key file even when `LITELLM_API_KEY` is set. The two files currently name different hosts (`litellm.homelab.leehosanganson.dev` and `litellm.leehosanganson.dev`); edit both. Startup and `pi --list-models` do not need a key; model calls fail until one is configured.
3. Optional tools. `gh` is used by the PR-watch extension and PR workflows. `nixd` and `yaml-language-server` are language servers in `lsp.json`; a missing binary affects only its own server. `web-search.json` points web search at a homelab SearXNG instance; elsewhere, search fails on network errors while HTTP fetch still works. Edit `searxngBaseUrl` or disable search there, and replace the homelab address in `ssrf.allowRanges`, which lets fetches reach that one private IP.
4. Verify. `node --test pi/tests/portability-smoke.test.mjs` copies the checkout to a scratch directory with a fresh HOME, runs the bootstrap, and checks `--version`, `--list-models`, and that System One and pi-subagents load over RPC. It needs no network or key, but it must run from a Git checkout; it refuses to copy anything else because the agent directory may hold credentials and sessions. It skips with a message when `pi` or the installed npm packages are not available, so start pi once (or run `pi install`) first; a skip means not verified, and `PI_REQUIRE_SMOKE=1` turns a skip into a failure for CI. Bootstrap warns when the two LiteLLM hosts differ or the System One key file is missing. Set `PI_BIN` to choose a binary.

## Shared guidance and Pi adapters

`ai/.config/ai/` owns harness-neutral roles, skills, output styles, and workflow policy. Pi loads these through the `AGENTS.md`, `agents`, `skills`, and `output-styles` links in its agent directory. Keep Pi tool names, settings, permissions, and runtime checks in `pi/`; adapters support shared policy rather than redefining delegation or delivery authorization.

Pi-only global instructions belong in [`APPEND_SYSTEM.md`](.pi/agent/APPEND_SYSTEM.md), including the preference for `ask_user_question`. Run `/reload` after changing these instructions. A trusted project's `.pi/APPEND_SYSTEM.md` replaces the global append file rather than combining with it.

## Session goals

- `/goal <text>` sets or replaces the session's focus.
- `/goal` shows the current focus.
- `/goal clear` removes the focus for future requests. It does not erase session history.
- If the session has no goal and `/goal clear` was not used, the plugin asks the current model in the background to summarize the first user request as a concise goal and saves it for the session. This does not delay the request. The model is asked for an outcome tied to the request, not a reply or a clarification question. If the request has no clear outcome (such as "retry" without context), the model can decline to suggest a goal. Failed completions, questions, multiline replies, and suggestions longer than 12 words leave the goal unset; a later request can try again. These checks do not prove that every accepted suggestion is relevant.
- The current goal is always shown in the statusline. `/goal clear` keeps automatic generation disabled for that session.

The goal is background context for each model request. Your current request takes priority. Setting a goal does not send a message or start a turn. `/auto-continue` controls continuation after compaction independently of the goal.

Focus survives compaction and reopening a saved session. `/tree` does not roll it back, and a fork does not inherit it. Pi does not save a new session to disk until it has a chat message.

In an older session, Pi uses only the text of the latest legacy goal if it was pending, active, or blocked. If it was completed or stopped, Pi does not use it or look for an earlier goal.

### Run the goal tests

From the repository root, with a compatible built Pi package and Node.js (Pi 1.3.0 requires Node.js 22.19 or later):

```sh
node --test pi/tests/goal.test.mjs
```

The tests try to find the package from `pi` on `PATH`. If that fails, or if you want to test against a specific build, set `PI_PACKAGE_DIR` to the **package root**, not the executable or `dist` directory. The package root must contain `dist/core/extensions/loader.js` and `dist/core/session-manager.js` and have its runtime dependencies available.

```sh
PI_PACKAGE_DIR=/path/to/pi-package node --test pi/tests/goal.test.mjs
```

These tests use Pi's extension loader and session manager. They do not call a model or run the interactive UI.

## Autopilot lifecycle evaluation

Run these cases from an interactive terminal with your normal Pi configuration, including System One and `pi-subagents`. Each case starts Pi with one request in a disposable local Git repository. Let Pi work without nudges. Exit once work and any child runs have settled to see the score.

```sh
node pi/tests/autopilot-harness.mjs run bug
node pi/tests/autopilot-harness.mjs run feature
node pi/tests/autopilot-harness.mjs run plan-only
node pi/tests/autopilot-harness.mjs run cart
```

`cart` is the harder case: a change across two modules, an explorer that must finish before Build, a worker for the README, and an evaluator review.

For automated runs, use `node pi/tests/autopilot-harness.mjs run-rpc CASE [--force-skill]`. RPC runs retain protocol events and stderr, wait for matching background-subagent completion notices, and stop after ten minutes. They use your normal configured model and consume quota. A provider outage or timeout is not a passing lifecycle result.

Neither `/autopilot` nor `/autopilot-local` is registered as a command or appears in slash autocomplete. Use `/skill:autopilot` to load the skill explicitly. Shared guidance routes substantive work; ordinary edits do not automatically activate a lifecycle. Loading Autopilot activates Pi's stage-entry checks. Recognized delivery commands also activate them as a safety backstop. Activation and skill loading do not authorize commits, publishing, merging, or deployment; the shared authorization policy and user request determine scope.

After activation, the adapter checks applicable guidance for direct edits, delegation, and common Git delivery commands. It does not require a contributor launch for every edit: the shared workflow determines when delegation is useful. Questions and read-only tools remain unblocked. Child sessions with `PI_SUBAGENT_CHILD=1` do not auto-activate on delivery; if they load Autopilot explicitly, its stage checks still apply. These checks track guidance reads, not completed stages or permission grants.

There is no command-based contributor-gate exception. Run `/reload` or restart Pi to load the updated extension.

A missing-stage-guidance block is a recoverable prerequisite, not a failed contributor launch. The agent reads the exact skill path named by the gate, establishes the applicable stage evidence, then continues the authorized action in the same turn. It loads further missing guidance separately rather than ending the task or repeating an unchanged call. The blocked action did not run and does not count as a contributor launch. Actual contributor launch/runtime failures and failed reviews still require concrete error reporting, not bypasses. Recovery grants no extra approval.

The extension records actual Node test output, including nested calls, for grading. These are partial guardrails, not a shell security boundary or proof that stage outcomes are complete. The stage-entry checks do not cover arbitrary shell mutations or all workflow internals. Arbitrary shell programs, workflow internals, skill reads through other tools, and all possible prompts are not fully enforced. The grader remains the acceptance check; do not claim full SDLC compliance from loaded skills alone.

Repeat the same case with `--force-skill` to separate skill discovery from follow-through once Autopilot is loaded. The grader checks recorded skill loads and their order, worker and evaluator results, main-agent tests, and the local commit. It runs separate behavior assertions against the fixture. The grader requires a successful Node fixture-test summary, worker integration before verification, an explicit successful evaluator Outcome after tests, and no recorded direct file edits between review and commit. It rejects missing or incomplete review verdicts and direct plan-only mutation attempts. Shell analysis is deliberately limited; it does not prove absence of arbitrary shell side effects. A claim in the final reply is not evidence. Delivery is local only; the harness does not test pull requests, CI, or deployment.

Live runs consume model quota. The temporary repo is not a security sandbox. Grade only your own trusted fixture runs because grading executes their code. The launcher prints the retained run directory and the command to grade it again. Keep `parent.jsonl` and its `parent/` child-session directory together when retaining a run; the grader reads matching child traces from that tree, even after temporary async artifacts are removed. Older traces inside the recorded async directory are also supported. Missing or unreadable child traces do not count as evidence. Run the offline grader tests with `node --test pi/tests/autopilot-harness.test.mjs`.

Runs are kept under `~/.local/state/pi-autopilot/runs` (set `PI_AUTOPILOT_RUNS` to change it), because systemd-tmpfiles deletes old files in `/tmp`. Each `run.json` records a case version (a hash of the case, including its hidden checks) and a setup stamp: the pi and `pi-subagents` versions, the dotfiles commit, and a hash of uncommitted changes in the directories the agent config comes from. Live runs save `grade.json` at the end, and `summary` reads it, so later grader changes do not silently alter old scores. Running `grade <dir>` regrades deliberately and replaces `grade.json`; every grade is also kept as `grades/<grader version>.json`, so a regrade does not erase earlier results. Each grade records a grader version (a hash of the grader, the case file, and the Autopilot extension that records test receipts), and `summary` groups by it, so scores from different grader code never mix. A saved summary is a snapshot for the grader it names; rerun `summary` for current scores. A test run counts only when its output shows the test and failure counts; when the command redirects that output to a file inside the project, the Autopilot extension's test receipt keeps the file's contents for the grader. Piping through `tee` or `head` is fine; `|| true` is not. A review counts as fresh when no edit to a file in the final commit happened between the last passing test run and the evaluator's completion, and the commit counts only when no such edit happened after the evaluator. Shell commands count as edits too: a redirect, `sed -i`, `cp`, `rm`, or `tee` naming a committed file, and any `git checkout`/`restore`/`apply`/`reset`/`stash` or script file write. Scratch files such as review evidence do not count. Offline tests check that each case's hidden checks fail at baseline, pass with a reference solution, and reject plausible wrong implementations. The grader splits checks into outcome checks (the repository result) and process checks (the recorded lifecycle). A failed run whose parent or child trace ends on a provider or network error gets status `infra`, not `fail`; an error the agent recovered from does not excuse a later failure.

Compare runs with `node pi/tests/autopilot-harness.mjs summary RUN_DIR...`. It skips folders that never produced a session or have no saved `grade.json` (still running, or cut off by the timeout; run `grade` on one to include it), groups runs by case version and setup stamp, and prints the pass rate with a 95% Wilson interval, per-check pass counts, mean token use per model with the cache hit rate, and one line per run. A child session resumed under a new run ID is counted once. System One judge calls, which never appear as assistant messages, are counted from their `system-one-usage` session entries under `system-one/<model>`, where the model is the ID the judge reports (for example `system-one/typesafe/jev-1.14-20261014`); use that key in a price file. Infra runs are counted but left out of the pass rate. To add a cost estimate, set `PI_AUTOPILOT_PRICES` to a JSON file of per-token prices, such as `{"chatgpt/gpt-6-luna": {"input": 1e-7, "cacheRead": 1e-8, "output": 5e-7}}`. One or two runs per setup cannot separate two setups; use at least five paired runs before choosing a default model.

## Workflow recovery

Once active, the adapter blocks applicable edits and delivery until required guidance has been read. A new user request clears recorded guidance; custom continuation preserves it. The shared policy determines whether to delegate, and contributor launches are not a prerequisite imposed by this adapter.

If the model stops after a missing-guidance block, the guard requests one recovery turn per missing skill in that request. The model must load the guidance, reconcile existing stage evidence, and retry the next authorized action. Reading a skill does not complete a stage or unlock other gates. Repeated blocks for the same missing skill cannot create a recovery loop. A successful retry clears the pending recovery. Errors, user dialogs, an explicit todo pause, and a new user request cancel it. Actual failed launches do not receive this guidance-recovery turn. This is a bounded safety net, not a guarantee of uninterrupted work or permission to bypass review or approval. Run `/reload` in an existing session to load the updated guard.

Run the loader-level regression checks with `node --test pi/tests/autopilot-recovery.test.mjs`.

## To-do lists

The session `todo` tool lets the agent add, list, resume, reconcile, complete, reopen, deprecate, and clear tasks. Deprecated tasks can include a reason and stay in the session history, but they do not count as open work. The minimal Powerline status shows the number of open tasks.

`/todos` switches between the full task list and the open-only list. Completed and deprecated tasks are hidden in the open-only view; the status line itself is display-only and does not have click actions.

Before writing execution todos, the agent gathers relevant code, tests, constraints, dependencies, and file ownership. For multi-branch work, each branch or PR gets one outcome todo naming its worktree, dependencies, bounded contributor assignments, and authorized delivery gate. Independent branch slices run in parallel with isolated writers. Tests, independent review, CI, and authorized merge are acceptance criteria of that branch todo, not disconnected activity todos. The main agent owns lifecycle sequencing, integration, the merge queue, and final verification; contributors support bounded slices rather than whole stages. Dependent branches stay ordered, and a todo never grants merge permission.

When continuous integration (CI) is pending, the agent delegates a bounded watcher for the branch's exact commit and advances other independent ready work. The watcher returns pass/fail, failure logs, or a bounded timeout through its completion notice. The main agent does not poll the watcher or treat pending CI as a user blocker. The watcher belongs to the branch outcome todo. Before any authorized merge, the main agent confirms that CI and review apply to the current commit. If no independent work is ready, it yields for the completion notice.

Todo results show active IDs separately from other open, unselected IDs. The agent can use `reconcile` with specific open `ids` to add still-authorized old tasks to the current scope, or `ids: []` with a `reason` when none apply. Reconciliation does not remove already selected tasks, change task status, or grant approval. Scope metadata is advisory on session restoration; it never automatically resumes work.

If a request attaches work while older open tasks remain unselected, Pi can send one scope-reconciliation reminder before settling. Merely listing tasks does not trigger it. Explicit reconciliation suppresses the scope reminder; selecting all old tasks with `resume` also leaves nothing to reconcile. The reminder does not attach old tasks and shares the existing three-reminder budget. Pauses, cancellation, dialogs, pending messages, and `/todo-continue off` retain their stopping behavior.

When an interactive request ends normally with selected, authorized todos still open, Pi gives the model another turn to take the next authorized step. There are at most three reminders per request. After the first reminder, completing a tracked todo, a successful edit/write or test/check command, or a subagent completion notice can earn another reminder. Adding tasks, reading files, or describing the next step does not count. This progress credit is not proof of correctness or completion.

The selected scope and reminder budget survive compaction-generated continuation and custom `subagent-notify` or `subagent_control_notice` wake-ups. A retained-scope message lists only those open tasks so stale summary text does not replace the task list. Unrelated requests do not inherit old tasks. On a follow-up user request in the interactive UI, the agent can call `resume` with specific open IDs still authorized and in scope, without toggling task status or resetting credit. Invalid selections and closed tasks are rejected together. Restoring a session does not automatically resume old work.

For a real blocker or required user decision, the agent calls `todo` with `action: "pause"` and a concrete `reason`. This clears continuation scope without closing tasks; resumption requires a new interactive request. Interruptions, errors, and user dialogs also clear scope. A successfully answered `ask_user_question` restores the same active request and its existing reminder budget, so selecting a task lets the agent resume its specific open IDs without asking for a repeated direct message. Restoration requires a matching tool-call result with explicit non-cancelled answers; closing a dialog alone, cancellation, errors, a new request, or an explicit pause do not restore it. The answer does not automatically select todos or grant approval for other actions. A native-wake background wait is temporary, not a pause: the completion notice retains authorized scope so the agent can continue. None of these mechanisms grants approval or authorizes polling. Requests that do not track work with todos are unaffected.

This check is on by default. Run `/todo-continue` to check its status, or `/todo-continue off` to disable it for the current session. The separate `/auto-continue` command still controls continuation after context compaction. Run `/reload` to pick up the updated extension in an open Pi session.

## Background subagents

Pi uses pinned `pi-subagents` workers with Jev risk and model routing. See [subagents.md](subagents.md) for the routing policy, planner handoff, and LiteLLM quota-fallback limits.

## Output styles

The `outputStyle` setting selects an optional Markdown output style by filename. A trusted project's `.pi/settings.json` can override the user selection, but Pi always looks for the selected file in `<agent-dir>/output-styles/`.

For example, add this to `<agent-dir>/settings.json`:

```json
{
  "outputStyle": "concise.md"
}
```

Then create `<agent-dir>/output-styles/concise.md`. Edits to that Markdown file apply on the next request. If you change the selected filename in `settings.json`, run `/reload`. Omitting `outputStyle` leaves the prompt unchanged. Only a plain `.md` filename is accepted; paths and symlinks resolving outside `output-styles` are rejected. A missing or invalid style produces a throttled warning and does not replace the existing prompt.
