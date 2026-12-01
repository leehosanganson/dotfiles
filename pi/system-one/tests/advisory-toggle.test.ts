import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
  automaticAdviceEnabled,
  createSessionConfig,
  describeConfig,
} from "../src/config.ts";
import { loadStoredConfig, saveStoredConfig } from "../src/persistence.ts";
import { registerSystemOneCommands } from "../src/commands.ts";
import { installAutomaticDecisionAdvice } from "../src/auto-advisor.ts";

it("defaults to advice and supports a saved toggle and environment override", () => {
  assert.equal(createSessionConfig({}).advisoryEnabled, true);
  assert.equal(
    createSessionConfig({}, { advisoryEnabled: false }).advisoryEnabled,
    false,
  );
  assert.equal(
    automaticAdviceEnabled(createSessionConfig({}), {
      SYSTEM_ONE_ADVISORY_ENABLED: "false",
    }),
    false,
  );
  assert.equal(
    automaticAdviceEnabled(
      createSessionConfig({}, { advisoryEnabled: false }),
      { SYSTEM_ONE_ADVISORY_ENABLED: "true" },
    ),
    true,
  );
  assert.equal(
    automaticAdviceEnabled(createSessionConfig({}), {
      SYSTEM_ONE_ADVISORY_ENABLED: "maybe",
    }),
    false,
  );
  assert.match(
    describeConfig(createSessionConfig({}, { advisoryEnabled: false })),
    /automatic advice: off/,
  );
});

it("persists on/off immediately without losing provider settings or memory-only keys", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "so-toggle-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  const stored = {
    mode: "custom" as const,
    baseUrl: "http://localhost:8008",
    model: "reflex",
    timeoutMs: 1234,
  };
  saveStoredConfig(path, stored);
  const session = createSessionConfig({}, stored);
  session.current.apiKey = "memory-only";
  session.keyInMemory = true;
  const store = { session };
  let handler: (args: string, ctx: never) => Promise<void>;
  registerSystemOneCommands(
    {
      on: () => {},
      registerCommand: (
        _name: string,
        command: { handler: typeof handler },
      ) => {
        handler = command.handler;
      },
    } as never,
    store,
    path,
  );
  const ctx = { ui: { notify: () => {} } } as never;
  await handler!("off", ctx);
  assert.equal(store.session.advisoryEnabled, false);
  assert.deepEqual(loadStoredConfig(path), {
    ...stored,
    advisoryEnabled: false,
  });
  assert.equal(store.session.current.apiKey, "memory-only");
  await handler!("config native", ctx);
  assert.equal(loadStoredConfig(path).advisoryEnabled, false);
  await handler!("on", ctx);
  assert.equal(store.session.advisoryEnabled, true);
  assert.equal(loadStoredConfig(path).advisoryEnabled, true);
  assert.throws(
    () => saveStoredConfig(path, { advisoryEnabled: "false" } as never),
    /advisoryEnabled/,
  );
});

it("off skips all automatic requests and drops pending advice; on resumes advice", async () => {
  const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
  const session = createSessionConfig({});
  let evaluations = 0;
  installAutomaticDecisionAdvice(
    {
      on: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
    } as never,
    () => session,
    async (advice) => {
      evaluations++;
      return { advice, probability: 0.99 };
    },
    async () => {
      evaluations++;
      return undefined;
    },
  );
  const ctx = {
    cwd: "/repo",
    sessionManager: { getBranch: () => [] },
  } as never;
  const call = {
    toolName: "write",
    toolCallId: "a",
    input: { path: "a.ts", content: "test" },
  } as never;
  assert.equal(await handlers.tool_call(call, ctx), undefined);
  await Promise.resolve();
  assert.equal(evaluations, 1);
  session.advisoryEnabled = false;
  const result = {
    toolName: "write",
    toolCallId: "a",
    input: {},
    content: [{ type: "text", text: "original" }],
  } as never;
  assert.equal(await handlers.tool_result(result, ctx), undefined);
  await handlers.tool_call(call, ctx);
  await handlers.tool_result(
    {
      toolName: "ls",
      toolCallId: "b",
      input: {},
      content: [{ type: "text", text: "a.ts" }],
    } as never,
    ctx,
  );
  assert.equal(evaluations, 1);
  session.advisoryEnabled = true;
  await handlers.tool_call(call, ctx);
  const advised = (await handlers.tool_result(result, ctx)) as {
    content: { text: string }[];
  };
  assert.match(advised.content.at(-1)!.text, /advisory/);
  assert.equal(evaluations, 2);
});

it("preparation errors never block a tool or replace its result", async () => {
  const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
  installAutomaticDecisionAdvice(
    {
      on: (name: string, handler: (typeof handlers)[string]) => {
        handlers[name] = handler;
      },
    } as never,
    () => {
      throw new Error("bad session");
    },
  );
  assert.equal(
    await handlers.tool_call(
      { toolName: "write", toolCallId: "a", input: {} } as never,
      {} as never,
    ),
    undefined,
  );
  assert.equal(
    await handlers.tool_result(
      { toolName: "ls", toolCallId: "a", input: {}, content: [] } as never,
      {} as never,
    ),
    undefined,
  );
});

it("a config change followed by off/on suppresses advice already in flight", async () => {
  const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
  const store = { session: createSessionConfig({}) };
  let handler: (args: string, ctx: never) => Promise<void>;
  const pi = {
    on: (name: string, fn: (typeof handlers)[string]) => {
      handlers[name] = fn;
    },
    registerCommand: (_name: string, command: { handler: typeof handler }) => {
      handler = command.handler;
    },
  };
  registerSystemOneCommands(pi as never, store);
  installAutomaticDecisionAdvice(
    pi as never,
    () => store.session,
    async (advice) => ({ advice, probability: 0.99 }),
  );
  const ctx = {
    cwd: "/repo",
    sessionManager: { getBranch: () => [] },
    ui: { notify: () => {} },
  } as never;
  await handlers.tool_call(
    {
      toolName: "write",
      toolCallId: "a",
      input: { path: "a.ts", content: "test" },
    } as never,
    ctx,
  );
  await handler!("config native", ctx);
  await handler!("off", ctx);
  await handler!("on", ctx);
  assert.equal(
    await handlers.tool_result(
      { toolName: "write", toolCallId: "a", input: {}, content: [] } as never,
      ctx,
    ),
    undefined,
  );
});
