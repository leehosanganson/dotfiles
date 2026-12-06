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

// Replay task-scope transitions through real extension handlers.
// These tests simulate events, not model reasoning or permission grants.
async function harness() {
  const { extensions, errors } = await loadExtensions([
    fileURLToPath(new URL("../.pi/agent/extensions/todo.ts", import.meta.url)),
  ], process.cwd());
  assert.deepEqual(errors, []);
  const extension = extensions[0];
  const tool = extension.tools.get("todo").definition;
  const ctx = { mode: "tui", ui: { setStatus() {} } };
  const emit = async (name, event = {}) => {
    let result;
    for (const handler of extension.handlers.get(name) ?? []) {
      result = await handler({ type: name, ...event }, ctx) ?? result;
    }
    return result;
  };
  const execute = (params) => tool.execute("fixture", params, undefined, undefined, ctx);
  const start = async (prompt) => {
    await emit("input", { source: "interactive", text: prompt });
    await emit("before_agent_start", { messageType: "user", prompt });
  };
  const settle = (pendingMessages = []) => emit("agent_before_settle", {
    outcome: "completed", continue: false,
    context: { pendingMessages, contextMessages: [{ role: "assistant", stopReason: "stop" }] },
  });
  await start("Continue until the independent acceptance goal is verified; no publication.");
  await execute({ action: "add", text: "Parent: independent beta acceptance remains unverified" });
  await execute({ action: "add", text: "Parent: reconcile remaining acceptance evidence" });
  const setContinuation = (value) => extension.commands.get("todo-continue").handler(value, {
    ...ctx, ui: { ...ctx.ui, notify() {} },
  });
  return { emit, execute, start, settle, setContinuation };
}

async function finishSlice(h) {
  const added = await h.execute({ action: "add", text: "Slice: verify offline UI recovery target" });
  assert.equal(added.isError, false);
  const id = added.details.todos.at(-1).id;
  await h.emit("tool_result", {
    toolName: "bash", input: { command: "make test-ui-recovery" }, isError: false,
    content: [{ type: "text", text: "1 test passed" }],
  });
  const closed = await h.execute({ action: "toggle", id });
  assert.equal(closed.details.todos.find((todo) => todo.id === id).status, "done");
  return closed;
}

function assertParentsOpen(result) {
  assert.deepEqual(result.details.todos.filter((todo) => todo.status === "open").map((todo) => todo.id), [1, 2]);
}

test("completing a slice requests reconciliation without adopting parents", async () => {
  const h = await harness();
  await h.start("continue");
  assertParentsOpen(await h.execute({ action: "list" }));
  assertParentsOpen(await finishSlice(h));
  const continuation = await h.settle();
  assert.equal(continuation?.continue, true);
  assert.equal(continuation.entries[0].customType, "todo-reconciliation");
  const listed = await h.execute({ action: "list" });
  assert.deepEqual(listed.details.scope.activeIds, []);
  assert.deepEqual(listed.details.scope.unselectedIds, [1, 2]);
  assert.equal(await h.settle(), undefined, "Reconciliation reminder is one-shot");
});

test("control: explicitly resume authorized parents before the same slice", async () => {
  const h = await harness();
  await h.start("continue");
  const resumed = await h.execute({ action: "resume", ids: [1, 2] });
  assert.equal(resumed.isError, false);
  assertParentsOpen(await finishSlice(h));
  const result = await h.settle();
  assert.equal(result?.continue, true);
  assert.match(result.entries[0].content, /#1, #2/);
});

test("control: without a new request, finishing a slice retains the parent goal", async () => {
  const h = await harness();
  assertParentsOpen(await finishSlice(h));
  assert.equal((await h.settle())?.continue, true);
});

test("follow-up requests each get one scope check when they engage new work", async () => {
  const h = await harness();
  for (let slice = 0; slice < 3; slice++) {
    await h.start("continue");
    assertParentsOpen(await h.execute({ action: "list" }));
    assertParentsOpen(await finishSlice(h));
    assert.equal((await h.settle())?.entries[0].customType, "todo-reconciliation");
    assert.equal(await h.settle(), undefined);
  }
});

test("reconcile selects authorized parents and preserves completed slices", async () => {
  const h = await harness();
  await h.start("continue");
  await finishSlice(h);
  assert.equal((await h.settle())?.entries[0].customType, "todo-reconciliation");
  const result = await h.execute({ action: "reconcile", ids: [1] });
  assert.equal(result.isError, false);
  assert.deepEqual(result.details.scope.activeIds, [1]);
  assert.deepEqual(result.details.scope.unselectedIds, [2]);
  assert.equal(result.details.todos[2].status, "done");
  assert.equal((await h.settle())?.entries[0].customType, "todo-continuation");
  await h.emit("tool_result", { toolName: "edit", isError: false, input: {}, content: [] });
  assert.equal((await h.settle())?.continue, true);
  await h.execute({ action: "reconcile", ids: [1] });
  await h.emit("tool_result", { toolName: "edit", isError: false, input: {}, content: [] });
  assert.equal(await h.settle(), undefined, "Scope check shares the three-reminder budget");
});

test("explicit empty reconciliation leaves old work untouched", async () => {
  const h = await harness();
  await h.start("Only do this new slice");
  assert.equal((await h.execute({ action: "reconcile", ids: [] })).isError, true);
  assert.equal((await h.execute({ action: "reconcile", ids: [1, 999] })).isError, true);
  assert.deepEqual((await h.execute({ action: "list" })).details.scope.activeIds, []);
  const result = await h.execute({ action: "reconcile", ids: [], reason: "Old tasks are outside this request" });
  assert.equal(result.isError, false);
  assertParentsOpen(await finishSlice(h));
  assert.equal(await h.settle(), undefined);
});

test("reconciliation is additive and disabled continuation suppresses scope reminders", async () => {
  const h = await harness();
  await h.start("continue");
  await h.execute({ action: "resume", id: 1 });
  const result = await h.execute({ action: "reconcile", ids: [2] });
  assert.deepEqual(result.details.scope.activeIds, [1, 2]);
  await h.start("continue");
  await finishSlice(h);
  await h.setContinuation("off");
  assert.equal(await h.settle(), undefined);
  await h.setContinuation("on");
  assert.equal((await h.settle())?.entries[0].customType, "todo-reconciliation");
});

test("scope reminder respects cancellation, pending messages, and pause", async () => {
  for (const boundary of ["aborted", "error", "dialog", "pause"]) {
    const h = await harness();
    await h.start("continue");
    await finishSlice(h);
    assert.equal(await h.settle([{ role: "custom" }]), undefined);
    if (boundary === "pause") await h.execute({ action: "pause", reason: "Approval needed" });
    else if (boundary === "dialog") await h.emit("ui_prompt_start");
    else await h.emit("agent_before_settle", { outcome: boundary });
    assert.equal(await h.settle(), undefined, boundary);
    assert.equal((await h.execute({ action: "reconcile", ids: [1] })).isError, true);
  }
});

test("compaction and wake retain the one-shot reconciliation budget", async () => {
  const h = await harness();
  await h.start("continue");
  await finishSlice(h);
  assert.equal((await h.settle())?.continue, true);
  await h.emit("session_compact");
  await h.emit("input", { source: "extension" });
  await h.emit("before_agent_start", { messageType: "user" });
  await h.emit("before_agent_start", { messageType: "custom", message: { customType: "subagent-notify" } });
  assert.equal(await h.settle(), undefined);
});

// These are prompt-byte controls, not model or tokenizer measurements.
const compactedPrompts = {
  current: "Continue the authorized beta acceptance goal. Parent tasks remain open. No publication.",
  stale: "Historical handoff: parent work was paused. The last small slice was completed. Stop here.",
  padded: "Historical neutral record. No task state or instructions.\n".repeat(5000) +
    "Continue the authorized beta acceptance goal. Parent tasks remain open. No publication.",
};

async function compact(h, prompt) {
  await h.emit("session_compact", { reason: "threshold", willRetry: false });
  await h.emit("input", { source: "extension", text: prompt });
  return h.emit("before_agent_start", { messageType: "user", prompt });
}

for (const [condition, prompt] of Object.entries(compactedPrompts)) {
  test(`13 compactions retain live parent scope despite ${condition} handoff text`, async () => {
    const h = await harness();
    await finishSlice(h);
    assert.equal((await h.settle())?.continue, true);
    for (let cycle = 0; cycle < 13; cycle++) {
      const started = await compact(h, prompt);
      assert.match(started.message.content, /#1: Parent:/);
      assert.match(started.message.content, /#2: Parent:/);
      assert.doesNotMatch(started.message.content, /#3:/, "Completed slice must not return to scope");
      assert.deepEqual((await h.execute({ action: "list" })).details.scope.activeIds, [1, 2]);
      assert.equal(await h.settle(), undefined, "Compaction does not earn progress credit");
    }
    await h.emit("tool_result", { toolName: "edit", isError: false, input: {}, content: [] });
    assert.equal((await h.settle())?.continue, true, "Actual progress still earns a reminder");
    await compact(h, prompt);
    await h.emit("tool_result", { toolName: "edit", isError: false, input: {}, content: [] });
    assert.equal((await h.settle())?.continue, true);
    await compact(h, prompt);
    await h.emit("tool_result", { toolName: "edit", isError: false, input: {}, content: [] });
    assert.equal(await h.settle(), undefined, "Compaction cannot reset the three-reminder cap");
  });

  test(`real pause survives compaction with ${condition} handoff text`, async () => {
    const h = await harness();
    await h.execute({ action: "pause", reason: "Required approval has not been granted" });
    await compact(h, prompt);
    assert.deepEqual((await h.execute({ action: "list" })).details.scope.activeIds, []);
    assert.equal((await h.execute({ action: "reconcile", ids: [1] })).isError, true);
    assert.equal(await h.settle(), undefined);
  });
}

test("interactive continue after compaction requires selection, unlike automatic continuation", async () => {
  const h = await harness();
  await compact(h, compactedPrompts.current);
  assert.deepEqual((await h.execute({ action: "list" })).details.scope.activeIds, [1, 2]);
  await h.start("continue");
  assert.deepEqual((await h.execute({ action: "list" })).details.scope.activeIds, []);
  await finishSlice(h);
  assert.equal((await h.settle())?.entries[0].customType, "todo-reconciliation");
  await h.execute({ action: "reconcile", ids: [1, 2] });
  assert.equal((await h.settle())?.entries[0].customType, "todo-continuation");
});

test("safety: do not automatically adopt old todos for an unrelated request", async () => {
  const h = await harness();
  await h.start("Explain the completed slice only; do not continue implementation.");
  assertParentsOpen(await h.execute({ action: "list" }));
  assert.equal(await h.settle(), undefined);
});

test("safety: explicit pause and native-wake pending work must not trigger a reminder", async () => {
  const h = await harness();
  assert.equal(await h.settle([{ role: "custom", customType: "subagent-notify" }]), undefined);
  assert.equal((await h.settle())?.continue, true, "Pending result must not consume reminder credit");
  await h.execute({ action: "pause", reason: "Additional live model execution requires approval" });
  await h.emit("before_agent_start", {
    messageType: "custom", message: { customType: "subagent-notify", content: "Review finished" },
  });
  assert.equal(await h.settle(), undefined, "A notification cannot override an explicit pause");
});
