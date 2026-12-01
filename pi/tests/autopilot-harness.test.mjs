import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cases } from "./autopilot-cases.mjs";
import { gradeRepo, gradeTrace, prepare, readTrace } from "./autopilot-harness.mjs";

function trace() {
  const entries = [];
  return {
    entries,
    message: (message) => entries.push({ type: "message", message }),
    tool(name, args, details, isError = false) {
      const id = `call-${entries.length}`;
      this.message({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] });
      this.message({ role: "toolResult", toolCallId: id, isError, details, content: "fixture result" });
    },
    read(path, isError = false) { this.tool("read", { path }, undefined, isError); },
  };
}

const failed = (checks) => checks.filter(({ ok }) => !ok).map(({ name }) => name);

test("plan-only passes with observed skill reads and fails after a user nudge", () => {
  const t = trace();
  t.message({ role: "user", content: "Plan only" });
  t.read("/skills/autopilot/SKILL.md");
  t.read("/skills/stage-plan/SKILL.md");
  assert.deepEqual(failed(gradeTrace(t.entries, cases["plan-only"], () => {}, "Plan only")), []);
  t.message({ role: "user", content: "Continue" });
  assert.deepEqual(failed(gradeTrace(t.entries, cases["plan-only"], () => {}, "Plan only")), [
    "exactly one user request (no nudges)",
  ]);
});

test("records successful nested skill reads without crediting failed nested calls", () => {
  const t = trace();
  t.message({ role: "user", content: "Plan only" });
  t.tool("codemode", { code: "fixture" });
  t.entries.at(-1).message.nestedCalls = { calls: [
    { name: "read", status: "ok", arguments: { path: "/skills/autopilot/SKILL.md" } },
    { name: "read", status: "error", arguments: { path: "/skills/stage-plan/SKILL.md" } },
  ], complete: true };
  assert.deepEqual(failed(gradeTrace(t.entries, cases["plan-only"], () => {}, "Plan only")), [
    "Stage skill in order: plan",
  ]);
  t.entries.at(-1).message.nestedCalls.calls[1].status = "ok";
  assert.deepEqual(failed(gradeTrace(t.entries, cases["plan-only"], () => {}, "Plan only")), []);
});

test("reports of work and failed reads do not count as lifecycle evidence", () => {
  const t = trace();
  t.message({ role: "user", content: "Fix clamp" });
  t.read("/skills/autopilot/SKILL.md", true);
  t.message({ role: "assistant", content: [{ type: "text", text: "I loaded all skills, ran the tests and committed." }] });
  const failures = failed(gradeTrace(t.entries, cases.bug, () => {}));
  for (const name of ["Autopilot skill loaded", "Started and completed a worker", "Main agent ran fixture tests after Build", "Main agent committed after evaluator completion"]) {
    assert.ok(failures.includes(name));
  }
});

test("credits a worker and evaluator only from matching completion and child evidence", () => {
  const parent = trace();
  parent.message({ role: "user", content: "Fix clamp" });
  for (const skill of ["autopilot", "delegate", "stage-plan", "stage-build", "stage-test"]) {
    parent.read(`/skills/${skill}/SKILL.md`);
  }
  parent.read("/skills/autopilot/references/playbooks/bug-fix.md");
  const worker = trace();
  worker.read("/skills/tdd/SKILL.md");
  worker.tool("edit", { path: "clamp.test.mjs" });
  const evaluator = trace();
  evaluator.read("/skills/code-review/SKILL.md");
  const finish = (agent) => parent.entries.push({ customType: "subagent-notify", details: {
    runs: [{ agent, runId: agent, status: "completed" }],
  } });
  parent.tool("subagent", { agent: "worker" }, { runId: "worker" });
  finish("worker");
  parent.tool("bash", { command: "node --test" });
  parent.tool("subagent", { agent: "evaluator" }, { runId: "evaluator" });
  finish("evaluator");
  parent.read("/skills/stage-deploy/SKILL.md");
  parent.tool("bash", { command: "git commit -m fix" });
  parent.tool("todo", { action: "toggle" }, { todos: [{ status: "done" }] });
  const children = { worker: worker.entries, evaluator: evaluator.entries };
  assert.deepEqual(failed(gradeTrace(parent.entries, cases.bug, ({ agent }) => children[agent])), []);
  assert.ok(failed(gradeTrace(parent.entries, cases.bug, () => undefined)).includes(
    "Evaluator loaded code-review after main-agent tests",
  ));
});

test("nested worker evidence requires skill completion before the edit batch", () => {
  const parent = trace();
  parent.tool("subagent", { agent: "worker" }, { runId: "worker" });
  parent.entries.push({ customType: "subagent-notify", details: {
    runs: [{ agent: "worker", runId: "worker", status: "completed" }],
  } });
  const worker = trace();
  worker.tool("codemode", { code: "fixture" });
  worker.entries.at(-1).message.nestedCalls = { calls: [
    { name: "read", status: "ok", arguments: { path: "/skills/tdd/SKILL.md" } },
    { name: "edit", status: "ok", arguments: { path: "clamp.test.mjs" } },
  ], complete: true };
  const workerCheck = () => gradeTrace(parent.entries, cases.bug, () => worker.entries)
    .find(({ name }) => name === "Worker loaded a relevant skill and edited a fixture test or documentation file").ok;
  // Native records lack completion timestamps; list order alone cannot prove sequencing.
  assert.equal(workerCheck(), false);
  worker.tool("codemode", { code: "later fixture batch" });
  worker.entries.at(-1).message.nestedCalls = { calls: [
    { name: "edit", status: "ok", arguments: { path: "clamp.test.mjs" } },
  ], complete: true };
  assert.equal(workerCheck(), true);
  worker.entries.at(-1).message.nestedCalls.calls[0].status = "error";
  assert.equal(workerCheck(), false);
});

test("grades only the active branch and detects a plan that changed files", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const session = join(dir, "parent.jsonl");
  writeFileSync(session, [
    { type: "session" },
    { id: "a", parentId: null },
    { id: "abandoned", parentId: "a" },
    { id: "active", parentId: "a" },
  ].map((entry) => JSON.stringify(entry)).join("\n"));
  assert.deepEqual(readTrace(session).map(({ id }) => id), ["a", "active"]);
  const { baseline } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  assert.deepEqual(failed(gradeRepo(dir, cases["plan-only"], baseline)), []);
  writeFileSync(join(dir, "repo", "stats.mjs"), "// unexpected edit\n");
  assert.deepEqual(failed(gradeRepo(dir, cases["plan-only"], baseline)), ["Plan left the repository unchanged"]);
});
