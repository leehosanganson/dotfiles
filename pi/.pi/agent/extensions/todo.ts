import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isKeyRelease, matchesKey, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";

type TodoStatus = "open" | "done" | "deprecated";

interface Todo {
  id: number;
  text: string;
  status: TodoStatus;
  reason?: string;
}

interface LegacyTodo {
  id: number;
  text: string;
  done: boolean;
}

interface TodoDetails {
  todos: Array<Todo | LegacyTodo>;
  nextId: number;
  scope?: { activeIds: number[]; unselectedIds: number[]; reconciled: boolean };
}

const TodoParams = Type.Object({
  action: StringEnum(["list", "add", "resume", "reconcile", "pause", "toggle", "deprecate", "clear"] as const),
  text: Type.Optional(Type.String({ description: "Todo text (for add)" })),
  id: Type.Optional(Type.Number({ description: "Todo ID (for resume, toggle or deprecate)" })),
  ids: Type.Optional(
    Type.Array(Type.Number(), {
      description: "Todo IDs (for resuming or toggling multiple todos)",
    }),
  ),
  reason: Type.Optional(
    Type.String({
      description: "Reason for pausing continuation or deprecating a todo",
    }),
  ),
});

const MAX_TODO_CONTINUATIONS = 3;

interface TodoRequest {
  todos: Set<Todo>;
  continued: number;
  remainingCredit: Set<Todo>;
  progress: number;
  creditedProgress: number;
  candidates: Set<Todo>;
  reconciled: boolean;
  reconciliationSent: boolean;
}

export default function (pi: ExtensionAPI) {
  let todos: Todo[] = [];
  let nextId = 1;
  let showAllTodos = false;
  let closePicker: (() => void) | undefined;
  let continueEnabled = true;
  let interactiveInput = false;
  let resumableRequest = false;
  let currentRequest: TodoRequest | undefined;
  let compacted = false;
  let paused = false;
  let questionRequest: { toolCallId: string; request: TodoRequest | undefined } | undefined;
  const newRequest = (): TodoRequest => ({
    todos: new Set(), continued: 0, remainingCredit: new Set(), progress: 0, creditedProgress: 0,
    candidates: new Set(todos.filter((todo) => todo.status === "open")),
    reconciled: false, reconciliationSent: false,
  });

  const updateStatus = (ctx: ExtensionContext) => {
    const openCount = todos.filter((todo) => todo.status === "open").length;
    const status = openCount ? `${openCount} open` : "0 open";
    ctx.ui.setStatus("todo", status);
  };

  const normalizeTodo = (todo: Todo | LegacyTodo): Todo => {
    if ("status" in todo && ["open", "done", "deprecated"].includes(todo.status)) {
      return {
        id: todo.id,
        text: todo.text,
        status: todo.status,
        ...(todo.reason ? { reason: todo.reason } : {}),
      };
    }
    return {
      id: todo.id,
      text: todo.text,
      status: "done" in todo && todo.done ? "done" : "open",
    };
  };

  const reconstructState = (ctx: ExtensionContext) => {
    closePicker?.();
    todos = [];
    nextId = 1;
    showAllTodos = false;
    interactiveInput = false;
    resumableRequest = false;
    currentRequest = undefined;
    compacted = false;
    paused = false;
    questionRequest = undefined;

    for (const entry of ctx.sessionManager.getBranch()) {
      let details: TodoDetails | undefined;
      if (entry.type === "custom" && entry.customType === "todo-state") {
        details = entry.data as TodoDetails | undefined;
      } else if (entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "todo") {
        details = entry.message.details as TodoDetails | undefined;
      }
      if (details) {
        todos = details.todos.map(normalizeTodo);
        nextId = details.nextId;
      }
    }

    updateStatus(ctx);
  };

  pi.on("session_start", async (_event, ctx) => reconstructState(ctx));
  pi.on("session_tree", async (_event, ctx) => reconstructState(ctx));

  pi.on("session_compact", () => { compacted = true; });
  pi.on("input", (event) => {
    questionRequest = undefined;
    interactiveInput = event.source === "interactive" && !event.streamingBehavior;
    if (event.source === "interactive" || !compacted) {
      resumableRequest = false;
      currentRequest = undefined;
      compacted = false;
    }
    if (event.source === "interactive") paused = false;
  });
  pi.on("before_agent_start", (event, ctx) => {
    questionRequest = undefined;
    const wake = event.messageType === "custom" &&
      ["subagent-notify", "subagent_control_notice"].includes(event.message.customType);
    const retained = !interactiveInput && !paused && (wake || compacted);
    resumableRequest = !paused && ctx.mode === "tui" && (event.messageType === "user" || retained);
    if (!retained) currentRequest = interactiveInput && resumableRequest ? newRequest() : undefined;
    if (retained && event.messageType === "custom" &&
        event.message.customType === "subagent-notify" && currentRequest) currentRequest.progress++;
    interactiveInput = false;
    compacted = false;
    const open = currentRequest && todos.filter((todo) => todo.status === "open" && currentRequest!.todos.has(todo));
    if (retained && open?.length) return { message: {
      customType: "todo-scope", display: false,
      content: "The authorized request is still in progress. Retained todos:\n" +
        open.map((todo) => `#${todo.id}: ${todo.text}`).join("\n") +
        "\nReconcile these with live state and continue the next authorized step. A finished slice is not the whole request. " +
        "Do not adopt unrelated todos, repeat completed work, bypass approval, or poll native-wake background work. " +
        "For a real blocker or required user decision, call todo pause with the reason before stopping. " +
        "A background wait is temporary: use its completion notice to continue, not a claim that the user asked to stop.",
    } };
  });
  pi.on("tool_call", (event) => {
    if (event.toolName === "ask_user_question" && resumableRequest && !paused) {
      questionRequest = { toolCallId: event.toolCallId, request: currentRequest };
    }
  });
  pi.on("tool_result", (event) => {
    // Calls made inside codemode never reach the transcript, so save their list for reload.
    if (event.toolName === "todo" && event.parentToolCallId && !event.isError && event.details) {
      const { todos: saved, nextId: savedNextId } = event.details as TodoDetails;
      pi.appendEntry("todo-state", { todos: saved, nextId: savedNextId });
    }
    if (event.toolName === "ask_user_question" && questionRequest?.toolCallId === event.toolCallId) {
      const saved = questionRequest;
      questionRequest = undefined;
      const details = event.details as { cancelled?: boolean; answers?: unknown[] } | undefined;
      // Prompt-end has no outcome; restore only from this tool's explicit answer receipt.
      if (!event.isError && details?.cancelled === false && Array.isArray(details.answers) && details.answers.length > 0) {
        paused = false;
        resumableRequest = true;
        currentRequest = saved.request;
      }
    }
    if (!currentRequest || event.isError) return;
    const text = event.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
    const testCommand = event.toolName === "bash" &&
      /^(?:node\s+--test(?:\s|$)|(?:npm|pnpm)\s+(?:test(?:\s|$)|run\s+(?:test|check|lint|build)(?:[\w:-]*)(?:\s|$))|(?:pytest|vitest|jest)(?:\s|$)|go\s+(?:test|vet|build)(?:\s|$)|make\s+(?:test|check|lint|build|vet)(?:[\w-]*)(?:\s|$))/.test(String(event.input.command ?? "").trim()) &&
      !/Command exited with code [1-9]/.test(text);
    if (event.toolName === "edit" || event.toolName === "write" || testCommand) currentRequest.progress++;
  });
  pi.on("session_shutdown", () => closePicker?.());
  pi.on("ui_prompt_start", () => {
    closePicker?.();
    paused = true;
    resumableRequest = false;
    currentRequest = undefined;
  });

  pi.on("agent_before_settle", (event) => {
    if (event.outcome !== "completed") {
      currentRequest = undefined;
      resumableRequest = false;
      paused = true;
      questionRequest = undefined;
      return;
    }
    const request = currentRequest;
    if (!continueEnabled || !request || request.continued + Number(request.reconciliationSent) >= MAX_TODO_CONTINUATIONS ||
        event.outcome !== "completed" || event.continue || event.context.pendingMessages.length) return;
    const lastMessage = event.context.contextMessages.at(-1);
    if (lastMessage?.role !== "assistant" || lastMessage.stopReason !== "stop") return;
    const open = todos.filter((todo) => todo.status === "open" && request.todos.has(todo));
    const unselected = todos.filter((todo) => todo.status === "open" &&
      request.candidates.has(todo) && !request.todos.has(todo));
    if (!request.reconciled && !request.reconciliationSent && request.todos.size > 0 && unselected.length > 0) {
      request.reconciliationSent = true;
      return { continue: true, entries: [{
        type: "custom_message", customType: "todo-reconciliation", display: false,
        content: `Scope check: older open todos ${unselected.map((todo) => `#${todo.id}`).join(", ")} are not selected for this request. ` +
          "They are historical context, not permission to execute. Reconcile against the current user request: " +
          "use todo reconcile with the still-authorized old IDs, or ids: [] and a reason if none apply. " +
          "Selection is additive and does not close tasks. Do not restart blocked or unrelated work, broaden a read-only request, " +
          "bypass approval, or poll native-wake work. For a real blocker use todo pause with a reason. " +
          "A completed slice is not necessarily the whole requested outcome.",
      }] };
    }
    if (open.length === 0) return;

    if (request.continued === 0) {
      request.remainingCredit = new Set(open);
    } else {
      const completed = todos.filter((todo) => todo.status === "done" && request.remainingCredit.has(todo));
      if (completed.length === 0 && request.progress === request.creditedProgress) return;
      for (const todo of completed) request.remainingCredit.delete(todo);
    }
    request.continued++;
    request.creditedProgress = request.progress;
    const openIds = open.map((todo) => `#${todo.id}`);
    return {
      continue: true,
      entries: [{
        type: "custom_message",
        customType: "todo-continuation",
        display: false,
        content: `Before finishing, reconcile these open todos from the current request: ${openIds.join(", ")}. ` +
          "If the current request still calls for implementation, take the next concrete, authorized action, such as an edit or test. Do not repeat planning when you already have enough information to act. " +
          "Keep read-only requests read-only. " +
          "Do not resume paused or out-of-scope work, repeat a question already asked, bypass any approval, " +
          "or poll for background work that will wake this session. Yield only while that background work is pending; " +
          "continue when its completion notice arrives. For a real blocker or required user decision, call todo pause " +
          "with the reason before stopping. Do not invent a user pause or treat a finished slice as the whole request. " +
          "Close todos only when their outcome is verified.",
      }],
    };
  });

  pi.registerCommand("todo-continue", {
    description: "Show or set automatic todo continuation (usage: /todo-continue [on|off])",
    handler: async (args, ctx) => {
      const arg = args.trim().toLowerCase();
      if (arg === "on" || arg === "off") continueEnabled = arg === "on";
      ctx.ui.notify(`Automatic todo continuation: ${continueEnabled ? "on" : "off"}`, "info");
    },
  });

  pi.registerTool({
    name: "todo",
    label: "Todo",
    description:
      "Manage this session's todo list: list, add (text), resume (id or ids), reconcile (ids, reason required when empty), pause (reason), toggle (id or ids), deprecate (id, optional reason), or clear",
    promptGuidelines: [
      "Use the todo tool for session task tracking instead of creating TODO.md or another checklist file, unless the user explicitly asks for a repository file.",
      "Gather relevant code, tests, constraints, dependencies, and file ownership before writing execution todos. For multi-branch work, use one outcome todo per branch/PR, naming its worktree, dependencies, bounded contributor assignments, and authorized delivery gate. Run independent branch slices in parallel with isolated writers. Keep tests, independent review, CI, and authorized merge as acceptance criteria of that branch todo, not disconnected activity todos. The main agent owns lifecycle sequencing, integration, the merge queue, and final verification; contributors support bounded slices, not whole stages. Never infer merge permission from a todo or force parallelism for dependent work.",
      "When resuming authorized work after a follow-up or compaction, list the todos and use resume with the specific open IDs still in scope. Resume does not reopen tasks or grant approval. Do not resume paused work, real blockers, or background work that will wake this session.",
      "Todo results distinguish active IDs from unselected open IDs. When starting tracked work with old tasks present, reconcile the old scope: select still-authorized IDs, or use reconcile with ids: [] and a reason that none apply. Reconciliation is additive; it does not approve work or reset reminder credit.",
      "When CI is pending, delegate a bounded watcher for the branch's exact commit and advance other independent ready work. The watcher reports pass/fail, failure logs, or a bounded timeout through its completion notice; do not poll the watcher or treat pending CI as a user blocker. Keep the watcher within the branch outcome todo. The main agent checks that CI and review apply to the current commit before any authorized merge. If no independent work is ready, yield for the completion notice.",
      "Use pause with a concrete reason before stopping for a real blocker or user decision. This clears continuation scope, not task status. Do not pause merely to wait for native-wake background work; continue when its result arrives.",
      "Write todos as concrete actions with verifiable outcomes. When implementation is requested and there is enough information, take the next authorized action in the same request instead of returning another plan. Stop for a real blocker, required approval, or an explicit pause.",
    ],
    parameters: TodoParams,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      let message: string;
      let successful = true;

      switch (params.action) {
        case "list":
          message = todos.length
            ? todos
                .map((todo) => {
                  const marker = todo.status === "done" ? "x" : todo.status === "deprecated" ? "-" : " ";
                  const reason = todo.status === "deprecated" && todo.reason ? ` (Reason: ${todo.reason})` : "";
                  return `[${marker}] #${todo.id}: ${todo.text}${reason}`;
                })
                .join("\n")
            : "No todos";
          break;
        case "add": {
          if (!params.text?.trim()) {
            message = "Error: text required for add";
            successful = false;
            break;
          }
          const todo: Todo = {
            id: nextId++,
            text: params.text.trim(),
            status: "open",
          };
          todos.push(todo);
          currentRequest?.todos.add(todo);
          message = `Added todo #${todo.id}: ${todo.text}`;
          break;
        }
        case "resume": {
          const ids = params.ids ?? (params.id === undefined ? [] : [params.id]);
          const selected = [...new Set(ids)].map((id) => todos.find((todo) => todo.id === id));
          if (!resumableRequest || ids.length === 0 || selected.some((todo) => !todo || todo.status !== "open")) {
            message = "Error: resume requires an active user request and IDs of open todos still authorized by that request";
            successful = false;
            break;
          }
          currentRequest ??= newRequest();
          for (const todo of selected) currentRequest.todos.add(todo!);
          message = `Resumed todos for the current request: ${selected.map((todo) => `#${todo!.id}`).join(", ")}`;
          break;
        }
        case "reconcile": {
          const ids = params.ids;
          const selected = [...new Set(ids ?? [])].map((id) => todos.find((todo) => todo.id === id));
          if (!resumableRequest || !ids || selected.some((todo) => !todo || todo.status !== "open") ||
              (ids.length === 0 && !params.reason?.trim())) {
            message = "Error: reconcile requires an active user request, open IDs, and a reason when ids is empty";
            successful = false;
            break;
          }
          currentRequest ??= newRequest();
          for (const todo of selected) currentRequest.todos.add(todo!);
          currentRequest.reconciled = true;
          message = ids.length ? `Reconciled authorized scope: ${selected.map((todo) => `#${todo!.id}`).join(", ")}` :
            `No older tasks selected: ${params.reason!.trim()}`;
          break;
        }
        case "pause": {
          if (!params.reason?.trim()) {
            message = "Error: reason required for pause";
            successful = false;
            break;
          }
          questionRequest = undefined;
          paused = true;
          resumableRequest = false;
          currentRequest = undefined;
          message = `Paused todo continuation: ${params.reason.trim()}`;
          break;
        }
        case "toggle": {
          const ids = params.ids ?? (params.id === undefined ? [] : [params.id]);
          if (ids.length === 0) {
            message = "Error: id or ids required for toggle";
            successful = false;
            break;
          }
          const missingId = ids.find((id) => !todos.some((todo) => todo.id === id));
          if (missingId !== undefined) {
            message = `Todo #${missingId} not found`;
            successful = false;
            break;
          }
          const selected = [...new Set(ids)].map((id) => todos.find((todo) => todo.id === id)!);
          for (const todo of selected) {
            todo.status = todo.status === "open" ? "done" : "open";
            if (todo.status === "open") currentRequest?.todos.add(todo);
            delete todo.reason;
          }
          message = selected
            .map((todo) => `Todo #${todo.id} ${todo.status === "done" ? "completed" : "reopened"}`)
            .join("\n");
          break;
        }
        case "deprecate": {
          if (params.id === undefined) {
            message = "Error: id required for deprecate";
            successful = false;
            break;
          }
          const todo = todos.find((item) => item.id === params.id);
          if (!todo) {
            message = `Todo #${params.id} not found`;
            successful = false;
            break;
          }
          todo.status = "deprecated";
          const reason = params.reason?.trim();
          if (reason) todo.reason = reason;
          else delete todo.reason;
          message = `Deprecated todo #${todo.id}${reason ? `: ${reason}` : ""}`;
          break;
        }
        case "clear": {
          const count = todos.length;
          todos = [];
          nextId = 1;
          message = `Cleared ${count} todos`;
          break;
        }
      }

      const activeIds = todos.filter((todo) => todo.status === "open" && currentRequest?.todos.has(todo)).map((todo) => todo.id);
      const unselectedIds = todos.filter((todo) => todo.status === "open" && !currentRequest?.todos.has(todo)).map((todo) => todo.id);
      if (successful) {
        updateStatus(ctx);
        message += `\nActive in this request: ${activeIds.map((id) => `#${id}`).join(", ") || "none"}` +
          `\nOther open tasks, not selected: ${unselectedIds.map((id) => `#${id}`).join(", ") || "none"}`;
      }
      return {
        content: [{ type: "text", text: message }],
        details: {
          todos: todos.map((todo) => ({ ...todo })),
          nextId,
          scope: { activeIds, unselectedIds, reconciled: currentRequest?.reconciled ?? false },
        } satisfies TodoDetails,
        isError: !successful,
      };
    },
    renderResult(result, _options, theme) {
      if (result.isError) {
        const message = result.content
          .filter((item) => item.type === "text")
          .map((item) => item.text)
          .join("\n");
        return new Text(message, 0, 0);
      }

      const details = result.details as TodoDetails | undefined;
      if (!details) {
        const message = result.content
          .filter((item) => item.type === "text")
          .map((item) => item.text)
          .join("\n");
        return new Text(message, 0, 0);
      }
      const normalizedTodos = details.todos.map(normalizeTodo);
      const visibleTodos = showAllTodos ? normalizedTodos : normalizedTodos.filter((todo) => todo.status === "open");
      if (visibleTodos.length === 0) {
        return new Text(theme.fg("dim", showAllTodos ? "No todos" : "No open todos"), 0, 0);
      }

      const rows = visibleTodos.map((todo) => {
        const check =
          todo.status === "done"
            ? theme.fg("success", "✓")
            : todo.status === "deprecated"
              ? theme.fg("warning", "−")
              : theme.fg("dim", "○");
        const prefix = `${check} ${theme.fg("accent", `#${todo.id}`)} `;
        const text =
          todo.status === "deprecated" && todo.reason ? `${todo.text} — Deprecated: ${todo.reason}` : todo.text;
        const description = todo.status === "open" ? theme.fg("muted", text) : theme.fg("dim", text);
        return { prefix, description };
      });
      return {
        render(width: number) {
          return rows.map(({ prefix, description }) => {
            const prefixWidth = visibleWidth(prefix);
            if (prefixWidth >= width) return truncateToWidth(prefix, width, "");
            const text = description.replace(/\s+/g, " ");
            return prefix + truncateToWidth(text, width - prefixWidth, "…");
          });
        },
        invalidate() {},
      };
    },
  });

  // A blocking select dialog would clear the current request's continuation scope.
  const pickTodo = (ctx: ExtensionContext) => {
    if (ctx.mode !== "tui") return ctx.ui.notify("Todo picker requires the terminal UI", "info");
    closePicker?.();
    const open = todos.filter((todo) => todo.status === "open");
    if (!open.length) return ctx.ui.notify("No open todos", "info");

    const label = (todo: Todo) => `#${todo.id}: ${todo.text.replace(/[\s\p{Cc}]+/gu, " ")}`;
    let index = 0;
    const draw = () => {
      const start = Math.max(0, Math.min(index - 2, open.length - 5));
      ctx.ui.setWidget("todo-picker", [
        ctx.ui.theme.fg("accent", `Open todos (${index + 1}/${open.length})  ↑↓ move · Enter quote · Esc close`),
        ...open.slice(start, start + 5).map((todo) => todo === open[index]
          ? ctx.ui.theme.fg("accent", `› ${label(todo)}`)
          : `  ${label(todo)}`),
      ]);
    };
    const unsubscribe = ctx.ui.onTerminalInput((data) => {
      if (isKeyRelease(data)) return;
      if (matchesKey(data, "up") || matchesKey(data, "down")) {
        index = (index + (matchesKey(data, "up") ? -1 : 1) + open.length) % open.length;
        draw();
      } else if (matchesKey(data, "enter")) {
        const selected = open[index];
        closePicker?.();
        if (selected.status !== "open" || !todos.includes(selected)) {
          ctx.ui.notify("That todo is no longer open", "info");
        } else {
          const prefix = ctx.ui.getEditorText() ? "\n" : "";
          ctx.ui.pasteToEditor(`${prefix}> Todo ${label(selected)}\n`);
        }
      } else if (matchesKey(data, "escape") || matchesKey(data, "alt+t")) {
        closePicker?.();
      } else {
        return;
      }
      return { consume: true };
    });
    closePicker = () => {
      unsubscribe();
      closePicker = undefined;
      ctx.ui.setWidget("todo-picker", undefined);
    };
    draw();
  };

  pi.registerShortcut("alt+t", { description: "Quote an open todo", handler: pickTodo });
  pi.registerCommand("todos", {
    description: "Toggle open/all todos, or use /todos pick to quote an open todo (Alt+T)",
    handler: async (args, ctx) => {
      if (args.trim() === "pick") return pickTodo(ctx);
      showAllTodos = !showAllTodos;
      const visibleTodos = showAllTodos ? todos : todos.filter((todo) => todo.status === "open");
      const message = visibleTodos.length
        ? `${showAllTodos ? "All todos" : "Open todos"}:\n${visibleTodos
            .map((todo) => {
              const state = todo.status === "done" ? "done" : todo.status === "deprecated" ? "deprecated" : "open";
              const reason = todo.status === "deprecated" && todo.reason ? ` (Reason: ${todo.reason})` : "";
              return `[${state}] #${todo.id}: ${todo.text}${reason}`;
            })
            .join("\n")}`
        : showAllTodos
          ? "No todos"
          : "No open todos";
      ctx.ui.notify(message, "info");
    },
  });
}
