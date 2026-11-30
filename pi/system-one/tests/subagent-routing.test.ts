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
) {
  const handlers: Record<string, ((event: never, ctx: never) => unknown)[]> = {};
  piSystemOneExtension({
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
    } finally {
      globalThis.fetch = originalFetch;
      if (originalDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = originalDir;
      rmSync(dir, { recursive: true, force: true });
    }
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
      globalThis.fetch = (async () => new Response(JSON.stringify(response(0.2)), { status: 200 })) as typeof fetch;
      const result = await handlers.tool_call.at(-1)?.(
        { toolName: "read", input: { path: "README.md" } } as never,
        {
          cwd: "/repo",
          model: { id: "main", provider: "litellm" },
          modelRegistry: {},
          signal: undefined,
          sessionManager: { getBranch: () => [{ type: "message", message: { role: "user", content: "Read README" } }] },
        } as never,
      );
      assert.equal(result, undefined);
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
    assert.deepEqual(result, {
      block: true,
      reason: "LiteLLM model health is unavailable (HTTP 403). No child was started.",
    });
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
