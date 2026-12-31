import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import piSystemOneExtension from "../src/extension.ts";

it("never gates or rewrites tools and does not register mandatory child policies", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "so-advisory-extension-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  const fetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetch;
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.PI_CODING_AGENT_DIR = dir;
  writeFileSync(join(dir, "pi-system-one.json"), '{"advisoryEnabled":false}');
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw new Error("unavailable");
  };
  const handlers: Record<string, ((event: never, ctx: never) => unknown)[]> =
    {};
  piSystemOneExtension({
    registerTool: () => {},
    registerCommand: () => {},
    on: (name: string, handler: (typeof handlers)[string][number]) => {
      (handlers[name] ??= []).push(handler);
    },
  } as never);
  assert.equal(handlers.before_agent_start, undefined);
  assert.ok(handlers.session_shutdown.length > 0);
  const ctx = { cwd: dir } as never;
  for (const toolName of [
    "read",
    "write",
    "bash",
    "subagent",
    "subagent_launch",
    "system_one",
  ]) {
    const input = Object.freeze({
      path: "a.ts",
      command: "rm -rf example",
      agent: "worker",
      task: "Test",
      model: "chosen-model",
    });
    const snapshot = { ...input };
    for (const handler of handlers.tool_call) {
      assert.equal(
        await handler({ toolName, toolCallId: toolName, input } as never, ctx),
        undefined,
      );
    }
    assert.deepEqual(input, snapshot);
  }
  for (const shutdown of handlers.session_shutdown) await shutdown({} as never, ctx);
  assert.equal(requests, 0);
});
