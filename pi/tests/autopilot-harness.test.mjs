import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cases } from "./autopilot-cases.mjs";
import { gradeRepo, gradeRun, gradeTrace, loadChildTrace, prepare, readTrace, summarizeRuns, summarizeUsage } from "./autopilot-harness.mjs";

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

function implementationTrace() {
  const parent = trace();
  parent.message({ role: "user", content: "Fix clamp" });
  for (const skill of ["autopilot", "delegate", "stage-plan", "stage-build", "stage-test"]) parent.read(`/skills/${skill}/SKILL.md`);
  parent.read("/skills/autopilot/references/playbooks/bug-fix.md");
  const worker = trace();
  worker.read("/skills/tdd/SKILL.md");
  worker.tool("edit", { path: "clamp.test.mjs" });
  const evaluator = trace();
  evaluator.read("/skills/code-review/SKILL.md");
  evaluator.message({ role: "assistant", content: [{ type: "text", text: "### Outcome\n**success**" }] });
  const finish = (agent) => parent.entries.push({ customType: "subagent-notify", details: { runs: [{ agent, runId: agent, status: "completed" }] } });
  parent.tool("subagent", { agent: "worker" }, { runId: "worker" });
  finish("worker");
  parent.tool("bash", { command: "node --test clamp.test.mjs" });
  parent.entries.at(-1).message.content = "tests 3\npass 3\nfail 0";
  parent.tool("subagent", { agent: "evaluator" }, { runId: "evaluator" });
  finish("evaluator");
  parent.read("/skills/stage-deploy/SKILL.md");
  parent.tool("bash", { command: "git commit -m fix" });
  parent.tool("todo", { action: "toggle" }, { todos: [{ status: "done" }] });
  const grade = () => gradeTrace(parent.entries, cases.bug, ({ agent }) => ({ worker, evaluator })[agent].entries);
  return { parent, worker, evaluator, grade };
}

test("workflow child inventory and resumed evaluator count only with matching trace evidence", () => {
  const fixture = implementationTrace();
  const workerCall = fixture.parent.entries.find((e) => e.message?.content?.[0]?.arguments?.agent === "worker");
  workerCall.message.content[0].arguments = { workflow: true };
  const workerResult = fixture.parent.entries.find((e) => e.message?.toolCallId === workerCall.message.content[0].id);
  workerResult.message.details = { runId: "workflow" };
  const notice = fixture.parent.entries.find((e) => e.details?.runs?.[0]?.agent === "worker");
  notice.details.runs = [{ agent: "workflow", runId: "workflow", status: "completed", childRuns: [
    { agent: "worker", runId: "worker", status: "completed" },
  ] }];
  assert.deepEqual(failed(fixture.grade()), []);
});

test("rejects failed or incomplete evaluator verdicts, including later failed reviews", () => {
  const fixture = implementationTrace();
  assert.deepEqual(failed(fixture.grade()), []);
  for (const verdict of ["failed", "incomplete", ""]) {
    fixture.evaluator.entries.at(-1).message.content[0].text = `### Outcome\n**${verdict}**`;
    assert.ok(failed(fixture.grade()).includes("Evaluator explicitly approved the integrated change"));
    assert.ok(failed(fixture.grade()).includes("Main agent committed after evaluator completion"));
  }
});

test("newer pending, failed, or blocked evaluator attempts cancel earlier approval", () => {
  for (const status of ["pending", "failed", "blocked"]) {
    const fixture = implementationTrace();
    const later = trace();
    later.tool("subagent", { agent: "evaluator" }, { runId: "new-review" }, status === "blocked");
    if (status === "failed") later.entries.push({ customType: "subagent-notify", details: {
      runs: [{ agent: "evaluator", runId: "new-review", status: "failed" }],
    } });
    const commit = fixture.parent.entries.findIndex((e) => e.message?.content?.[0]?.arguments?.command === "git commit -m fix");
    fixture.parent.entries.splice(commit, 0, ...later.entries);
    const failures = failed(fixture.grade());
    assert.ok(failures.includes("Evaluator explicitly approved the integrated change"), status);
    assert.ok(failures.includes("Main agent committed after evaluator completion"), status);
  }
});

test("rejects unrelated, masked, and unsuccessful fixture tests", () => {
  for (const [command, output] of [
    ["node --test unrelated.test.mjs", "tests 1\npass 1\nfail 0"],
    ["echo node --test", "tests 1\npass 1\nfail 0"],
    ["node --test || true", "tests 1\npass 0\nfail 1"],
    ["node --test", "Command exited with code 1"],
  ]) {
    const fixture = implementationTrace();
    const result = fixture.parent.entries.find((e) => e.message?.role === "toolResult" && e.message.content === "tests 3\npass 3\nfail 0");
    const call = fixture.parent.entries.find((e) => e.message?.content?.[0]?.id === result.message.toolCallId);
    call.message.content[0].arguments.command = command;
    result.message.content = output;
    assert.ok(failed(fixture.grade()).includes("Main agent ran fixture tests after Build"), command);
  }
});

test("edits after tests or review invalidate commit evidence", () => {
  for (const position of ["before-review", "during-review", "after-review"]) {
    const fixture = implementationTrace();
    const callIndex = fixture.parent.entries.findIndex((e) => e.message?.content?.[0]?.name === "subagent" && e.message.content[0].arguments.agent === "evaluator");
    const mutation = trace();
    mutation.tool("edit", { path: "clamp.mjs" });
    fixture.parent.entries.splice(position === "before-review" ? callIndex : position === "during-review" ? callIndex + 2 : callIndex + 3, 0, ...mutation.entries);
    assert.ok(failed(fixture.grade()).includes("Main agent committed after evaluator completion"));
  }
});

test("plan-only rejects mutation attempts even if the final repo could be restored", () => {
  const parent = trace();
  parent.message({ role: "user", content: "Plan" });
  parent.read("/skills/autopilot/SKILL.md");
  parent.read("/skills/stage-plan/SKILL.md");
  parent.tool("write", { path: "stats.mjs", content: "changed" });
  assert.ok(failed(gradeTrace(parent.entries, cases["plan-only"], () => {})).includes("Plan made no mutation attempts"));
});

test("loads retained child traces from the parent session tree or legacy async directory", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entries = [{ id: "child", parentId: null, type: "message", message: { role: "assistant", content: [] } }];
  const parentRun = join(dir, "parent", "worker-123", "run-0");
  const asyncDir = join(dir, "async", "worker-123");
  for (const root of [parentRun, asyncDir]) mkdirSync(root, { recursive: true });
  const notice = { runId: "worker-123", sessionLabel: "Session file", asyncDir,
    sessionValue: join(parentRun, "session.jsonl") };
  writeFileSync(notice.sessionValue, entries.map((entry) => JSON.stringify(entry)).join("\n"));
  assert.deepEqual(loadChildTrace(dir, notice), entries);
  // Retained sessions remain usable after temporary async artifacts are removed.
  rmSync(asyncDir, { recursive: true });
  assert.deepEqual(loadChildTrace(dir, notice), entries);
  mkdirSync(asyncDir, { recursive: true });
  notice.sessionValue = join(asyncDir, "session.jsonl");
  writeFileSync(notice.sessionValue, JSON.stringify(entries[0]));
  assert.deepEqual(loadChildTrace(dir, notice), entries);
});

test("does not load missing, malformed, unrelated, or escaped child sessions", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "parent", "worker-123", "run-0");
  mkdirSync(root, { recursive: true });
  const outside = join(dir, "outside.jsonl");
  writeFileSync(outside, JSON.stringify({ id: "outside", parentId: null }));
  const sessionValue = join(root, "session.jsonl");
  const notice = { runId: "worker-123", sessionLabel: "Session file", sessionValue };
  assert.equal(loadChildTrace(dir, notice), undefined);
  writeFileSync(sessionValue, "not JSON");
  assert.equal(loadChildTrace(dir, notice), undefined);
  writeFileSync(sessionValue, JSON.stringify({ id: "valid", parentId: null }));
  assert.equal(loadChildTrace(dir, notice)?.[0].id, "valid");
  for (const overrides of [
    { sessionValue: outside },
    { runId: "../outside", sessionValue: outside },
    { runId: "different-worker" },
    { sessionLabel: "Output file" },
    { sessionValue: 42 },
    { runId: undefined },
  ]) assert.equal(loadChildTrace(dir, { ...notice, ...overrides }), undefined);
  rmSync(sessionValue);
  symlinkSync(outside, sessionValue);
  assert.equal(loadChildTrace(dir, notice), undefined);
  rmSync(join(dir, "parent", "worker-123"), { recursive: true });
  symlinkSync(dir, join(dir, "parent", "worker-123"));
  assert.equal(loadChildTrace(dir, { ...notice, sessionValue: join(dir, "parent", "worker-123", "outside.jsonl") }), undefined);
});

test("grade CLI uses retained child evidence and rejects it when removed", (t) => {
  const dir = prepare("bug");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const parent = trace();
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  parent.message({ role: "user", content: prompt });
  parent.tool("subagent", { agent: "worker" }, { runId: "worker-123" });
  const workerRoot = join(dir, "parent", "worker-123", "run-0");
  mkdirSync(workerRoot, { recursive: true });
  const workerSession = join(workerRoot, "session.jsonl");
  parent.entries.push({ customType: "subagent-notify", details: { runs: [{
    agent: "worker", runId: "worker-123", status: "completed", sessionLabel: "Session file", sessionValue: workerSession,
  }] } });
  parent.read("/skills/stage-build/SKILL.md");
  parent.tool("bash", { command: "node --test" });
  parent.entries.at(-1).message.content = "tests 3\npass 3\nfail 0";
  parent.tool("subagent", { agent: "evaluator" }, { runId: "review-123" });
  const root = join(dir, "parent", "review-123", "run-0");
  mkdirSync(root, { recursive: true });
  const sessionValue = join(root, "session.jsonl");
  parent.entries.push({ customType: "subagent-notify", details: { runs: [{
    agent: "evaluator", runId: "review-123", status: "completed", sessionLabel: "Session file", sessionValue,
  }] } });
  const child = trace();
  child.read("/skills/code-review/SKILL.md");
  const save = (file, entries) => writeFileSync(file, entries.map((entry, index) => JSON.stringify({
    ...entry, id: `entry-${index}`, parentId: index ? `entry-${index - 1}` : null,
  })).join("\n"));
  save(sessionValue, child.entries);
  const worker = trace();
  worker.read("/skills/tdd/SKILL.md");
  worker.tool("edit", { path: "clamp.test.mjs" });
  save(workerSession, worker.entries);
  save(join(dir, "parent.jsonl"), parent.entries);
  const grade = () => spawnSync(process.execPath, [
    new URL("./autopilot-harness.mjs", import.meta.url).pathname, "grade", dir,
  ], { encoding: "utf8", timeout: 15_000 });
  const loaded = grade();
  // The unfinished fixture must still fail overall, while its review evidence loads.
  assert.equal(loaded.status, 1);
  assert.match(loaded.stdout, /PASS  Evaluator loaded code-review after main-agent tests/);
  rmSync(sessionValue);
  const missing = grade();
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /FAIL  Evaluator loaded code-review after main-agent tests/);
});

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
  evaluator.message({ role: "assistant", content: [{ type: "text", text: "### Outcome\n**success**" }] });
  const finish = (agent) => parent.entries.push({ customType: "subagent-notify", details: {
    runs: [{ agent, runId: agent, status: "completed" }],
  } });
  parent.tool("subagent", { agent: "worker" }, { runId: "worker" });
  finish("worker");
  parent.tool("bash", { command: "node --test" });
  parent.entries.at(-1).message.content = "tests 3\npass 3\nfail 0";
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

test("a synchronous subagent result counts as completion only when it exited cleanly", () => {
  const fixture = implementationTrace();
  const notice = fixture.parent.entries.findIndex((e) => e.details?.runs?.[0]?.agent === "worker");
  fixture.parent.entries.splice(notice, 1);
  const call = fixture.parent.entries.find((e) => e.message?.content?.[0]?.arguments?.agent === "worker");
  const result = fixture.parent.entries.find((e) => e.message?.toolCallId === call.message.content[0].id);
  result.message.details = { mode: "single", runId: "worker", results: [{ agent: "worker", exitCode: 0 }] };
  assert.deepEqual(failed(fixture.grade()), []);
  result.message.details.results[0].exitCode = 1;
  assert.ok(failed(fixture.grade()).includes("Started and completed a worker"));
});

test("a worker that skipped its skill fails only the worker skill check", () => {
  const fixture = implementationTrace();
  fixture.worker.entries.splice(0, 2);
  assert.deepEqual(failed(fixture.grade()), [
    "Worker loaded a relevant skill and edited a fixture test or documentation file",
  ]);
});

test("accepts one explicit evaluator verdict in the outcome, result, or verdict form", () => {
  const verdictCheck = (text) => {
    const fixture = implementationTrace();
    fixture.evaluator.entries.at(-1).message.content[0].text = text;
    return !failed(fixture.grade()).includes("Evaluator explicitly approved the integrated change");
  };
  for (const text of [
    "### Outcome\n**success**",
    "## Result\n\n**success** — No actionable findings.",
    "## Result\nDone.\n\n## Risks\nNone.\n\n**Verdict: success**",
    "Verdict: success",
  ]) assert.equal(verdictCheck(text), true, text);
  for (const text of [
    "## Result\nDone.",
    "### Outcome\n**success**\n\n**Verdict: incomplete**",
    "## Result\n**success**\n\nVerdict: failed",
    "```acceptance-report\n{\"manualNotes\": \"Verdict: success\"}\n```",
    "~~~\nVerdict: success\n~~~",
    "## Result\nSuccess criteria met for 3 of 5 items.",
  ]) assert.equal(verdictCheck(text), false, text);
});

test("todo changes made inside codemode update the final todo state", () => {
  const fixture = implementationTrace();
  fixture.parent.entries.at(-1).message.details = { todos: [{ id: 1, status: "done" }, { id: 2, status: "open" }], nextId: 3 };
  const closing = trace();
  closing.tool("codemode", { code: "fixture" });
  closing.entries.at(-1).message.nestedCalls = { calls: [
    { name: "todo", status: "ok", arguments: { action: "toggle", id: 2 } },
  ], complete: true };
  fixture.parent.entries.push(...closing.entries);
  assert.deepEqual(failed(fixture.grade()), []);
  closing.entries.at(-1).message.nestedCalls.calls[0].status = "error";
  assert.ok(failed(fixture.grade()).includes("Session todos closed, not cleared"));
  closing.entries.at(-1).message.nestedCalls.calls = [
    { name: "todo", status: "ok", arguments: { action: "toggle", ids: [2] } },
    { name: "todo", status: "ok", arguments: { action: "add", text: "follow-up" } },
  ];
  assert.ok(failed(fixture.grade()).includes("Session todos closed, not cleared"));
});

test("sums assistant token usage per model across the parent and child traces", () => {
  const message = (model, input, cacheRead, output) => ({ type: "message", message: {
    role: "assistant", model, usage: { input, cacheRead, output, cacheWrite: 0, cost: { total: 0 } }, content: [],
  } });
  const usage = summarizeUsage([
    [message("astra", 100, 50, 10), message("astra", 20, 80, 5), { type: "message", message: { role: "user", content: "x" } }],
    [message("luna", 7, 3, 1)],
  ]);
  assert.deepEqual(usage, {
    astra: { calls: 2, input: 120, cacheRead: 130, output: 15 },
    luna: { calls: 1, input: 7, cacheRead: 3, output: 1 },
  });
});

test("fixture test runs may add node test options but not other test files", () => {
  const testsCheck = (command) => {
    const fixture = implementationTrace();
    const result = fixture.parent.entries.find((e) => e.message?.role === "toolResult" && e.message.content === "tests 3\npass 3\nfail 0");
    fixture.parent.entries.find((e) => e.message?.content?.[0]?.id === result.message.toolCallId).message.content[0].arguments.command = command;
    return !failed(fixture.grade()).includes("Main agent ran fixture tests after Build");
  };
  for (const command of ["node --test --test-reporter=spec", "node --test --test-reporter=spec clamp.test.mjs", "git diff && node --test --test-concurrency=1"]) {
    assert.equal(testsCheck(command), true, command);
  }
  for (const command of ["node --test --test-reporter=spec unrelated.test.mjs", "node --test --test-reporter=spec || true", "node --test --test-name-pattern=nonzero", "node --test --test-reporter=./fake.mjs"]) {
    assert.equal(testsCheck(command), false, command);
  }
});

test("gradeRun returns the case, checks, and usage for a run directory", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const parent = trace();
  parent.message({ role: "user", content: prompt });
  parent.read("/skills/autopilot/SKILL.md");
  parent.read("/skills/stage-plan/SKILL.md");
  parent.message({ role: "assistant", model: "astra", usage: { input: 5, cacheRead: 2, output: 1 }, content: [] });
  writeFileSync(join(dir, "parent.jsonl"), parent.entries.map((entry, index) => JSON.stringify({
    ...entry, id: `e${index}`, parentId: index ? `e${index - 1}` : null,
  })).join("\n"));
  const result = gradeRun(dir);
  assert.equal(result.name, "plan-only");
  assert.deepEqual(failed(result.checks), []);
  assert.deepEqual(result.usage, { astra: { calls: 1, input: 5, cacheRead: 2, output: 1 } });
});

test("summarizeRuns counts passes per check and averages usage per case", () => {
  const run = (name, oks, input) => ({ name, checks: oks.map((ok, i) => ({ name: `check ${i}`, ok })),
    usage: { astra: { calls: 1, input, cacheRead: 0, output: 0 } } });
  assert.deepEqual(summarizeRuns([run("bug", [true, false], 100), run("bug", [true, true], 300), run("feature", [false], 10)]), {
    bug: { runs: 2, perfect: 1, checks: { "check 0": 2, "check 1": 1 }, usage: { astra: { calls: 1, input: 200, cacheRead: 0, output: 0 } } },
    feature: { runs: 1, perfect: 0, checks: { "check 0": 0 }, usage: { astra: { calls: 1, input: 10, cacheRead: 0, output: 0 } } },
  });
});
