import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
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
  const emit = async (name, event) => {
    let result;
    for (const handler of extensions[0].handlers.get(name) ?? []) {
      result = await handler({ type: name, ...event }, {}) ?? result;
    }
    return result;
  };
  return {
    start: (prompt) => emit("before_agent_start", { messageType: "user", prompt }),
    read: (skill) => emit("tool_result", { toolName: "read", input: { path: `/skills/${skill}/SKILL.md` }, content: [] }),
    call: (toolName, input = {}) => emit("tool_call", { toolName, input }),
  };
}

test("ordinary edits do not automatically force a lifecycle", async () => {
  const h = await harness();
  await h.start("Fix a typo");
  assert.equal(await h.call("edit", { path: "README.md" }), undefined);
});

test("active lifecycle checks stages without requiring a contributor launch", async () => {
  const h = await harness();
  await h.start("/skill:autopilot Refactor");
  assert.match((await h.call("edit"))?.reason ?? "", /stage-plan/);
  await h.read("stage-plan");
  await h.read("stage-build");
  assert.equal(await h.call("edit"), undefined);
});
