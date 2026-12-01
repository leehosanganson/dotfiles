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
Configure planners in `pi/.pi/agent/settings.json` (installed as `~/.pi/agent/settings.json`) under `subagents.modelEffort.planner`. Evaluators use `subagents.modelEffort.evaluator`. Both now prefer physical GPT-6.1 Sol at medium thinking, then Luna; Astra is absent from the active model scope and default fallback pools. A registered provider model is not automatically selectable: `enabledModels` and `subagents.modelScope.allow` define those pools. The 6.1 Sol default uses its physical ID because the quota-fallback extension does not register a 6.1 alias.

## When to delegate

Keep small tasks and work that needs the same files or decisions in the main session. Use separate children for independent work that can overlap or for review that benefits from fresh context. Each launch adds child startup and parent review. System One adds no launch gate or health request. To compare approaches, time the same task from request to verified result, and count total usage across the parent, children, and judge. Compare results of similar quality; overlapping runs alone do not prove a saving.

## System One advice

System One provides optional advice, not an execution gate. It does not block tools, rewrite child tasks or models, force planning handoffs, register mandatory child policies, or restrict workflow shapes. Missing providers, invalid judgments, and advice failures do not stop ordinary execution. Pi permissions, subagent validation, read-only agent boundaries, and project approval rules remain authoritative.

Use `/so off` to disable automatic operation advice and discovery ranking, and `/so on` to restore them. The preference is saved in `<agent-dir>/pi-system-one.json` as `advisoryEnabled`. `/so status` shows the effective state. `SYSTEM_ONE_ADVISORY_ENABLED=false` (or `0`) overrides the saved preference; `true` (or `1`) forces it on. An invalid override disables automatic advice. Manual `system_one` calls and `/judge` remain available while automatic advice is off.

The user-scope `worker`, `explorer`, `evaluator`, and `planner` agents are available to `pi-subagents`. Built-in agents are disabled with `subagents.disableBuiltins` in `settings.json`, so only user-defined agents appear in discovery and can be launched. The worker keeps its normal implementation tools. Explorer and evaluator have only `read` and `ls`; a Pi-only child extension checks each file-tool call before execution and blocks paths outside the active project, symlink escapes, common secret-file names and directories, and hidden `.pi` configuration directories. Recursive `grep` and `find` are not available to those two agents. This is a narrow tool boundary, not an operating-system sandbox; it cannot identify every secret stored under an ordinary project filename. Keep sensitive files out of their tasks and add stronger isolation before using them on repositories that contain untrusted or high-impact secrets. User agent definitions need a `name` in their frontmatter for `pi-subagents` to discover them; Pi-specific tool restrictions and the guard extension belong in `settings.json`.

## Failure handling and limits

Automatic advice failures leave tool execution and original results unchanged. Explicit manual `system_one` calls still report provider errors to their caller. Advice can add a bounded wait to a tool result and sends minimized task/operation data to the configured decision provider; do not treat redaction as a guarantee against secret disclosure.

The independent quota-fallback extension remains configured separately. System One no longer injects it into child sessions. Select quota-aware aliases explicitly when needed; physical model selections do not gain fallback from System One.

The package is pinned in `pi/.pi/agent/settings.json`. Reload or restart Pi to load these changes. Start a new session if an old transcript still contains enforcement instructions; existing conversation history is not rewritten.
