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
});
