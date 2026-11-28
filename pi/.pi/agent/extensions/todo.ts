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
  action: StringEnum(["list", "add", "toggle", "deprecate", "clear"] as const),
  text: Type.Optional(Type.String({ description: "Todo text (for add)" })),
  id: Type.Optional(Type.Number({ description: "Todo ID (for toggle or deprecate)" })),
  ids: Type.Optional(
    Type.Array(Type.Number(), {
      description: "Todo IDs (for toggling multiple todos)",
    }),
  ),
  reason: Type.Optional(
    Type.String({
      description: "Why the todo is no longer relevant (for deprecate)",
    }),
  ),
});

export default function (pi: ExtensionAPI) {
  let todos: Todo[] = [];
  let nextId = 1;
  let showAllTodos = false;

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

  pi.registerTool({
    name: "todo",
    label: "Todo",
    description:
      "Manage this session's todo list: list, add (text), toggle (id or ids), deprecate (id, optional reason), or clear",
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
          message = `Added todo #${todo.id}: ${todo.text}`;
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
