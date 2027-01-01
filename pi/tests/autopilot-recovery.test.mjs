import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = process.env.PI_PACKAGE_DIR ?? resolve(
  dirname(realpathSync(execFileSync("which", ["pi"], { encoding: "utf8" }).trim())),
  "../lib/node_modules/pi-monorepo",
);
const { loadExtensions } = await import(pathToFileURL(resolve(root, "dist/core/extensions/loader.js")));

async function harness() {
  const { extensions, errors, runtime } = await loadExtensions([
    fileURLToPath(new URL("../.pi/agent/extensions/autopilot.ts", import.meta.url)),
  ], process.cwd());
  assert.deepEqual(errors, []);
  runtime.sendMessage = () => {};
  const cwd = fileURLToPath(new URL("../.pi/agent/", import.meta.url));
  const skillPath = skill => resolve(cwd, "skills", skill, "SKILL.md");
  runtime.getCommands = () => ["autopilot", "stage-plan", "stage-build", "delegate"].map(skill => ({
    name: `skill:${skill}`, source: "skill", sourceInfo: { path: skillPath(skill) },
  }));
  const emit = async (name, event = {}) => {
    let result;
    for (const handler of extensions[0].handlers.get(name) ?? []) {
      result = await handler({ type: name, ...event }, { cwd }) ?? result;
    }
    return result;
  };
  const result = (toolName, input, details, isError = false) => emit("tool_result", {
    toolName, input, details, isError, content: [],
  });
  return {
    emit, result,
    start: (prompt = "/skill:autopilot Continue the task") => emit("before_agent_start", { messageType: "user", prompt }),
    read: (skill) => emit("tool_result", {
      toolName: "read", toolCallId: skill, input: { path: skillPath(skill) }, isError: false,
      content: [{ type: "text", text: readFileSync(skillPath(skill), "utf8") }],
    }),
    call: (toolName, input = {}) => emit("tool_call", { toolName, input }),
    settle: (overrides = {}) => emit("agent_before_settle", {
      outcome: "completed", continue: false,
      context: { pendingMessages: [], contextMessages: [{ role: "assistant", stopReason: "stop" }] },
      ...overrides,
    }),
    launch: (isError = false) => result("subagent", { agent: "worker" }, {
      mode: "single", asyncId: "real-child", results: [],
    }, isError),
  };
}

test("stage evidence stays scoped to the current request", async () => {
  const h = await harness();
  await h.start();
  await h.read("stage-plan");
  await h.read("stage-build");
  assert.equal(await h.call("write"), undefined);
  await h.start("/skill:autopilot Unrelated task");
  assert.match((await h.call("write"))?.reason ?? "", /stage-plan/);
});

test("missing guidance gets one recovery turn even after the skill read", async () => {
  const h = await harness();
  await h.start();
  await h.call("write", { path: "app.ts" });
  await h.read("autopilot");
  const recovery = await h.settle();
  assert.equal(recovery?.continue, true);
  assert.match(recovery.entries[0].content, /write/);
  assert.match(recovery.entries[0].content, /approval/);
  assert.equal(await h.settle(), undefined);
});

test("the actual blocked-tool error preserves recovery until the retry", async () => {
  const h = await harness();
  await h.start();
  const input = { path: "app.ts" };
  const blocked = await h.call("write", input);
  assert.equal(blocked?.block, true);
  await h.emit("tool_result", {
    toolName: "write", input, isError: true,
    content: [{ type: "text", text: blocked.reason }],
  });
  await h.read("stage-plan");
  assert.equal((await h.settle())?.continue, true);
  await h.emit("before_agent_start", {
    messageType: "custom", message: { customType: "autopilot-recovery" },
  });
  await h.call("write", input);
  assert.equal((await h.settle())?.continue, true);
  await h.call("write", input);
  assert.equal(await h.settle(), undefined);
});

test("different missing skills recover but identical blocks cannot loop", async () => {
  const h = await harness();
  await h.start("/skill:autopilot Fix");
  await h.call("write");
  assert.equal((await h.settle())?.continue, true);
  await h.call("write");
  assert.equal(await h.settle(), undefined);
  await h.read("stage-plan");
  await h.call("write");
  assert.equal((await h.settle())?.continue, true);
});

test("successful retried action clears recovery", async () => {
  const h = await harness();
  await h.start();
  await h.call("write");
  for (const skill of ["autopilot", "stage-plan", "stage-build"]) await h.read(skill);
  await h.launch();
  assert.equal(await h.call("write"), undefined);
  await h.result("write", { path: "app.ts" });
  assert.equal(await h.settle(), undefined);
});

for (const boundary of ["dialog", "pause", "error", "failed-launch", "new-request"]) {
  test(`${boundary} cancels recovery`, async () => {
    const h = await harness();
    await h.start();
    await h.call("write");
    if (boundary === "dialog") await h.emit("ui_prompt_start");
    if (boundary === "pause") await h.result("todo", { action: "pause", reason: "Approval required" });
    if (boundary === "error") await h.settle({ outcome: "error" });
    if (boundary === "failed-launch") await h.launch(true);
    if (boundary === "new-request") await h.start("Explain something else");
    assert.equal(await h.settle(), undefined);
  });
}

test("queued messages and other continuations take precedence", async () => {
  const h = await harness();
  await h.start();
  await h.call("write");
  assert.equal(await h.settle({ continue: true }), undefined);
  assert.equal(await h.settle({ context: { pendingMessages: [{}], contextMessages: [] } }), undefined);
  assert.equal((await h.settle())?.continue, true);
});

test("a failed contributor does not manufacture a guidance recovery", async () => {
  const h = await harness();
  await h.start();
  for (const skill of ["stage-plan", "stage-build"]) await h.read(skill);
  await h.launch(true);
  assert.equal(await h.settle(), undefined);
});
