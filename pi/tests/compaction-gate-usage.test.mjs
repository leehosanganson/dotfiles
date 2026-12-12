// The compaction gate's decision call is real model spend, so it must leave a usage entry the harness counts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { summarizeUsage } from "./autopilot-harness.mjs";

const packageRoot = process.env.PI_PACKAGE_DIR ?? resolve(
  dirname(realpathSync(execFileSync("which", ["pi"], { encoding: "utf8" }).trim())),
  "../lib/node_modules/pi-monorepo",
);
const { createExtensionRuntime, loadExtensions } = await import(pathToFileURL(resolve(packageRoot, "dist/core/extensions/loader.js")));

// A minimal OpenAI-compatible endpoint that streams one answer with usage, or fails.
async function gateway(t, { status = 200, answer = "false" } = {}) {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      if (status !== 200) { response.writeHead(status, { "content-type": "application/json" }); response.end('{"error":{"message":"boom"}}'); return; }
      response.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (data) => response.write(`data: ${JSON.stringify(data)}\n\n`);
      chunk({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: answer } }] });
      chunk({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
      chunk({ id: "c", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 900, completion_tokens: 1, total_tokens: 901 } });
      response.end("data: [DONE]\n\n");
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}/v1`;
}

async function settle(t, baseUrl) {
  const runtime = createExtensionRuntime();
  const entries = [];
  runtime.appendEntry = (customType, data) => entries.push({ type: "custom", customType, data });
  const { extensions, errors } = await loadExtensions(
    [fileURLToPath(new URL("../.pi/agent/extensions/auto-context-compact.ts", import.meta.url))], process.cwd(), undefined, runtime);
  assert.deepEqual(errors, []);
  const model = { id: "chatgpt/gpt-6-luna", name: "stub", provider: "litellm", api: "openai-completions", baseUrl, reasoning: false,
    input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100 };
  let compacted = false;
  const ctx = { model, isIdle: () => true, hasPendingMessages: () => false, getContextUsage: () => ({ tokens: 800 }),
    modelRegistry: { getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "test", headers: {} }) },
    sessionManager: { getBranch: () => [] }, compact: () => { compacted = true; } };
  for (const handler of extensions[0].handlers.get("agent_settled")) await handler({ type: "agent_settled" }, ctx);
  for (let i = 0; i < 200 && !entries.length; i++) await new Promise((done) => setTimeout(done, 10));
  return { entries, compacted };
}

test("a compaction decision call records its usage, and the harness counts it as that model", async (t) => {
  const { entries, compacted } = await settle(t, await gateway(t));
  assert.equal(compacted, false);
  assert.deepEqual(entries, [{ type: "custom", customType: "compaction-gate-usage",
    data: { model: "chatgpt/gpt-6-luna", input: 900, cacheRead: 0, output: 1 } }]);
  assert.deepEqual(summarizeUsage([entries]), { "chatgpt/gpt-6-luna": { calls: 1, input: 900, cacheRead: 0, output: 1 } });
});

test("a failed compaction decision call is still recorded and never compacts", async (t) => {
  const { entries, compacted } = await settle(t, await gateway(t, { status: 500 }));
  assert.equal(compacted, false);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].customType, "compaction-gate-usage");
  assert.equal(entries[0].data.model, "chatgpt/gpt-6-luna");
});
