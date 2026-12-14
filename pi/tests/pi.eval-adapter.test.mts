import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Usage } from "../../ai/.config/ai/evaluation/lib/types.ts";
import adapter, { readPiRun, summarizeUsage } from "./pi.eval-adapter.mts";

const roots: string[] = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "devwork-pi-"));
  roots.push(dir);
  return dir;
};
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const lines = (entries: object[]) => entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
const assistant = (content: object[], usage?: object, extra: object = {}) =>
  ({ type: "message", message: { role: "assistant", model: "m", content, usage, ...extra } });

test("a pi run counts parent subagent launches, nested calls, and usage from every session once", () => {
  const dir = scratch();
  writeFileSync(join(dir, "parent.jsonl"), lines([
    { type: "session", id: "p1" },
    assistant([{ type: "toolCall", id: "1", name: "read", arguments: { path: "/x/skills/autopilot/SKILL.md" } }], { input: 10, output: 1 }),
    assistant([{ type: "toolCall", id: "2", name: "subagent", arguments: { agent: "explorer" } },
      { type: "toolCall", id: "3", name: "subagent", arguments: { tasks: [{ agent: "worker" }, { agent: "Worker" }] } }], { input: 20, cacheRead: 5, output: 2 }),
    { type: "message", message: { role: "toolResult", toolName: "codemode", nestedCalls: { calls: [
      { name: "read", arguments: { path: "/x/skills/tdd/SKILL.md" } }, { name: "subagent", arguments: { agent: "evaluator" } }] } } },
    assistant([{ type: "text", text: "All done." }], { input: 1, cacheWrite: 4, output: 3 }),
  ]));
  mkdirSync(join(dir, "parent", "run-a"), { recursive: true });
  const child = lines([{ type: "session", id: "c1" }, assistant([{ type: "text", text: "child" }], { input: 100, output: 10 })]);
  writeFileSync(join(dir, "parent", "run-a", "child.jsonl"), child);
  writeFileSync(join(dir, "parent", "run-a", "copy.jsonl"), child);
  const run = readPiRun(dir, summarizeUsage);
  assert.equal(run.sessionId, "p1");
  assert.equal(run.finalText, "All done.");
  assert.equal(run.stopReason, undefined);
  assert.deepEqual(run.subagents, ["explorer", "worker", "worker", "evaluator"]);
  assert.deepEqual(run.skills, ["autopilot", "tdd"]);
  assert.deepEqual(run.tools, { read: 2, subagent: 3 });
  assert.deepEqual(run.usage.m, { calls: 4, input: 135, cacheRead: 5, output: 16 });
});

test("a pi run that ends on a model error is reported as stopped by that error", () => {
  const dir = scratch();
  writeFileSync(join(dir, "parent.jsonl"), lines([{ type: "session", id: "p" },
    assistant([{ type: "text", text: "Working on it." }], { input: 1, output: 1 }),
    assistant([], undefined, { stopReason: "error", errorMessage: "502 Bad Gateway" }),
  ]));
  const run = readPiRun(dir, (): Usage => ({}));
  assert.equal(run.stopReason, "error");
  assert.equal(run.stopError, "502 Bad Gateway");
  assert.equal(run.finalText, "Working on it.");
});

test("an error that pi recovered from does not mark the run as stopped", () => {
  const dir = scratch();
  writeFileSync(join(dir, "parent.jsonl"), lines([{ type: "session", id: "p" },
    assistant([], undefined, { stopReason: "error", errorMessage: "502 Bad Gateway" }),
    assistant([{ type: "text", text: "Done after a retry." }], { input: 1, output: 1 }),
  ]));
  const run = readPiRun(dir, (): Usage => ({}));
  assert.equal(run.stopReason, undefined);
  assert.equal(run.stopError, undefined);
  assert.equal(run.finalText, "Done after a retry.");
});

test("a missing session file reads as an empty run", () => {
  const run = readPiRun(scratch(), (): Usage => ({}));
  assert.deepEqual(run, { finalText: "", subagents: [], skills: [], tools: {}, usage: {} });
});

test("the adapter strips the delegated-worker marker and names its Langfuse config", () => {
  assert.equal(adapter.name, "pi");
  assert.deepEqual(adapter.sessionVars, ["PI_DELEGATE_DEPTH"]);
  assert.match(adapter.langfuseConfig ?? "", /langfuse\.json$/);
});
