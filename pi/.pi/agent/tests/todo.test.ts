import assert from "node:assert/strict";
import test from "node:test";
import registerTodo from "../extensions/todo.ts";

function createTodoTool() {
  let tool: any;
  let command: any;
  let status = "";
  let notification = "";
  const pi = {
    on: () => {},
    registerCommand: (_name: string, registered: unknown) => {
      command = registered;
    },
    registerTool: (registered: unknown) => {
      tool = registered;
    },
  };
  registerTodo(pi as never);
  const theme = { fg: (_color: string, text: string) => text };
  const ctx = {
    sessionManager: { getBranch: () => [] },
    ui: {
      setStatus: (_key: string, value: string) => {
        status = value;
      },
      notify: (value: string) => {
        notification = value;
      },
      theme,
    },
  } as never;
  return {
    execute: async (params: Record<string, unknown>) => {
      const result = await tool.execute("test", params, undefined, undefined, ctx);
      return result;
    },
    runCommand: async () => command.handler("", ctx),
    renderResult: (result: unknown) => tool.renderResult(result, {}, ctx.ui.theme),
    getStatus: () => status,
    getNotification: () => notification,
  };
}

test("toggle changes multiple selected todos and preserves single-id behavior", async () => {
  const todo = createTodoTool();
  await todo.execute({ action: "add", text: "first" });
  await todo.execute({ action: "add", text: "second" });
  await todo.execute({ action: "add", text: "third" });

  const result = await todo.execute({ action: "toggle", ids: [1, 3] });
  assert.equal(result.isError, false);
  assert.deepEqual(
    result.details.todos.map(({ status }: { status: string }) => status),
    ["done", "open", "done"],
  );

  await todo.execute({ action: "toggle", id: 1 });
  assert.deepEqual(
    (await todo.execute({ action: "list" })).content[0].text,
    "[ ] #1: first\n[ ] #2: second\n[x] #3: third",
  );
});

test("toggle rejects a missing id without partially changing selected todos", async () => {
  const todo = createTodoTool();
  await todo.execute({ action: "add", text: "first" });
  await todo.execute({ action: "add", text: "second" });

  const result = await todo.execute({ action: "toggle", ids: [1, 99] });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /#99 not found/);
  assert.deepEqual(
    result.details.todos.map(({ status }: { status: string }) => status),
    ["open", "open"],
  );
});

test("toggle requires at least one id", async () => {
  const result = await createTodoTool().execute({ action: "toggle" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /id or ids required/);
});

test("deprecate keeps a task out of the open count and retains its reason", async () => {
  const todo = createTodoTool();
  await todo.execute({ action: "add", text: "obsolete work" });

  const result = await todo.execute({
    action: "deprecate",
    id: 1,
    reason: "No longer needed",
  });
  assert.equal(result.isError, false);
  assert.deepEqual(result.details.todos[0], {
    id: 1,
    text: "obsolete work",
    status: "deprecated",
    reason: "No longer needed",
  });
  assert.match(todo.getStatus(), /0 open/);
});

test("deprecate rejects missing IDs without changing the list", async () => {
  const todo = createTodoTool();
  await todo.execute({ action: "add", text: "keep this" });

  const result = await todo.execute({ action: "deprecate", id: 99 });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /#99 not found/);
  assert.equal(result.details.todos[0].status, "open");
});

test("todos command toggles between the complete list and open-only view", async () => {
  const todo = createTodoTool();
  await todo.execute({ action: "add", text: "open work" });
  await todo.execute({ action: "add", text: "finished work" });
  await todo.execute({ action: "toggle", id: 2 });
  await todo.execute({ action: "deprecate", id: 1 });

  assert.match(todo.getStatus(), /0 open/);
  await todo.runCommand();
  assert.match(todo.getNotification(), /finished work/);
  assert.match(todo.getNotification(), /deprecated/);

  await todo.runCommand();
  assert.match(todo.getNotification(), /No open todos/);
});

test("tool result view hides closed tasks until expanded", async () => {
  const todo = createTodoTool();
  await todo.execute({ action: "add", text: "open work" });
  await todo.execute({ action: "add", text: "finished work" });
  await todo.execute({ action: "toggle", id: 2 });
  await todo.execute({ action: "add", text: "obsolete work" });
  await todo.execute({ action: "deprecate", id: 3 });

  const result = await todo.execute({ action: "list" });
  const collapsed = todo.renderResult(result).render(80).join("\n");
  assert.match(collapsed, /open work/);
  assert.doesNotMatch(collapsed, /finished work|obsolete work/);

  await todo.runCommand();
  const expanded = todo.renderResult(result).render(80).join("\n");
  assert.match(expanded, /open work/);
  assert.match(expanded, /finished work/);
  assert.match(expanded, /obsolete work/);
});

test("restores legacy done records from session history", async () => {
  let tool: any;
  let sessionStart: any;
  const pi = {
    on: (event: string, handler: unknown) => {
      if (event === "session_start") sessionStart = handler;
    },
    registerCommand: () => {},
    registerTool: (registered: unknown) => {
      tool = registered;
    },
  };
  registerTodo(pi as never);
  const ctx = {
    sessionManager: {
      getBranch: () => [
        {
          type: "message",
          message: {
            role: "toolResult",
            toolName: "todo",
            details: {
              todos: [{ id: 1, text: "old item", done: true }],
              nextId: 2,
            },
          },
        },
      ],
    },
    ui: {
      setStatus: () => {},
      theme: { fg: (_color: string, text: string) => text },
    },
  } as never;
  await sessionStart({}, ctx);

  const result = await tool.execute("test", { action: "list" }, undefined, undefined, ctx);
  assert.equal(result.content[0].text, "[x] #1: old item");
  assert.equal(result.details.todos[0].status, "done");
});
