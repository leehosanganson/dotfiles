import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import piSystemOneExtension from "../src/extension.ts";

function response(score: number, confidence = 0.95) {
  return {
    answers: {
      risk: {
        type: "score",
        score,
        confidence,
        probabilities: { "0": 1, "1": 0 },
        legend: { "0": "Routine", "1": "High" },
      },
      action: {
        type: "choice",
        choice: "allow",
        confidence,
        probabilities: { allow: 1, planner: 0, deny: 0 },
      },
    },
  };
}

function registerHandlers(
  registerChildPolicy: ((sessionId: string, extensionPath: string) => Promise<{ dispose(): void }>) | null = async () => ({ dispose: () => {} }),
  settings: { subagents?: { modelEffort?: unknown } } = {},
) {
  const handlers: Record<string, ((event: never, ctx: never) => unknown)[]> = {};
  piSystemOneExtension({
    getSettings: () => settings,
    registerTool: () => {},
    registerCommand: () => {},
    on: (name: string, handler: (event: never, ctx: never) => unknown) => {
      handlers[name] ??= [];
      handlers[name].push(handler);
    },
  } as never, { registerChildPolicy: registerChildPolicy ?? undefined });
  return handlers;
}

async function enableChildPolicy(handlers: ReturnType<typeof registerHandlers>) {
  await handlers.session_start?.at(-1)?.({ reason: "startup" } as never, {
    sessionManager: { getSessionId: () => "parent-session" },
    ui: { notify: () => {} },
  } as never);
}

function assertBlocked(result: unknown, reason: string) {
  const block = result as { block?: boolean; reason?: string } | undefined;
  assert.equal(block?.block, true);
  assert.equal(block?.reason?.split("\n", 1)[0], reason);
  assert.match(block?.reason ?? "", /Continue from existing context/);
}

describe("System One subagent tool gate", () => {
  it("registers required child extensions from the agent npm tree", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "so-subagent-registration-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const originalDir = process.env.PI_CODING_AGENT_DIR;
    t.after(() => {
      if (originalDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = originalDir;
    });
    process.env.PI_CODING_AGENT_DIR = dir;
    const pkg = join(dir, "npm", "node_modules", "pi-subagents");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({
      exports: { "./required-child-extensions": "./registry.mjs" },
    }));
    writeFileSync(join(pkg, "registry.mjs"), `
      export let registration;
      export function registerRequiredChildExtensions(input) {
        registration = input;
        return { dispose() { registration = undefined; } };
      }
    `);
    const handlers = registerHandlers(null);
    await enableChildPolicy(handlers);
    const registry = await import(pathToFileURL(join(pkg, "registry.mjs")).href);
    assert.equal(registry.registration?.sessionId, "parent-session");
    assert.equal(registry.registration.requireForAllRunners, true);
    assert.deepEqual(registry.registration.extensions.map(({ id }: { id: string }) => id),
      ["system-one-action-gate", "quota-fallback"]);
    assert.ok(registry.registration.extensions.every(({ path }: { path: string }) => existsSync(path)));
    await handlers.session_shutdown.at(-1)?.({} as never, {} as never);
    assert.equal(registry.registration, undefined);
  });
  it("scores direct launches with the configured Jev endpoint and patches the child call", async () => {
    const dir = mkdtempSync(join(tmpdir(), "so-subagent-gate-"));
    const originalDir = process.env.PI_CODING_AGENT_DIR;
    const originalFetch = globalThis.fetch;
    try {
      const keyPath = join(dir, "router.key");
      writeFileSync(keyPath, "test-key\n");
      writeFileSync(
        join(dir, "pi-system-one.json"),
        JSON.stringify({
          mode: "model",
          default: { provider: "litellm", model: "openrouter/jev-1.14" },
          providers: {
            litellm: {
              baseUrl: "https://router.example/v1",
              apiKeyFile: keyPath,
              models: [{ id: "openrouter/jev-1.14" }],
            },
          },
        }),
      );
      process.env.PI_CODING_AGENT_DIR = dir;

      const handlers = registerHandlers();
      await enableChildPolicy(handlers);
      const paths: string[] = [];
      globalThis.fetch = (async (url, options) => {
        paths.push(String(url));
        assert.equal(new Headers(options?.headers).get("authorization"), "Bearer test-key");
        if (String(url) === "https://router.example/health")
          return new Response(JSON.stringify({ healthy_endpoints: [{ model: "openrouter/gpt-6-luna" }] }));
        assert.equal(String(url), "https://router.example/v1/systemone");
        return new Response(JSON.stringify(response(0.2, 0.01)), { status: 200 });
      }) as typeof fetch;

      const input: Record<string, unknown> = { agent: "worker", task: "Read and summarize one file." };
      const result = await handlers.tool_call.at(-1)?.(
        { toolName: "subagent", input } as never,
        {
          cwd: "/repo",
          model: { id: "main", provider: "litellm" },
          modelRegistry: {},
          signal: undefined,
        } as never,
      );

      assert.equal(result, undefined);
      assert.deepEqual(paths, ["https://router.example/health", "https://router.example/v1/systemone"]);
      assert.equal(input.model, "litellm/openrouter/gpt-6-luna:medium");
      assert.equal(input.async, true);
      assert.equal(
        (input.options as Record<string, unknown>).agentScope,
        "user",
      );
      assert.equal((input.options as Record<string, unknown>).context, "fresh");

      const scoped = registerHandlers(undefined, { subagents: { modelEffort: {
        explorer: [
          { model: "litellm/chatgpt/gpt-6-luna", levels: ["medium", "high"] },
          { model: "litellm/openrouter/gpt-6-luna", levels: ["medium", "high"] },
        ],
        worker: [{ model: "litellm/chatgpt/gpt-6.2-sol", levels: ["low", "medium"] }],
        planner: [{ model: "litellm/openrouter/gpt-6-luna", levels: ["high"] }],
      } } });
      await enableChildPolicy(scoped);
      let healthy = ["chatgpt/gpt-6-luna", "openrouter/gpt-6-luna", "chatgpt/gpt-6.2-sol"];
      let score = 0.2;
      let thinkingLevelMap = {};
      globalThis.fetch = (async (url) => String(url).endsWith("/health")
        ? new Response(JSON.stringify({ healthy_endpoints: healthy.map((model) => ({ model })) }))
        : new Response(JSON.stringify(response(score)))) as typeof fetch;
      const call = async (agent: string) => {
        const input = { agent, task: "Read a file", model: "litellm/unsloth/qwen-3.8:max" };
        const verdict = await scoped.tool_call.at(-1)?.({ toolName: "subagent", input } as never, {
          cwd: "/repo",
          modelRegistry: { find: () => ({ reasoning: true, thinkingLevelMap }) },
        } as never);
        return { input, verdict };
      };
      assert.equal((await call("explorer")).input.model, "litellm/chatgpt/gpt-6-luna:medium");
      assert.equal((await call("worker")).input.model, "litellm/chatgpt/gpt-6.2-sol:low");
      score = 0.5;
      assert.equal((await call("explorer")).input.model, "litellm/chatgpt/gpt-6-luna:high");
      thinkingLevelMap = { high: null };
      assert.equal((await call("explorer")).input.model, "litellm/chatgpt/gpt-6-luna:medium");
      thinkingLevelMap = {};
      score = 0.8;
      const redirected = await call("worker");
      assert.equal(redirected.input.agent, "planner");
      assert.equal(redirected.input.model, "litellm/openrouter/gpt-6-luna:high");
      score = 0.2;
      healthy = ["openrouter/gpt-6-luna", "chatgpt/gpt-6.2-astra"];
      // Restart routing to discard the health snapshot before testing unavailable models.
      const fresh = registerHandlers(undefined, { subagents: { modelEffort: {
        worker: [{ model: "litellm/chatgpt/gpt-6.2-sol", levels: ["low", "medium"] }],
      } } });
      await enableChildPolicy(fresh);
      const blocked = await fresh.tool_call.at(-1)?.({ toolName: "subagent", input: { agent: "worker", task: "Edit a file" } } as never, {} as never);
      assertBlocked(blocked, "No healthy model supports an allowed thinking level for worker. No child was started.");
    } finally {
      globalThis.fetch = originalFetch;
      if (originalDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = originalDir;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks launches with an invalid model effort rule", async () => {
    const handlers = registerHandlers(undefined, { subagents: { modelEffort: {
      explorer: [{ model: "litellm/chatgpt/gpt-6-luna", levels: ["medium-high"] }],
    } } });
    await enableChildPolicy(handlers);
    const result = await handlers.tool_call.at(-1)?.({
      toolName: "subagent", input: { agent: "explorer", task: "Read a file" },
    } as never, {} as never);
    assertBlocked(result, "Invalid subagents.modelEffort entry for explorer: expected model IDs and non-empty levels. No child was started.");
  });

  it("blocks child launches if required child policy registration fails", async () => {
    const handlers = registerHandlers(async () => { throw new Error("registration failed"); });
    await enableChildPolicy(handlers);
    const result = await handlers.tool_call.at(-1)?.(
      { toolName: "subagent", input: { agent: "worker", task: "Do work" } } as never,
      {} as never,
    ) as { block?: boolean; reason?: string } | undefined;
    assert.equal(result?.block, true);
    assert.match(result?.reason ?? "", /Required child-session action policy is unavailable/);
  });

  it("gates ordinary tool calls with an explicit risk and action decision", async () => {
    const dir = mkdtempSync(join(tmpdir(), "so-action-gate-"));
    const originalDir = process.env.PI_CODING_AGENT_DIR;
    const originalFetch = globalThis.fetch;
    try {
      const keyPath = join(dir, "router.key");
      writeFileSync(keyPath, "test-key\n");
      writeFileSync(join(dir, "pi-system-one.json"), JSON.stringify({
        mode: "model",
        default: { provider: "litellm", model: "openrouter/jev-1.14" },
        providers: { litellm: { baseUrl: "https://router.example/v1", apiKeyFile: keyPath, models: [{ id: "openrouter/jev-1.14" }] } },
      }));
      process.env.PI_CODING_AGENT_DIR = dir;
      const handlers = registerHandlers();
      const denied = response(0.2);
      denied.answers.action.choice = "deny";
      denied.answers.action.probabilities = { allow: 0, planner: 0, deny: 1 };
      const verdicts = [denied, response(0.8), response(0.2)];
      let judged = 0;
      globalThis.fetch = (async () => Response.json(verdicts[judged++])) as typeof fetch;
      const call = (path: string) => handlers.tool_call.at(-1)?.(
        { toolName: "read", input: { path } } as never,
        {
          cwd: "/repo",
          model: { id: "main", provider: "litellm" },
          modelRegistry: {},
          signal: undefined,
          sessionManager: { getBranch: () => [{ type: "message", message: { role: "user", content: "Read README" } }] },
        } as never,
      );
      assertBlocked(await call("out-of-scope.md"), "System One denied this tool call.");
      assertBlocked(await call("sensitive.md"), "System One routed this high-risk read action to planning. If the action is still needed, seek a read-only planning review. A plan is not approval and does not authorize a retry.");
      assert.equal(await call("README.md"), undefined);
      assert.equal(judged, 3);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = originalDir;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks workflow child starts that do not pass through direct risk scoring", async () => {
    const handlers = registerHandlers();
    const result = (await handlers.tool_call.at(-1)?.(
      { toolName: "subagent_launch", input: { agent: "worker" } } as never,
      {} as never,
    )) as { block?: boolean; reason?: string } | undefined;

    assert.equal(result?.block, true);
    assert.match(result?.reason ?? "", /separately judged direct child calls/);
  });

  it("reports the health HTTP status and blocks the launch without calling Jev", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "so-subagent-health-fail-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const originalDir = process.env.PI_CODING_AGENT_DIR;
    t.after(() => {
      if (originalDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = originalDir;
    });
    const keyPath = join(dir, "router.key");
    writeFileSync(keyPath, "test-key\n");
    writeFileSync(join(dir, "pi-system-one.json"), JSON.stringify({
      mode: "model",
      default: { provider: "litellm", model: "openrouter/jev-1.14" },
      providers: { litellm: {
        baseUrl: "https://router.example/v1",
        apiKeyFile: keyPath,
        models: [{ id: "openrouter/jev-1.14" }],
      } },
    }));
    process.env.PI_CODING_AGENT_DIR = dir;
    const handlers = registerHandlers();
    await enableChildPolicy(handlers);
    const fetch = t.mock.method(globalThis, "fetch", async () =>
      new Response("private gateway detail", { status: 403 }));
    const input = { agent: "worker", task: "Read one file" };
    const result = await handlers.tool_call.at(-1)?.(
      { toolName: "subagent", input } as never,
      {} as never,
    );
    assertBlocked(result, "LiteLLM model health is unavailable (HTTP 403). No child was started.");
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(input, { agent: "worker", task: "Read one file" });
  });

  it("blocks launches when Jev cannot answer, without starting a child", async () => {
    const dir = mkdtempSync(join(tmpdir(), "so-subagent-gate-fail-"));
    const originalDir = process.env.PI_CODING_AGENT_DIR;
    const originalFetch = globalThis.fetch;
    try {
      const keyPath = join(dir, "router.key");
      writeFileSync(keyPath, "test-key\n");
      writeFileSync(
        join(dir, "pi-system-one.json"),
        JSON.stringify({
          mode: "model",
          default: { provider: "litellm", model: "openrouter/jev-1.14" },
          providers: {
            litellm: {
              baseUrl: "https://router.example/v1",
              apiKeyFile: keyPath,
              models: [{ id: "openrouter/jev-1.14" }],
            },
          },
        }),
      );
      process.env.PI_CODING_AGENT_DIR = dir;

      const handlers = registerHandlers();
      await enableChildPolicy(handlers);
      globalThis.fetch = (async (url) =>
        String(url).endsWith("/health")
          ? new Response(JSON.stringify({ healthy_endpoints: [{ model: "openrouter/gpt-6-luna" }] }))
          : new Response("unavailable", { status: 429 })) as typeof fetch;

      const result = (await handlers.tool_call.at(-1)?.(
        {
          toolName: "subagent",
          input: { agent: "worker", task: "Do work" },
        } as never,
        {
          cwd: "/repo",
          model: { id: "main", provider: "litellm" },
          modelRegistry: {},
          signal: undefined,
        } as never,
      )) as { block?: boolean; reason?: string } | undefined;

      assert.equal(result?.block, true);
      assert.match(result?.reason ?? "", /blocked/);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = originalDir;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
