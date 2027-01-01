import assert from "node:assert/strict";
import test from "node:test";
import registerTodo from "../extensions/todo.ts";

function createTodoTool() {
  let tool: any;
  const commands = new Map<string, any>();
  const handlers = new Map<string, any>();
  let status = "";
  const shortcuts = new Map<string, any>();
  let draft = "Status?";
  let widget: string[] | undefined;
  let input: ((data: string) => unknown) | undefined;
  let notification = "";
  const pi = {
    on: (event: string, handler: unknown) => handlers.set(event, handler),
    registerShortcut: (key: string, spec: unknown) => shortcuts.set(key, spec),
    registerCommand: (name: string, registered: unknown) => {
      commands.set(name, registered);
    },
    registerTool: (registered: unknown) => {
      tool = registered;
    },
  };
  registerTodo(pi as never);
  const theme = { fg: (_color: string, text: string) => text };
  const ctx = {
    mode: "tui",
    sessionManager: { getBranch: () => [] },
    ui: {
      setStatus: (_key: string, value: string) => {
        status = value;
      },
      setWidget: (_key: string, lines?: string[]) => { widget = lines; },
      onTerminalInput: (handler: typeof input) => {
        input = handler;
        return () => { input = undefined; };
      },
      getEditorText: () => draft,
      pasteToEditor: (text: string) => { draft += text; },
      notify: (value: string) => {
        notification = value;
      },
      theme,
    },
  } as never;
  return {
    promptGuidelines: tool.promptGuidelines as string[],
    execute: async (params: Record<string, unknown>) => {
      const result = await tool.execute("test", params, undefined, undefined, ctx);
      return result;
    },
    runCommand: (name = "todos", args = "") => commands.get(name).handler(args, ctx),
    input: (source = "interactive", streamingBehavior?: string) =>
      handlers.get("input")?.({ source, streamingBehavior }, ctx),
    startRequest: async (source = "interactive") => {
      await handlers.get("input")?.({ source }, ctx);
      await handlers.get("before_agent_start")?.({ messageType: "user" }, ctx);
    },
    startDialog: () => handlers.get("ui_prompt_start")?.({}, ctx),
    compact: () => handlers.get("session_compact")?.({}, ctx),
    wake: (customType = "subagent-notify") =>
      handlers.get("before_agent_start")?.({ messageType: "custom", message: { customType } }, ctx),
    toolResult: (toolName = "edit", isError = false, command = "", output = "") =>
      handlers.get("tool_result")?.({ toolName, isError, input: { command }, content: [{ type: "text", text: output }] }, ctx),
    settle: ({ outcome = "completed", pending = false, stopReason = "stop", continuing = false } = {}) =>
      handlers.get("agent_before_settle")?.({
        outcome,
        continue: continuing,
        context: {
          pendingMessages: pending ? [{ role: "user" }] : [],
          contextMessages: [{ role: "assistant", stopReason }],
        },
      }, ctx),
    renderResult: (result: unknown) => tool.renderResult(result, {}, ctx.ui.theme),
    openPicker: () => shortcuts.get("alt+t").handler(ctx),
    key: (data: string) => input?.(data),
    widget: () => widget?.join("\n"),
    draft: () => draft,
    getStatus: () => status,
    getNotification: () => notification,
  };
}

test("todo guides the agent to track session work natively and act on it", () => {
  const guidance = createTodoTool().promptGuidelines?.join("\n") ?? "";
  assert.match(guidance, /use the todo tool.*instead of creating TODO\.md/i);
  assert.match(guidance, /take the next authorized action.*approval/i);
});

test("a clean stop with current open work requests one extra model turn", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Run the remaining checks" });

  const result = await todo.settle();
  assert.equal(result?.continue, true);
  assert.equal(result.entries[0].type, "custom_message");
  assert.equal(result.entries[0].display, false);
  assert.match(result.entries[0].content, /approval/);

  await todo.execute({ action: "add", text: "Check another case" });
  assert.equal(await todo.settle(), undefined);
});

test("completing tracked work earns another turn for the remaining work", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Implement the fix" });
  await todo.execute({ action: "add", text: "Verify the fix" });
  assert.equal((await todo.settle())?.continue, true);

  await todo.execute({ action: "toggle", id: 1 });
  const result = await todo.settle();
  assert.equal(result?.continue, true);
  assert.match(result.entries[0].content, /#2/);
  assert.doesNotMatch(result.entries[0].content, /#1/);
  assert.equal(await todo.settle(), undefined);
});

test("continuation remains bounded even when the agent keeps closing todos", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  for (let id = 1; id <= 4; id++) await todo.execute({ action: "add", text: `Check ${id}` });
  assert.equal((await todo.settle())?.continue, true);
  for (const id of [1, 2]) {
    await todo.execute({ action: "toggle", id });
    assert.equal((await todo.settle())?.continue, true);
  }
  await todo.execute({ action: "toggle", id: 3 });
  assert.equal(await todo.settle(), undefined);
});

test("new requests don't continue stale todos but can continue newly reopened work", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Old task" });
  await todo.startRequest();
  await todo.execute({ action: "list" });
  assert.equal(await todo.settle(), undefined);
  await todo.execute({ action: "toggle", id: 1 });
  assert.equal(await todo.settle(), undefined);
  await todo.execute({ action: "toggle", id: 1 });
  assert.equal((await todo.settle())?.continue, true);
});

test("settlement leaves closed work, errors, interruptions, and pending input alone", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Work in progress" });
  assert.equal(await todo.settle({ outcome: "aborted" }), undefined);
  assert.equal(await todo.settle({ outcome: "error" }), undefined);
  assert.equal(await todo.settle({ stopReason: "length" }), undefined);
  assert.equal(await todo.settle({ pending: true }), undefined);
  assert.equal(await todo.settle({ continuing: true }), undefined);
  await todo.execute({ action: "deprecate", id: 1 });
  assert.equal(await todo.settle(), undefined);
});

test("todo continuation can be disabled and re-enabled", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Work in progress" });
  await todo.runCommand("todo-continue", "off");
  assert.equal(await todo.settle(), undefined);
  await todo.runCommand("todo-continue", "on");
  assert.equal((await todo.settle())?.continue, true);
});

test("extension-triggered requests don't initiate todo continuation", async () => {
  const todo = createTodoTool();
  await todo.startRequest("extension");
  await todo.execute({ action: "add", text: "Background work" });
  assert.equal(await todo.settle(), undefined);
});

test("steering and user dialogs suppress continuation for the current run", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Before steering" });
  await todo.input("interactive", "steer");
  await todo.execute({ action: "add", text: "After steering" });
  assert.equal(await todo.settle(), undefined);

  await todo.startRequest();
  await todo.execute({ action: "add", text: "Before a decision" });
  await todo.startDialog();
  assert.equal(await todo.settle(), undefined);
});

test("explicit resume tracks selected existing todos without toggling their status", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Finish the current change" });
  await todo.execute({ action: "add", text: "Unrelated paused work" });
  await todo.startRequest();
  const resumed = await todo.execute({ action: "resume", ids: [1] });
  assert.equal(resumed.isError, false);
  assert.deepEqual(resumed.details.todos.map((item: any) => item.status), ["open", "open"]);
  const result = await todo.settle();
  assert.equal(result?.continue, true);
  assert.match(result.entries[0].content, /#1/);
  assert.doesNotMatch(result.entries[0].content, /#2/);
});

test("compaction-style extension requests can explicitly resume but do not adopt stale tasks automatically", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Verify integrated change" });
  await todo.startRequest("extension");
  assert.equal(await todo.settle(), undefined);
  assert.equal((await todo.execute({ action: "resume", ids: [1] })).isError, false);
  assert.equal((await todo.settle())?.continue, true);
  assert.equal(await todo.settle(), undefined);
});

test("compaction retains selected work and its continuation budget", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Unrelated work" });
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Authorized work" });
  await todo.compact();
  await todo.startRequest("extension");
  const result = await todo.settle();
  assert.equal(result?.continue, true);
  assert.match(result.entries[0].content, /#2/);
  assert.doesNotMatch(result.entries[0].content, /#1/);
  await todo.compact();
  await todo.startRequest("extension");
  assert.equal(await todo.settle(), undefined);
});

test("background wakes retain scope and expose it without adopting stale work", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Paused old work" });
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Current work" });
  const started = await todo.wake();
  assert.match(started?.message.content ?? "", /#2: Current work/);
  assert.doesNotMatch(started?.message.content ?? "", /#1/);
  assert.equal((await todo.settle())?.continue, true);
  await todo.wake("subagent_control_notice");
  assert.equal(await todo.settle(), undefined);
  await todo.wake();
  assert.equal((await todo.settle())?.continue, true);
});

test("successful edits earn bounded continuation without closing a broad todo", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Implement, test, and review" });
  assert.equal((await todo.settle())?.continue, true);
  await todo.toolResult("edit", true);
  assert.equal(await todo.settle(), undefined);
  await todo.toolResult("read");
  assert.equal(await todo.settle(), undefined);
  await todo.toolResult();
  assert.equal((await todo.settle())?.continue, true);
  await todo.toolResult();
  assert.equal((await todo.settle())?.continue, true);
  await todo.toolResult();
  assert.equal(await todo.settle(), undefined);
});

test("test progress earns credit but errors and inspection commands do not", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Verify the behavior" });
  assert.equal((await todo.settle())?.continue, true);
  await todo.toolResult("bash", true, "node --test example.test.mjs");
  assert.equal(await todo.settle(), undefined);
  await todo.toolResult("bash", false, "node --test example.test.mjs", "Command exited with code 1");
  assert.equal(await todo.settle(), undefined);
  for (const command of ["git status --short", "cat test/example.txt", "git diff -- test/example.ts", "echo check", "echo ok && node --test ignored.mjs", "node script.mjs --test"]) {
    await todo.toolResult("bash", false, command);
    assert.equal(await todo.settle(), undefined, command);
  }
  await todo.toolResult("bash", false, "node --test example.test.mjs");
  assert.equal((await todo.settle())?.continue, true);
});

test("pause clears authorization across compaction and background notifications", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Blocked work" });
  assert.equal((await todo.execute({ action: "pause" })).isError, true);
  assert.equal((await todo.execute({ action: "pause", reason: "User decision required" })).isError, false);
  await todo.compact();
  await todo.startRequest("extension");
  await todo.wake();
  assert.equal(await todo.settle(), undefined);
  assert.equal((await todo.execute({ action: "resume", ids: [1] })).isError, true);
  await todo.startRequest();
  assert.equal((await todo.execute({ action: "resume", ids: [1] })).isError, false);
  assert.equal((await todo.settle())?.continue, true);
});

test("unrelated requests and interruptions do not inherit continuation scope", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Old work" });
  await todo.compact();
  await todo.startRequest();
  assert.equal(await todo.settle(), undefined);
  await todo.execute({ action: "resume", ids: [1] });
  await todo.wake("unrelated-extension");
  assert.equal(await todo.settle(), undefined);
  await todo.startRequest();
  await todo.execute({ action: "resume", ids: [1] });
  await todo.settle({ outcome: "aborted" });
  await todo.wake();
  assert.equal(await todo.settle(), undefined);
});

test("resume rejects invalid selections atomically and never reopens closed tasks", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Open work" });
  await todo.execute({ action: "add", text: "Verified work" });
  await todo.execute({ action: "toggle", id: 2 });
  await todo.startRequest();
  for (const ids of [[], [1, 99], [1, 2]]) {
    assert.equal((await todo.execute({ action: "resume", ids })).isError, true);
    assert.equal(await todo.settle(), undefined);
  }
  assert.deepEqual((await todo.execute({ action: "list" })).details.todos.map((item: any) => item.status), ["open", "done"]);
});

test("resume cannot reset continuation credit or override a user dialog", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  await todo.execute({ action: "add", text: "Blocked work" });
  assert.equal((await todo.settle())?.continue, true);
  await todo.execute({ action: "resume", ids: [1] });
  assert.equal(await todo.settle(), undefined);
  await todo.startDialog();
  assert.equal((await todo.execute({ action: "resume", ids: [1] })).isError, true);
  assert.equal(await todo.settle(), undefined);
});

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

test("picker quotes an open todo without sending or interrupting work", async () => {
  const todo = createTodoTool();
  await todo.startRequest();
  for (const text of ["First", "Closed", "Dropped", "Run\ntests"]) await todo.execute({ action: "add", text });
  await todo.execute({ action: "toggle", id: 2 });
  await todo.execute({ action: "deprecate", id: 3 });
  await todo.openPicker();
  assert.match(todo.widget()!, /#1: First/);
  assert.doesNotMatch(todo.widget()!, /Closed|Dropped/);
  todo.key("\x1b[B");
  assert.deepEqual(todo.key("\r"), { consume: true });
  assert.equal(todo.draft(), "Status?\n> Todo #4: Run tests\n");
  assert.equal(todo.widget(), undefined);
  assert.equal(todo.key("\r"), undefined);
  assert.equal((await todo.settle())?.continue, true);
});

test("picker handles no work, cancellation, stale selection and incoming dialogs", async () => {
  const todo = createTodoTool();
  await todo.runCommand("todos", "pick");
  assert.equal(todo.getNotification(), "No open todos");
  await todo.execute({ action: "add", text: "One" });
  await todo.runCommand("todos", "pick");
  assert.deepEqual(todo.key("\x1b"), { consume: true });
  assert.equal(todo.widget(), undefined);
  await todo.openPicker();
  await todo.execute({ action: "clear" });
  await todo.execute({ action: "add", text: "Replacement" });
  todo.key("\r");
  assert.equal(todo.draft(), "Status?");
  await todo.openPicker();
  await todo.startDialog();
  assert.equal(todo.widget(), undefined);
  assert.equal(todo.key("\r"), undefined);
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
    registerShortcut: () => {},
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
