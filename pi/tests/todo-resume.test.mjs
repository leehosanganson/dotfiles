import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageRoot = process.env.PI_PACKAGE_DIR ?? resolve(
  dirname(realpathSync(execFileSync("which", ["pi"], { encoding: "utf8" }).trim())),
  "../lib/node_modules/pi-monorepo",
);
const { loadExtensions } = await import(pathToFileURL(resolve(packageRoot, "dist/core/extensions/loader.js")));

test("answered task selection restores resume without a repeated user message", async () => {
  const { extensions, errors } = await loadExtensions([
    fileURLToPath(new URL("../.pi/agent/extensions/todo.ts", import.meta.url)),
  ], process.cwd());
  assert.deepEqual(errors, []);
  const tool = extensions[0].tools.get("todo").definition;
  const ctx = { mode: "tui", ui: { setStatus() {} } };
  const emit = async (name, event = {}) => {
    let result;
    for (const handler of extensions[0].handlers.get(name) ?? []) {
      result = await handler({ type: name, ...event }, ctx) ?? result;
    }
    return result;
  };
  const execute = (params) => tool.execute("todo", params, undefined, undefined, ctx);
  const start = async () => {
    await emit("input", { source: "interactive" });
    await emit("before_agent_start", { messageType: "user" });
  };
  const settle = () => emit("agent_before_settle", {
    outcome: "completed", continue: false,
    context: { pendingMessages: [], contextMessages: [{ role: "assistant", stopReason: "stop" }] },
  });
  const question = async (id) => {
    await emit("tool_call", { toolName: "ask_user_question", toolCallId: id, input: {} });
    await emit("ui_prompt_start");
    await emit("ui_prompt_end");
  };
  const answer = (id, details = { cancelled: false, answers: [{ answer: "Resume beta" }] }, isError = false) =>
    emit("tool_result", { toolName: "ask_user_question", toolCallId: id, input: {}, details, isError, content: [] });

  await start();
  await execute({ action: "add", text: "Three-service beta" });
  await start();
  await question("answer");
  assert.equal((await execute({ action: "resume", id: 1 })).isError, true);
  await answer("answer");
  assert.equal((await execute({ action: "resume", id: 1 })).isError, false);
  assert.equal((await settle())?.continue, true);
  await question("budget");
  await answer("budget");
  assert.equal(await settle(), undefined, "answer must not reset continuation credit");

  for (const boundary of ["cancelled", "empty", "error", "wrong-id", "pause", "aborted", "new-request"]) {
    await start();
    await question(boundary);
    if (boundary === "pause") await execute({ action: "pause", reason: "Approval required" });
    if (boundary === "aborted") await emit("agent_before_settle", { outcome: "aborted" });
    if (boundary === "new-request") await start();
    await answer(boundary === "wrong-id" ? "unmatched" : boundary,
      boundary === "cancelled" ? { cancelled: true, answers: [] } :
      boundary === "empty" ? { cancelled: false, answers: [] } : undefined,
      boundary === "error");
    if (boundary === "new-request") {
      assert.equal(await settle(), undefined, "old answer must not attach old scope");
    } else {
      assert.equal((await execute({ action: "resume", id: 1 })).isError, true, boundary);
    }
  }
});

test("Pi loader exposes resume and reattaches open work after a compaction-style request", async () => {
  const { extensions, errors } = await loadExtensions([
    fileURLToPath(new URL("../.pi/agent/extensions/todo.ts", import.meta.url)),
  ], process.cwd());
  assert.deepEqual(errors, []);
  const extension = extensions[0];
  const tool = extension.tools.get("todo").definition;
  assert.match(JSON.stringify(tool.parameters), /resume/);
  const ctx = {
    mode: "tui",
    sessionManager: { getBranch: () => [{ type: "message", message: {
      role: "toolResult", toolName: "todo", details: {
        todos: [{ id: 7, text: "Verify pending change", status: "open" }], nextId: 8,
      },
    } }] },
    ui: { setStatus() {} },
  };
  const emit = async (name, event = {}) => {
    let result;
    for (const handler of extension.handlers.get(name) ?? []) {
      result = await handler({ type: name, ...event }, ctx) ?? result;
    }
    return result;
  };
  await emit("session_start");
  await emit("input", { source: "extension", text: "Resume after compaction" });
  await emit("before_agent_start", { messageType: "user", prompt: "Resume after compaction" });
  const settled = {
    outcome: "completed", continue: false,
    context: { pendingMessages: [], contextMessages: [{ role: "assistant", stopReason: "stop" }] },
  };
  assert.equal(await emit("agent_before_settle", settled), undefined);
  const result = await tool.execute("resume", { action: "resume", ids: [7] }, undefined, undefined, ctx);
  assert.equal(result.isError, false);
  assert.equal(result.details.todos[0].status, "open");
  assert.equal((await emit("agent_before_settle", settled))?.continue, true);
  assert.equal(await emit("agent_before_settle", settled), undefined);

  await emit("session_compact", { reason: "manual", willRetry: false });
  await emit("input", { source: "extension", text: "Resume after compaction" });
  const compactStart = await emit("before_agent_start", { messageType: "user", prompt: "Resume after compaction" });
  assert.match(compactStart.message.content, /#7: Verify pending change/);
  assert.equal(await emit("agent_before_settle", settled), undefined);

  const wake = await emit("before_agent_start", {
    messageType: "custom", message: { customType: "subagent-notify", content: "Review completed" },
  });
  assert.match(wake.message.content, /#7: Verify pending change/);
  assert.equal((await emit("agent_before_settle", settled))?.continue, true);
  await emit("before_agent_start", {
    messageType: "custom", message: { customType: "subagent-notify", content: "Second result" },
  });
  assert.equal((await emit("agent_before_settle", settled))?.continue, true);
  await emit("session_compact");
  await emit("input", { source: "extension" });
  await emit("before_agent_start", { messageType: "user", prompt: "Continue" });
  assert.equal(await emit("agent_before_settle", settled), undefined);

  const paused = await tool.execute("pause", { action: "pause", reason: "User decision required" }, undefined, undefined, ctx);
  assert.equal(paused.isError, false);
  await emit("before_agent_start", {
    messageType: "custom", message: { customType: "subagent-notify", content: "Unrelated result" },
  });
  assert.equal(await emit("agent_before_settle", settled), undefined);
  assert.equal((await tool.execute("resume", { action: "resume", ids: [7] }, undefined, undefined, ctx)).isError, true);
});

test("todo changes made inside codemode survive a session reload", async () => {
  const { extensions, errors, runtime } = await loadExtensions([
    fileURLToPath(new URL("../.pi/agent/extensions/todo.ts", import.meta.url)),
  ], process.cwd());
  assert.deepEqual(errors, []);
  const saved = [];
  runtime.appendEntry = (customType, data) => saved.push({ type: "custom", customType, data });
  let branch = [];
  const ctx = { mode: "tui", sessionManager: { getBranch: () => branch }, ui: { setStatus() {} } };
  const emit = async (name, event = {}) => {
    for (const handler of extensions[0].handlers.get(name) ?? []) await handler({ type: name, ...event }, ctx);
  };
  const tool = extensions[0].tools.get("todo").definition;
  const nested = { todos: [{ id: 1, text: "Write tests", status: "done" }, { id: 2, text: "Fix bug", status: "open" }], nextId: 3 };
  await emit("tool_result", { toolName: "todo", toolCallId: "top", details: { todos: [], nextId: 1 } });
  assert.equal(saved.length, 0, "top-level results already carry their list");
  await emit("tool_result", { toolName: "todo", toolCallId: "inner", parentToolCallId: "codemode-1", details: nested });
  assert.equal(saved.length, 1);
  branch = [
    { type: "message", message: { role: "toolResult", toolName: "todo", details: { todos: [{ id: 1, text: "Write tests", status: "open" }], nextId: 2 } } },
    ...saved,
    { type: "message", message: { role: "toolResult", toolName: "codemode", details: {} } },
  ];
  await emit("session_start");
  const listed = await tool.execute("list", { action: "list" }, undefined, undefined, ctx);
  assert.deepEqual(listed.details.todos.map(({ id, status }) => [id, status]), [[1, "done"], [2, "open"]]);
  assert.equal(listed.details.nextId, 3);
});
