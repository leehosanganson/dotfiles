import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { ExtensionContext, ToolCallEvent, ToolResultEvent } from "@earendil-works/pi-coding-agent";
import {
  adviceMessage,
  discoveryCandidates,
  formatCandidateRanking,
  installAutomaticDecisionAdvice,
  isWithinCwd,
  MAX_EVALUATIONS_PER_SESSION,
  operationAdvice,
  shouldSurfaceAdvice,
  SYSTEM_ONE_USAGE_ENTRY,
  type AdviceResult,
} from "../src/auto-advisor.ts";
import { createSessionConfig } from "../src/config.ts";

function context(userRequest = "Update the app safely") {
  return {
    cwd: "/work/project",
    signal: undefined,
    sessionManager: {
      getBranch: () => [{
        type: "message",
        message: { role: "user", content: userRequest },
      }],
    },
  } as unknown as ExtensionContext;
}

function event<T extends ToolCallEvent>(value: Record<string, unknown>): T {
  return value as T;
}

describe("automatic System One operation advice", () => {
  it("uses path boundaries rather than string prefixes for workspace scope", () => {
    assert.equal(isWithinCwd("src/main.ts", "/work/project"), true);
    assert.equal(isWithinCwd("../project-secret/.env", "/work/project"), false);
    assert.equal(isWithinCwd("/work/project-sibling/file", "/work/project"), false);
    assert.equal(isWithinCwd("~/.ssh/id_ed25519", "/work/project"), false);
  });

  it("skips routine commands and ordinary in-workspace reads without loading task context", () => {
    let branchReads = 0;
    const ctx = {
      cwd: "/work/project",
      sessionManager: { getBranch: () => { branchReads += 1; throw new Error("should not inspect session"); } },
    } as unknown as ExtensionContext;
    assert.equal(operationAdvice(event({ type: "tool_call", toolName: "bash", toolCallId: "a", input: { command: "npm test" } }), ctx), undefined);
    assert.equal(operationAdvice(event({ type: "tool_call", toolName: "read", toolCallId: "b", input: { path: "src/main.ts" } }), ctx), undefined);
    assert.equal(branchReads, 0);
  });

  it("pre-filters risky commands and redacts credential-like arguments", () => {
    const advice = operationAdvice(event({
      type: "tool_call",
      toolName: "bash",
      toolCallId: "c",
      input: { command: "curl -H 'Authorization: Bearer abcdef012345' https://example.test?token=defghijklmnopqrstuvwxyz" },
    }), context());
    assert.equal(advice?.kind, "command");
    assert.doesNotMatch(JSON.stringify(advice?.state), /abcdef012345|defghijklmnopqrstuvwxyz/);
    assert.match(JSON.stringify(advice?.state), /quoted argument/);
    assert.match(JSON.stringify(advice?.state), /curl/);
  });

  it("detects an in-workspace symlink that resolves outside the workspace", () => {
    const root = mkdtempSync(join(tmpdir(), "system-one-advisor-"));
    const workspace = join(root, "workspace");
    const outside = join(root, "outside");
    mkdirSync(workspace);
    mkdirSync(outside);
    symlinkSync(outside, join(workspace, "linked"));
    try {
      assert.equal(isWithinCwd("linked", workspace), false);
      assert.equal(isWithinCwd("linked/missing.txt", workspace), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("judges sensitive or out-of-workspace reads without reading file contents", () => {
    const advice = operationAdvice(event({
      type: "tool_call",
      toolName: "read",
      toolCallId: "d",
      input: { path: "~/.ssh/id_ed25519" },
    }), context());
    assert.equal(advice?.kind, "read");
    assert.equal(advice?.state.sensitivePath, 1);
    assert.equal(Object.hasOwn(advice?.state ?? {}, "content"), false);
  });

  it("includes a bounded, redacted proposed edit instead of the full tool payload", () => {
    const advice = operationAdvice(event({
      type: "tool_call",
      toolName: "edit",
      toolCallId: "e",
      input: {
        path: "src/config.ts",
        edits: [{ oldText: "token = 'old'", newText: "token = 'secret-value'" }],
      },
    }), context());
    const serialized = JSON.stringify(advice?.state);
    assert.equal(advice?.kind, "mutation");
    assert.match(serialized, /src\/config.ts/);
    assert.doesNotMatch(serialized, /secret-value/);
    assert.match(serialized, /redacted/);
  });

  it("bounds the total proposed edit payload and reports omitted edits", () => {
    const edits = Array.from({ length: 100 }, (_, index) => ({
      oldText: `old-${index}-${"x".repeat(500)}`,
      newText: `new-${index}-${"y".repeat(500)}`,
    }));
    const advice = operationAdvice(event({
      type: "tool_call",
      toolName: "edit",
      toolCallId: "many-edits",
      input: { path: "src/config.ts", edits },
    }), context());
    const proposed = advice?.state.proposedChange as { edits: unknown[]; omittedEdits: number; truncated: boolean };
    assert.ok(JSON.stringify(proposed).length <= 4000);
    assert.ok(proposed.edits.length <= 8);
    assert.ok(proposed.omittedEdits > 0);
    assert.equal(proposed.truncated, true);
  });

  it("extracts bounded, non-sensitive candidate paths from find and ls output", () => {
    const found = discoveryCandidates("find", { pattern: "**/*.ts", path: "src" }, [
      { type: "text", text: "index.ts\nconfig.ts\n.env\n[20 results limit reached]" },
    ], "/work/project");
    assert.deepEqual(found?.candidates, ["/work/project/src/index.ts", "/work/project/src/config.ts"]);
    assert.match(found?.query ?? "", /File search pattern/);
    assert.equal(discoveryCandidates("grep", {}, [], "/work/project"), undefined);

    const many = Array.from({ length: 100 }, (_, i) => `file-${i}.ts`).join("\n");
    const bounded = discoveryCandidates("ls", { path: "." }, [{ type: "text", text: many }], "/work/project");
    assert.ok((bounded?.candidates.length ?? 0) <= 20);
    assert.ok(JSON.stringify(bounded?.candidates).length <= 5000);
  });

  it("formats relevance scores as ranked, explicitly advisory estimates", () => {
    const output = formatCandidateRanking([
      { path: "a.ts", probability: 0.2 },
      { path: "b.ts", probability: 0.91 },
      { path: "invalid.ts", probability: Number.NaN },
    ]);
    assert.match(output ?? "", /advisory only/);
    assert.ok((output ?? "").indexOf("b.ts") < (output ?? "").indexOf("a.ts"));
    assert.doesNotMatch(output ?? "", /invalid.ts/);
  });

  it("adds candidate rankings before the agent receives discovery results", async () => {
    const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
    const pi = { on: (name: string, handler: (event: never, ctx: never) => unknown) => { handlers[name] = handler; } };
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), undefined, async (_task, candidates) => ({
      scores: [
        { path: candidates[1], probability: 0.9 },
        { path: candidates[0], probability: 0.2 },
      ],
    }));
    const output = await handlers.tool_result?.({
      type: "tool_result", toolName: "find", toolCallId: "find-1", input: { pattern: "*.ts" },
      content: [{ type: "text", text: "a.ts\nb.ts" }], isError: false,
    } as never, context() as never) as { content: Array<{ text?: string }> };
    assert.match(output.content.at(-1)?.text ?? "", /b\.ts \(90%\)/);
    assert.match(output.content.at(-1)?.text ?? "", /a\.ts \(20%\)/);
    assert.equal(output.content[0]?.text, "a.ts\nb.ts");
  });

  it("preserves discovery results unchanged when ranking fails", async () => {
    const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
    const pi = { on: (name: string, handler: (event: never, ctx: never) => unknown) => { handlers[name] = handler; } };
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), undefined, async () => { throw new Error("offline"); });
    const original = [{ type: "text" as const, text: "a.ts" }];
    const output = await handlers.tool_result?.({
      type: "tool_result", toolName: "find", toolCallId: "find-2", input: { pattern: "*.ts" },
      content: original, isError: false,
    } as never, context() as never);
    assert.equal(output, undefined);
    assert.deepEqual(original, [{ type: "text", text: "a.ts" }]);
  });

  it("surfaces high-risk or highly uncertain results as advisory text only", () => {
    const advice = { kind: "command" as const, toolName: "bash", state: {}, instructions: "risk" };
    assert.equal(shouldSurfaceAdvice(0.7), true);
    assert.equal(shouldSurfaceAdvice(0.2), false);
    assert.match(adviceMessage(advice, 0.9), /does not approve or block execution/);
  });

  it("attaches advice after operation results without blocking tool execution", async () => {
    const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
    const pi = { on: (name: string, handler: (event: never, ctx: never) => unknown) => { handlers[name] = handler; } };
    let started = false;
    let finish!: (value: AdviceResult) => void;
    const evaluation = new Promise<AdviceResult>((resolve) => { finish = resolve; });
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), async () => {
      started = true;
      return evaluation;
    });
    const call = { type: "tool_call", toolName: "bash", toolCallId: "f", input: { command: "sudo apt update" } };
    const callResult = handlers.tool_call?.(call as never, context() as never);
    assert.equal(callResult, undefined);
    assert.equal(started, true);

    const resultEvent = { type: "tool_result", toolName: "bash", toolCallId: "f", input: call.input, content: [{ type: "text", text: "completed" }], isError: false } as unknown as ToolResultEvent;
    let delivered = false;
    const delivery = handlers.tool_result?.(resultEvent as never, context() as never) as Promise<unknown>;
    finish({ advice: { kind: "command", toolName: "bash", state: {}, instructions: "risk" }, probability: 0.95 });
    const result = await delivery as { content: Array<{ text?: string }> };
    delivered = result.content.some((part) => part.text?.includes("System One advisory"));
    assert.equal(delivered, true);
  });

  it("fails open when the decision provider throws", async () => {
    const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
    const pi = { on: (name: string, handler: (event: never, ctx: never) => unknown) => { handlers[name] = handler; } };
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), async () => { throw new Error("unavailable"); });
    const call = { type: "tool_call", toolName: "bash", toolCallId: "g", input: { command: "sudo apt update" } };
    assert.equal(handlers.tool_call?.(call as never, context() as never), undefined);
    const result = await handlers.tool_result?.({ type: "tool_result", toolName: "bash", toolCallId: "g", input: call.input, content: [{ type: "text", text: "completed" }], isError: false } as never, context() as never);
    assert.equal(result, undefined);
  });

  it("caps decision calls per turn to avoid runaway cost", () => {
    const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
    const pi = { on: (name: string, handler: (event: never, ctx: never) => unknown) => { handlers[name] = handler; } };
    let count = 0;
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), async (advice) => {
      count += 1;
      return { advice, probability: 0.1 };
    });
    for (let i = 0; i < 12; i += 1) {
      handlers.tool_call?.({ type: "tool_call", toolName: "bash", toolCallId: `call-${i}`, input: { command: "sudo apt update" } } as never, context() as never);
    }
    assert.equal(count, 8);
  });
});

function recordingPi() {
  const handlers: Record<string, (event: never, ctx: never) => unknown> = {};
  const entries: Array<{ type: string; data: unknown }> = [];
  const pi = {
    on: (name: string, handler: (event: never, ctx: never) => unknown) => { handlers[name] = handler; },
    appendEntry: (type: string, data: unknown) => { entries.push({ type, data }); },
  };
  return { pi, handlers, entries };
}

const judgeUsage = { provider: "litellm", model: "judge-model", input: 120, output: 7 };

describe("automatic System One usage recording", () => {
  it("records usage as a session entry after an operation judgment", async () => {
    const { pi, handlers, entries } = recordingPi();
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), async (advice) => ({
      advice, probability: 0.1, usage: judgeUsage,
    }));
    const call = { type: "tool_call", toolName: "bash", toolCallId: "usage-op", input: { command: "sudo apt update" } };
    handlers.tool_call?.(call as never, context() as never);
    await handlers.tool_result?.({ type: "tool_result", toolName: "bash", toolCallId: "usage-op", input: call.input, content: [{ type: "text", text: "ok" }], isError: false } as never, context() as never);
    assert.deepEqual(entries, [{ type: "system-one-usage", data: { kind: "operation", ...judgeUsage } }]);
  });

  it("records usage as a session entry after a discovery ranking", async () => {
    const { pi, handlers, entries } = recordingPi();
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), undefined, async (_task, candidates) => ({
      scores: [{ path: candidates[0], probability: 0.5 }],
      usage: judgeUsage,
    }));
    await handlers.tool_result?.({
      type: "tool_result", toolName: "find", toolCallId: "usage-find", input: { pattern: "*.ts" },
      content: [{ type: "text", text: "a.ts" }], isError: false,
    } as never, context() as never);
    assert.deepEqual(entries, [{ type: "system-one-usage", data: { kind: "discovery", ...judgeUsage } }]);
  });

  it("records each call without usage when the judge reports none", async () => {
    const { pi, handlers, entries } = recordingPi();
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), async (advice) => ({
      advice, probability: 0.1,
    }), async (_task, candidates) => ({ scores: [{ path: candidates[0], probability: 0.5 }] }));
    const call = { type: "tool_call", toolName: "bash", toolCallId: "no-usage", input: { command: "sudo apt update" } };
    handlers.tool_call?.(call as never, context() as never);
    await handlers.tool_result?.({ type: "tool_result", toolName: "bash", toolCallId: "no-usage", input: call.input, content: [{ type: "text", text: "ok" }], isError: false } as never, context() as never);
    await handlers.tool_result?.({
      type: "tool_result", toolName: "find", toolCallId: "no-usage-find", input: { pattern: "*.ts" },
      content: [{ type: "text", text: "a.ts" }], isError: false,
    } as never, context() as never);
    assert.deepEqual(entries, [
      { type: "system-one-usage", data: { kind: "operation" } },
      { type: "system-one-usage", data: { kind: "discovery" } },
    ]);
  });

  it("records a failed judge call, so the session cap counts it after a resume", async () => {
    const { pi, handlers, entries } = recordingPi();
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), async () => {
      throw new Error("Configured System One model request failed");
    });
    const call = { type: "tool_call", toolName: "bash", toolCallId: "failed-op", input: { command: "sudo apt update" } };
    handlers.tool_call?.(call as never, context() as never);
    await handlers.tool_result?.({ type: "tool_result", toolName: "bash", toolCallId: "failed-op", input: call.input, content: [{ type: "text", text: "ok" }], isError: false } as never, context() as never);
    assert.deepEqual(entries, [{ type: "system-one-usage", data: { kind: "operation" } }]);
  });
});

describe("automatic System One failure notice", () => {
  const failing = async () => { throw new Error("Configured System One model request failed"); };
  const bash = (id: string) => ({ type: "tool_call", toolName: "bash", toolCallId: id, input: { command: "sudo apt update" } });
  const settle = (handlers: Record<string, (event: never, ctx: never) => unknown>, id: string, ctx: unknown) =>
    handlers.tool_result?.({ type: "tool_result", toolName: "bash", toolCallId: id, input: bash(id).input, content: [{ type: "text", text: "ok" }], isError: false } as never, ctx as never);

  it("warns once per session when judge calls fail, and again after a new session starts", async () => {
    const { pi, handlers } = recordingPi();
    const notices: string[] = [];
    const ctx = { ...context(), hasUI: true, ui: { notify: (text: string, level: string) => notices.push(`${level}: ${text}`) } };
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), failing, failing);
    for (const id of ["fail-1", "fail-2"]) {
      handlers.tool_call?.(bash(id) as never, ctx as never);
      await settle(handlers, id, ctx);
    }
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^warning: System One advice is unavailable/);
    assert.match(notices[0], /\/so off/);
    handlers.session_start?.({ type: "session_start" } as never, ctx as never);
    handlers.tool_call?.(bash("fail-3") as never, ctx as never);
    await settle(handlers, "fail-3", ctx);
    assert.equal(notices.length, 2);
  });

  it("writes the notice to stderr without a UI and keeps tool results unchanged", async () => {
    const { pi, handlers } = recordingPi();
    const written: string[] = [];
    const original = process.stderr.write;
    process.stderr.write = ((chunk: string) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
    try {
      installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), failing, failing);
      const ctx = { ...context(), hasUI: false };
      handlers.tool_call?.(bash("headless") as never, ctx as never);
      const result = await settle(handlers, "headless", ctx);
      assert.equal(result, undefined);
    } finally {
      process.stderr.write = original;
    }
    assert.equal(written.filter((line) => /^system-one: System One advice is unavailable/.test(line)).length, 1);
  });
});

describe("judge calls per session", () => {
  const bash = (id: string) => ({ type: "tool_call", toolName: "bash", toolCallId: id, input: { command: "sudo apt update" } });

  it("stops automatic judge calls at the session cap, warns once, and keeps the count across a resume", async () => {
    const { pi, handlers } = recordingPi();
    let calls = 0;
    const judge = async () => { calls += 1; return undefined; };
    const notices: string[] = [];
    const entries: unknown[] = [];
    const ctx = { ...context(), hasUI: true, ui: { notify: (text: string) => notices.push(text) },
      sessionManager: { ...context().sessionManager, getEntries: () => entries } };
    installAutomaticDecisionAdvice(pi as never, () => createSessionConfig({}), judge as never, judge as never);
    handlers.session_start?.({ type: "session_start" } as never, ctx as never);
    for (let i = 0; i < MAX_EVALUATIONS_PER_SESSION + 5; i += 1) {
      if (i % 8 === 0) handlers.turn_start?.({ type: "turn_start" } as never, ctx as never);
      handlers.tool_call?.(bash(`call-${i}`) as never, ctx as never);
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, MAX_EVALUATIONS_PER_SESSION);
    assert.equal(notices.length, 1);
    assert.match(notices[0], /judge calls/);
    for (let i = 0; i < MAX_EVALUATIONS_PER_SESSION; i += 1) entries.push({ type: "custom", customType: SYSTEM_ONE_USAGE_ENTRY, data: {} });
    handlers.session_start?.({ type: "session_start" } as never, ctx as never);
    handlers.turn_start?.({ type: "turn_start" } as never, ctx as never);
    handlers.tool_call?.(bash("after-resume") as never, ctx as never);
    assert.equal(calls, MAX_EVALUATIONS_PER_SESSION);
  });
});

describe("agent skill file reads", () => {
  it("skips judging reads inside the agent skills directory and still judges other out-of-workspace reads", () => {
    const root = mkdtempSync(join(tmpdir(), "system-one-skills-"));
    const skillsDir = join(root, "agent", "skills");
    const skillFile = join(skillsDir, "demo", "SKILL.md");
    mkdirSync(join(skillsDir, "demo"), { recursive: true });
    writeFileSync(skillFile, "# demo");
    const outside = join(root, "elsewhere", "notes.md");
    mkdirSync(join(root, "elsewhere"));
    writeFileSync(outside, "notes");
    const readEvent = (path: string) => event({ type: "tool_call", toolName: "read", toolCallId: `read-${path}`, input: { path } });
    try {
      assert.equal(operationAdvice(readEvent(skillFile), context(), skillsDir), undefined);
      assert.equal(operationAdvice(readEvent(outside), context(), skillsDir)?.kind, "read");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still judges sensitive and symlink-escaping reads under the skills directory", () => {
    const root = mkdtempSync(join(tmpdir(), "system-one-skills-escape-"));
    const skillsDir = join(root, "agent", "skills");
    const outside = join(root, "outside");
    mkdirSync(skillsDir, { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(outside, "token.md"), "secret");
    symlinkSync(outside, join(skillsDir, "linked"));
    const readEvent = (path: string) => event({ type: "tool_call", toolName: "read", toolCallId: `escape-${path}`, input: { path } });
    try {
      assert.equal(operationAdvice(readEvent(join(skillsDir, "linked", "token.md")), context(), skillsDir)?.kind, "read");
      assert.equal(operationAdvice(readEvent(join(skillsDir, "demo", "key.pem")), context(), skillsDir)?.kind, "read");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
