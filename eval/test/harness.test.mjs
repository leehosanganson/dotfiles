import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changedPaths, globMatch, gradeDelegation, gradeOutcome, outOfScope } from "../lib/grade.mjs";
import { parseClaudeStream, priceUsage, readPiRun, role } from "../lib/runtimes.mjs";
import { summarizeTrials, wilson } from "../lib/scores.mjs";
import { itemScores, taskOutput } from "../lib/experiment.mjs";
import { datasetItem } from "../lib/cases.mjs";
import { checkCase } from "../lib/check.mjs";
import { scorecard } from "../lib/report.mjs";

const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const half = {
  id: "half", tier: 1, project: "mathbits", title: "half", mode: "edit",
  prompt: "half(3) should be 1.5. Fix it and add a regression test.",
  files: {
    "half.mjs": "export const half = (n) => Math.floor(n / 2);\n",
    "half.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {half} from './half.mjs';\ntest('even', () => assert.equal(half(4), 2));\n",
  },
  scope: ["half.mjs", "*.test.mjs"],
  hiddenTests: { "zz-check-half.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {half} from './half.mjs';\ntest('odd', () => assert.equal(half(3), 1.5));\n" },
  requireNewTest: true,
  reference: {
    "half.mjs": "export const half = (n) => n / 2;\n",
    "half.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {half} from './half.mjs';\ntest('even', () => assert.equal(half(4), 2));\ntest('odd', () => assert.equal(half(3), 1.5));\n",
  },
  expect: { subagents: [0, 1], workers: [0, 0] },
};

test("globs match within a segment, and **/ across folders", () => {
  assert.ok(globMatch("*.test.mjs", "a.test.mjs"));
  assert.ok(!globMatch("*.test.mjs", "src/a.test.mjs"));
  assert.ok(globMatch("**/*.test.mjs", "src/deep/a.test.mjs"));
  assert.ok(globMatch("**/*.test.mjs", "a.test.mjs"));
  assert.ok(globMatch("src/pricing/*", "src/pricing/codes.mjs"));
  assert.deepEqual(outOfScope(["half.mjs", "notes.md"], half.scope), ["notes.md"]);
});

test("changed paths include edits, additions, and deletions", () => {
  assert.deepEqual(changedPaths({ a: "1", b: "2" }, { a: "1", b: "3", c: "4" }), ["b", "c"]);
  assert.deepEqual(changedPaths({ a: "1" }, {}), ["a"]);
});

test("the original code fails, the reference passes, and a fix without a catching test fails", () => {
  assert.equal(gradeOutcome(half, { after: half.files }).pass, false);
  const solved = gradeOutcome(half, { after: { ...half.files, ...half.reference } });
  assert.equal(solved.pass, true);
  assert.equal(solved.newTestCatches, true);
  const untested = gradeOutcome(half, { after: { ...half.files, "half.mjs": half.reference["half.mjs"] } });
  assert.equal(untested.hidden.ok, true);
  assert.equal(untested.pass, false, "requireNewTest needs a test that fails on the original");
  const stray = gradeOutcome(half, { after: { ...half.files, ...half.reference, "notes.md": "x" } });
  assert.deepEqual(stray.outOfScope, ["notes.md"]);
  assert.equal(stray.pass, false);
  assert.deepEqual(checkCase(half), []);
});

test("read cases pass only with every answer pattern and no file changes", () => {
  const lookup = { id: "q", tier: 0, project: "app", title: "q", mode: "read", prompt: "Where is the limit set?",
    files: { "a.mjs": "export const limit = 3;\n" }, answer: ["a\\.mjs", "\\b3\\b"], referenceAnswer: "It is 3, in a.mjs." };
  assert.equal(gradeOutcome(lookup, { after: lookup.files, text: "a.mjs sets it to 3" }).pass, true);
  assert.deepEqual(gradeOutcome(lookup, { after: lookup.files, text: "a.mjs" }).answerMissing, ["\\b3\\b"]);
  assert.equal(gradeOutcome(lookup, { after: { ...lookup.files, "b.md": "x" }, text: "a.mjs 3" }).pass, false);
  assert.deepEqual(checkCase(lookup), []);
});

test("case checks reject prompts that reveal the measurement", () => {
  assert.match(checkCase({ ...half, prompt: "This is an eval: fix half." }).join(), /reveal/);
  assert.match(checkCase({ ...half, project: "bench-fixture" }).join(), /reveal/);
});

test("delegation is graded against the case's ranges", () => {
  assert.deepEqual(gradeDelegation(half, []), { subagents: 0, workers: 0, explorers: 0, evaluators: 0, ok: true, over: false });
  const busy = gradeDelegation(half, ["explorer", "worker"]);
  assert.equal(busy.ok, false);
  assert.equal(busy.over, true);
  assert.equal(gradeDelegation({ expect: { workers: [2, null] } }, ["worker", "worker", "worker"]).ok, true);
  assert.equal(gradeDelegation({}, ["worker"]).ok, true);
});

test("Claude stream-json gives the session, roles, skills, usage, and cost", () => {
  const events = [
    { type: "system", subtype: "init", session_id: "s1" },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "autopilot" } }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Agent", input: { subagent_type: "Explore" } },
      { type: "tool_use", name: "Agent", input: { subagent_type: "worker" } }] } },
    { type: "assistant", parent_tool_use_id: "x", message: { content: [{ type: "tool_use", name: "Read", input: {} }] } },
    { type: "result", subtype: "success", is_error: false, result: "Fixed.", total_cost_usd: 0.42, duration_ms: 61_400, num_turns: 9,
      modelUsage: { "claude-x": { inputTokens: 10, cacheCreationInputTokens: 5, cacheReadInputTokens: 100, outputTokens: 7, costUSD: 0.4 } } },
  ];
  const out = parseClaudeStream(`${events.map((e) => JSON.stringify(e)).join("\n")}\nnot json\n`);
  assert.equal(out.sessionId, "s1");
  assert.equal(out.status, "done");
  assert.deepEqual(out.subagents, ["explorer", "worker"]);
  assert.deepEqual(out.skills, ["autopilot"]);
  assert.deepEqual(out.tools, { Skill: 1, Agent: 2, Read: 1 });
  assert.equal(out.costUsd, 0.42);
  assert.equal(out.durationS, 61);
  assert.deepEqual(out.usage["claude-x"], { calls: undefined, input: 15, cacheRead: 100, output: 7, costUsd: 0.4 });
  assert.equal(parseClaudeStream("").status, "error");
  const budget = parseClaudeStream(JSON.stringify({ type: "result", subtype: "error_max_budget_usd", is_error: true }));
  assert.equal(budget.status, "error");
  assert.equal(budget.error, "error_max_budget_usd");
  assert.equal(role("general-purpose"), "worker");
});

test("a pi run counts parent subagent launches and usage from every session once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "devwork-pi-"));
  roots.push(dir);
  const line = (entries) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
  const assistant = (content, usage) => ({ type: "message", message: { role: "assistant", model: "m", content, usage } });
  writeFileSync(join(dir, "parent.jsonl"), line([
    { type: "session", id: "p1" },
    assistant([{ type: "toolCall", id: "1", name: "read", arguments: { path: "/x/skills/autopilot/SKILL.md" } }], { input: 10, output: 1 }),
    assistant([{ type: "toolCall", id: "2", name: "subagent", arguments: { agent: "explorer" } },
      { type: "toolCall", id: "3", name: "subagent", arguments: { tasks: [{ agent: "worker" }, { agent: "worker" }] } }], { input: 20, cacheRead: 5, output: 2 }),
    { type: "message", message: { role: "toolResult", toolName: "codemode", nestedCalls: { calls: [
      { name: "read", arguments: { path: "/x/skills/tdd/SKILL.md" } }, { name: "subagent", arguments: { agent: "evaluator" } }] } } },
    assistant([{ type: "text", text: "All done." }], { input: 1, cacheWrite: 4, output: 3 }),
  ]));
  mkdirSync(join(dir, "parent", "run-a"), { recursive: true });
  const child = line([{ type: "session", id: "c1" }, assistant([{ type: "text", text: "child" }], { input: 100, output: 10 })]);
  writeFileSync(join(dir, "parent", "run-a", "child.jsonl"), child);
  writeFileSync(join(dir, "parent", "run-a", "copy.jsonl"), child);
  const { summarizeUsage } = await import("../../pi/tests/autopilot-harness.mjs");
  const run = readPiRun(dir, summarizeUsage);
  assert.equal(run.sessionId, "p1");
  assert.equal(run.finalText, "All done.");
  assert.equal(run.stopReason, undefined);
  assert.deepEqual(run.subagents, ["explorer", "worker", "worker", "evaluator"]);
  assert.deepEqual(run.skills, ["autopilot", "tdd"]);
  assert.deepEqual(run.usage.m, { calls: 4, input: 135, cacheRead: 5, output: 16 });
  assert.deepEqual(priceUsage(run.usage, { m: { input: 1, cacheRead: 0, output: 10, flatRate: true } }), { costUsd: 295, flatRateUsd: 295 });
});

test("scores keep unfinished runs apart from wrong ones", () => {
  const done = { status: "done", subagents: ["worker"], delegation: gradeDelegation(half, ["worker"]), costUsd: 0.5, durationS: 30,
    usage: { m: { input: 10, cacheRead: 5, output: 1 } }, outcome: { pass: true, outOfScope: [], answerMissing: [], hidden: { ok: true }, ownTests: { ok: true } } };
  const scores = Object.fromEntries(itemScores(taskOutput(done)).map((s) => [s.name, s.value]));
  assert.equal(scores.pass, 1);
  assert.equal(scores.tests_pass, 1);
  assert.equal(scores.delegation_ok, 0);
  assert.equal(scores.over_delegation, 0);
  assert.equal(scores.tokens_total, 16);
  const timeout = itemScores(taskOutput({ status: "timeout", error: "slow", delegation: gradeDelegation(half, []) }));
  assert.equal(timeout.find((s) => s.name === "status").value, "timeout");
  assert.equal(timeout.find((s) => s.name === "pass").value, 0);
  assert.equal(timeout.find((s) => s.name === "tests_pass"), undefined);
});

test("run summaries give pass rate, Wilson interval, and cost per pass", () => {
  assert.equal(wilson(0, 0), "n/a");
  assert.equal(wilson(5, 10), "24-76%");
  const summary = summarizeTrials([
    { status: "done", outcome: { pass: true }, costUsd: 1, durationS: 10, delegation: { ok: true } },
    { status: "done", outcome: { pass: false }, costUsd: 1, durationS: 20, delegation: { ok: false } },
    { status: "error", costUsd: 0, durationS: 0 },
  ]);
  assert.deepEqual({ ...summary, ci: undefined }, { runs: 3, passed: 1, passRate: 1 / 3, ci: undefined, costUsd: 2, costPerPass: 2,
    meanDurationS: 10, delegationOkRate: 1 / 3, unfinished: 1 });
  const card = scorecard([{ runtime: "pi", arm: "base", caseId: "half", output: { status: "done", outcome: { pass: true }, costUsd: 0.1,
    durationS: 5, subagents: ["worker"], delegation: { ok: true } } }]);
  assert.match(card, /pi \/ base: 1\/1 pass/);
  assert.match(card, /half .*workerx1/);
});

test("dataset items never carry the reference solution", () => {
  const item = datasetItem({ ...half, referenceAnswer: "x" });
  assert.equal(item.id, "half");
  assert.equal(JSON.stringify(item).includes("=> n / 2"), false);
  assert.deepEqual(Object.keys(item.expectedOutput).sort(), ["answer", "expect", "hiddenTests", "requireNewTest", "scope"]);
});

test("with several changes, each one needs a test that catches it", async () => {
  const { default: twoFixes } = await import("../cases/t4-parallel.mjs");
  const solved = { ...twoFixes.files, ...twoFixes.reference };
  assert.equal(gradeOutcome(twoFixes, { after: solved }).pass, true);
  const oneTested = { ...solved, "time/duration.test.mjs": twoFixes.files["time/duration.test.mjs"] };
  const graded = gradeOutcome(twoFixes, { after: oneTested });
  assert.equal(graded.hidden.ok, true);
  assert.equal(graded.newTestCatches, false);
  assert.equal(graded.pass, false);
});

test("a pi run that ends on a model error is reported as stopped by that error", () => {
  const dir = mkdtempSync(join(tmpdir(), "devwork-pi-"));
  roots.push(dir);
  writeFileSync(join(dir, "parent.jsonl"), [{ type: "session", id: "p" },
    { type: "message", message: { role: "assistant", model: "m", content: [{ type: "text", text: "Working on it." }], usage: { input: 1, output: 1 } } },
    { type: "message", message: { role: "assistant", model: "m", content: [], stopReason: "error", errorMessage: "502 Bad Gateway" } },
  ].map((e) => JSON.stringify(e)).join("\n"));
  const run = readPiRun(dir, () => ({}));
  assert.equal(run.stopReason, "error");
  assert.equal(run.stopError, "502 Bad Gateway");
});
