import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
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
}

const TodoParams = Type.Object({
  action: StringEnum(["list", "add", "resume", "toggle", "deprecate", "clear"] as const),
  text: Type.Optional(Type.String({ description: "Todo text (for add)" })),
  id: Type.Optional(Type.Number({ description: "Todo ID (for resume, toggle or deprecate)" })),
  ids: Type.Optional(
    Type.Array(Type.Number(), {
      description: "Todo IDs (for resuming or toggling multiple todos)",
    }),
  ),
  reason: Type.Optional(
    Type.String({
      description: "Why the todo is no longer relevant (for deprecate)",
    }),
  ),
});

const MAX_TODO_CONTINUATIONS = 3;

interface TodoRequest {
  todos: Set<Todo>;
  continued: number;
  remainingCredit: Set<Todo>;
}

export default function (pi: ExtensionAPI) {
  let todos: Todo[] = [];
  let nextId = 1;
  let showAllTodos = false;
  let continueEnabled = true;
  let interactiveInput = false;
  let resumableRequest = false;
  let currentRequest: TodoRequest | undefined;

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
    todos = [];
    nextId = 1;
    showAllTodos = false;
    interactiveInput = false;
    resumableRequest = false;
    currentRequest = undefined;

    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "message") continue;
      const message = entry.message;
      if (message.role !== "toolResult" || message.toolName !== "todo") continue;

      const details = message.details as TodoDetails | undefined;
      if (details) {
        todos = details.todos.map(normalizeTodo);
        nextId = details.nextId;
      }
    }

    updateStatus(ctx);
  };

  pi.on("session_start", async (_event, ctx) => reconstructState(ctx));
  pi.on("session_tree", async (_event, ctx) => reconstructState(ctx));

  pi.on("input", (event) => {
    interactiveInput = event.source === "interactive" && !event.streamingBehavior;
    resumableRequest = false;
    currentRequest = undefined;
  });
  pi.on("before_agent_start", (event, ctx) => {
    resumableRequest = event.messageType === "user" && ctx.mode === "tui";
    currentRequest = interactiveInput && resumableRequest
      ? { todos: new Set(), continued: 0, remainingCredit: new Set() }
      : undefined;
    interactiveInput = false;
  });
  pi.on("ui_prompt_start", () => {
    resumableRequest = false;
    currentRequest = undefined;
  });

  pi.on("agent_before_settle", (event) => {
    const request = currentRequest;
    if (!continueEnabled || !request || request.continued >= MAX_TODO_CONTINUATIONS ||
        event.outcome !== "completed" || event.continue || event.context.pendingMessages.length) return;
    const lastMessage = event.context.contextMessages.at(-1);
    if (lastMessage?.role !== "assistant" || lastMessage.stopReason !== "stop") return;
    const open = todos.filter((todo) => todo.status === "open" && request.todos.has(todo));
    if (open.length === 0) return;

    if (request.continued === 0) {
      request.remainingCredit = new Set(open);
    } else {
      const completed = todos.filter((todo) => todo.status === "done" && request.remainingCredit.has(todo));
      if (completed.length === 0) return;
      for (const todo of completed) request.remainingCredit.delete(todo);
    }
    request.continued++;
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
          "or poll for background work that will wake this session. If you already reported a real blocker, " +
          "asked for a decision, or intentionally yielded, stop without repeating the reply. " +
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
      "Manage this session's todo list: list, add (text), resume (id or ids), toggle (id or ids), deprecate (id, optional reason), or clear",
    promptGuidelines: [
      "Use the todo tool for session task tracking instead of creating TODO.md or another checklist file, unless the user explicitly asks for a repository file.",
      "When resuming authorized work after a follow-up or compaction, list the todos and use resume with the specific open IDs still in scope. Resume does not reopen tasks or grant approval. Do not resume paused work, real blockers, or background work that will wake this session.",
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
          currentRequest ??= { todos: new Set(), continued: 0, remainingCredit: new Set() };
          for (const todo of selected) currentRequest.todos.add(todo!);
          message = `Resumed todos for the current request: ${selected.map((todo) => `#${todo!.id}`).join(", ")}`;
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

      if (successful) updateStatus(ctx);
      return {
        content: [{ type: "text", text: message }],
        details: {
          todos: todos.map((todo) => ({ ...todo })),
          nextId,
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

  pi.registerCommand("todos", {
    description: "Toggle between open todos and the full list",
    handler: async (_args, ctx) => {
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
