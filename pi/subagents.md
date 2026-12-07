# Background subagents

Pi uses `pi-subagents@0.90.0` for detached background workers. The parent session keeps the selected main model, remains in charge of Autopilot, and receives worker completion reports without waiting for each child.

## Model priority

| Where               | Order or selection rule                                                                                                                                                                                                                                                                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main session        | Explicit `--model` first. A resumed session normally restores its saved model. For a new session, Pi prefers the saved default if it is in scope, otherwise the first available scoped model. Without a resolved scope, Pi tries the saved default and then its built-in selection. The configured default is `litellm/chatgpt/gpt-6.1-sol` at medium thinking. |
| Ordinary child      | Uses the model requested by the caller or the package defaults, within the configured child model scope.                                                                                                                                                                                                                                                        |
| Planning-only child | Explicitly select the read-only planner and a model within the configured child scope.                                                                                                                                                                                                                                                                          |
| Advisory judge      | System One uses its configured decision provider. It does not select or rewrite child models.                                                                                                                                                                                                                                                                   |

`enabledModels` controls the main session's model scope and cycle. `subagents.modelScope.allow` permits child models but does not rank them or limit their thinking levels. Keep the models in `subagents.modelEffort` inside that scope.

The checked-in `subagents.modelEffort` entries record preferred model/thinking pairs for each role. System One no longer enforces these entries or checks LiteLLM health before a launch. Select a model within `subagents.modelScope.allow` and follow the subagent package's own validation.
Configure planners in `pi/.pi/agent/settings.json` (installed as `~/.pi/agent/settings.json`) under `subagents.modelEffort.planner`. Evaluators use `subagents.modelEffort.evaluator`. Both prefer physical GPT-6.1 Sol at medium thinking, then Luna. GPT-6 Astra is available in the main and child model scopes for explicit selection, but is not a role preference or a quota-fallback alias. A registered provider model is not automatically selectable: `enabledModels` and `subagents.modelScope.allow` define those pools. The 6.1 Sol default uses its physical ID because the quota-fallback extension does not register a 6.1 alias.

## When to delegate

Keep small tasks and work that needs the same files or decisions in the main session. Use separate children for independent work that can overlap or for review that benefits from fresh context. Each launch adds child startup and parent review. System One adds no launch gate or health request. To compare approaches, time the same task from request to verified result, and count total usage across the parent, children, and judge. Compare results of similar quality; overlapping runs alone do not prove a saving.

## System One advice

System One provides optional advice, not an execution gate. It does not block tools, rewrite child tasks or models, force planning handoffs, register mandatory child policies, or restrict workflow shapes. Missing providers, invalid judgments, and advice failures do not stop ordinary execution. Pi permissions, subagent validation, read-only agent boundaries, and project approval rules remain authoritative.

Use `/so off` to disable automatic operation advice and discovery ranking, and `/so on` to restore them. The preference is saved in `<agent-dir>/pi-system-one.json` as `advisoryEnabled`. `/so status` shows the effective state. `SYSTEM_ONE_ADVISORY_ENABLED=false` (or `0`) overrides the saved preference; `true` (or `1`) forces it on. An invalid override disables automatic advice. Manual `system_one` calls and `/judge` remain available while automatic advice is off.

The user-scope `worker`, `explorer`, `evaluator`, and `planner` agents are available to `pi-subagents`. Built-in agents are disabled with `subagents.disableBuiltins` in `settings.json`, so only user-defined agents appear in discovery and can be launched. The worker keeps its normal implementation tools. Explorer and evaluator have only `read` and `ls`; a Pi-only child extension checks each file-tool call before execution and blocks paths outside the active project, symlink escapes, common secret-file names and directories, and hidden `.pi` configuration directories. The evaluator additionally has read-only access to the configured agent directory's `skills` tree (including skill references); its separate `evaluator-access.ts` adapter keeps that grant out of the explorer. It has no permanent grants to unrelated projects or task-specific hidden files. The same private-path, symlink-escape, and hard-link checks apply inside the skills root. Explorer retains only the narrow external `<skill>/SKILL.md` reading exception. Before launching a review, supply the complete diff, actual test logs, and safe full contents of relevant files blocked by these rules, such as tracked `.pi` source or settings. Exclude credentials, private runtime state, and session records; do not relax global permissions to complete one review. Recursive `grep` and `find` are not available to those two agents. This is a narrow tool boundary, not an operating-system sandbox; it cannot identify every secret stored under an ordinary project filename. Keep sensitive files out of their tasks and add stronger isolation before using them on repositories that contain untrusted or high-impact secrets. User agent definitions need a `name` in their frontmatter for `pi-subagents` to discover them; Pi-specific tool restrictions and the guard extension belong in `settings.json`. Shared agent frontmatter sets `model` and `tools` with Claude Code values (`haiku`, `sonnet`, `Read`, `Grep`, `Glob`), so each such agent needs an `agentOverrides` entry that replaces both: `model: "inherit"` keeps the Pi parent model, and `tools` restores the Pi tool names. A shared agent without these overrides would try to resolve a Claude model alias and fail under the strict model scope.

## Visual reviewer

The shared `visual-reviewer` role is available through the existing agent-directory link. Pi assigns its model and permissions in `subagents.agentOverrides.visual-reviewer`, not in shared guidance. It uses physical `litellm/chatgpt/gpt-6.1-sol` at its supported medium thinking level, with image input declared in Pi's model registry and permission in the child model scope. Role preferences do not route it automatically. Keep explicit model overrides image-capable and in scope; do not substitute the text-only OpenRouter or quota aliases for screenshot review.

The child has only `read`, does not inherit project instructions or the discovered skill catalog, and uses the evaluator's guarded access adapter. It can read project screenshots and shared skills, including `/code-review`, but cannot run a browser, capture images, modify files, or launch children. The same private-path, symlink, and hard-link restrictions apply. This is not an operating-system sandbox or a guarantee that every image contains no private data.

The main agent captures safe evidence first, then delegates a bounded visual comparison when useful. Supply exact image paths inside the active project (for example, `evidence/visual/current-desktop.png`), acceptance criteria, viewport, application state, data, and an authoritative reference for parity work. Redact private user information before capture. Do not put screenshots in private session directories or widen file access to reach temporary artifacts outside the project; supply sanitized copies inside the project instead. A missing image or unavailable image-capable provider is a blocker for visual acceptance, not grounds for code-only approval.

For example, after capturing matching reference and current screenshots:

```js
subagent({
  agent: "visual-reviewer",
  cwd: "/path/to/project",
  task: "Compare evidence/visual/reference-desktop.png with evidence/visual/current-desktop.png. Both show the signed-out home page at 1440x900 with the same fixture data. Check header alignment, spacing, text clipping, and contrast against the reference. Read both images directly; report findings, evidence, limitations, and success/failed/incomplete. Do not claim interaction or accessibility semantics from screenshots.",
});
```

Use `Playbook: visual-parity` for reference matching. The main agent owns capture, fixes, recapture, behavioral checks, integration, and final acceptance. The reviewer reports only what the supplied images establish. It does not replace a required independent code evaluator, full user acceptance testing, or delivery approval. If code review is also assigned, supply the full diff, actual test logs, and safe full contents of relevant blocked files, and require the reviewer to load `/code-review`.

Reload or restart Pi after changing overrides. Run `node --test pi/tests/visual-reviewer.test.mjs pi/tests/model-pool.test.mjs` to check the linked role, image-capable model scope, and configured file guard without calling a model. The loader test uses the installed pinned `pi-subagents` package, found under `~/.pi/agent/npm/node_modules/pi-subagents` or `PI_SUBAGENTS_PACKAGE_DIR`. It resolves the real role and checks that runtime overrides survive discovery. These offline checks do not verify provider image transport or visual judgment; use a live image probe for those checks.

## Failure handling and limits

Automatic advice failures leave tool execution and original results unchanged. Explicit manual `system_one` calls still report provider errors to their caller. Advice can add a bounded wait to a tool result and sends minimized task/operation data to the configured decision provider; do not treat redaction as a guarantee against secret disclosure.

The independent quota-fallback extension remains configured separately. System One no longer injects it into child sessions. Select quota-aware aliases explicitly when needed; physical model selections do not gain fallback from System One.

The package is pinned in `pi/.pi/agent/settings.json`. Reload or restart Pi to load these changes. Start a new session if an old transcript still contains enforcement instructions; existing conversation history is not rewritten.
