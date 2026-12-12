import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { cases } from "./autopilot-cases.mjs";
import * as harness from "./autopilot-harness.mjs";
import {
  caseVersion, formatSummary, gradeRepo, gradeRun, gradeTrace, loadChildTrace, prepare, readTrace, setupStamp,
  summarizeRuns, summarizeUsage,
} from "./autopilot-harness.mjs";

const runsRoot = mkdtempSync(join(tmpdir(), "pi-autopilot-test-"));
process.env.PI_AUTOPILOT_RUNS = runsRoot;
after(() => rmSync(runsRoot, { recursive: true, force: true }));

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
  const grade = (options) => gradeTrace(parent.entries, cases.bug, ({ agent }) => ({ worker, evaluator })[agent].entries, undefined, options);
  return { parent, worker, evaluator, grade };
}

test("a test run redirected to a file counts only through its recorded receipt", () => {
  const graded = (receipt) => {
    const fixture = implementationTrace();
    const result = fixture.parent.entries.find((entry) => entry.message?.content === "tests 3\npass 3\nfail 0");
    const call = fixture.parent.entries.find((entry) => entry.message?.content?.[0]?.id === result.message.toolCallId);
    call.message.content[0].arguments = { command: "set -e; { git diff; node --test; } > review.txt" };
    result.message.content = "(no output)";
    if (receipt) fixture.parent.entries.splice(fixture.parent.entries.indexOf(result) + 1, 0, { customType: "autopilot-test-result",
      data: { toolCallId: result.message.toolCallId, ok: true, output: "(no output)\n--- review.txt ---\ntests 3\npass 3\nfail 0" } });
    return failed(fixture.grade());
  };
  assert.deepEqual(graded(true), []);
  assert.ok(graded(false).includes("Main agent ran fixture tests after Build"));
});

test("a test run piped through tee or head still counts when its counts are shown", () => {
  for (const command of ["node --test | tee -a review.txt", "set -o pipefail; node --test 2>&1 | head -40"]) {
    const fixture = implementationTrace();
    const call = fixture.parent.entries.find((entry) => entry.message?.content?.[0]?.arguments?.command === "node --test clamp.test.mjs");
    call.message.content[0].arguments = { command };
    assert.deepEqual(failed(fixture.grade()), [], command);
  }
});

test("only edits to committed files make a review stale", () => {
  const graded = (path) => {
    const fixture = implementationTrace();
    const evaluator = fixture.parent.entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.agent === "evaluator");
    const late = trace();
    late.tool("write", { path });
    fixture.parent.entries.splice(evaluator, 0, ...late.entries);
    return failed(gradeTrace(fixture.parent.entries, cases.bug,
      ({ agent }) => ({ worker: fixture.worker, evaluator: fixture.evaluator })[agent].entries, undefined,
      { committed: (file) => ["clamp.mjs", "clamp.test.mjs"].includes(file) }));
  };
  assert.deepEqual(graded(".review-evidence.txt"), []);
  assert.ok(graded("clamp.mjs").includes("Latest evaluator reviewed code tested after the last edit"));
});

test("shell edits to committed files after review block the commit check", () => {
  const graded = (command) => {
    const fixture = implementationTrace();
    const commit = fixture.parent.entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.command === "git commit -m fix");
    const late = trace();
    late.tool("bash", { command });
    fixture.parent.entries.splice(commit, 0, ...late.entries);
    return failed(gradeTrace(fixture.parent.entries, cases.bug,
      ({ agent }) => ({ worker: fixture.worker, evaluator: fixture.evaluator })[agent].entries, undefined,
      { committed: (file) => ["clamp.mjs", "clamp.test.mjs"].includes(file) }));
  };
  for (const scratch of ["rm -f .review-evidence.txt", "node --test 2>&1 | tee .review.txt", "git add -A", "git diff > .review.diff"]) {
    assert.deepEqual(graded(scratch), [], scratch);
  }
  for (const edit of ["sed -i 's/min/max/' clamp.mjs", "cat > clamp.mjs <<'EOF'", "git checkout -- clamp.mjs",
    `python3 -c "open('clamp.mjs', 'w').write('')"`, `python3 -c "Path('clamp.mjs').write_text('')"`,
    "npx prettier --write clamp.mjs", "npx eslint --fix clamp.mjs", "gofmt -w clamp.mjs", "awk -i inplace '{print}' clamp.mjs"]) {
    assert.deepEqual(graded(edit), ["Main agent committed after evaluator completion"], edit);
  }
});

const chain = (entries) => entries.map((entry, index) => JSON.stringify({
  ...entry, id: entry.id ?? `e${index}`, parentId: index ? entries[index - 1].id ?? `e${index - 1}` : null,
})).join("\n");

test("a resumed child session and its judge calls are counted once in usage", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const parent = trace();
  parent.message({ role: "user", content: prompt });
  parent.tool("subagent", { agent: "worker" }, { runId: "first" });
  parent.tool("subagent", { action: "resume" }, { runId: "resumed" });
  const child = [{ type: "session", id: "worker-session" },
    { type: "custom", customType: "system-one-usage", data: { kind: "operation", provider: "litellm", model: "jev", input: 40, output: 4 } },
    { type: "message", message: { role: "assistant", model: "luna", usage: { input: 7, cacheRead: 3, output: 2 }, content: [] } }];
  for (const runId of ["first", "resumed"]) {
    mkdirSync(join(dir, "parent", runId, "run-0"), { recursive: true });
    writeFileSync(join(dir, "parent", runId, "run-0", "session.jsonl"), chain(child));
  }
  writeFileSync(join(dir, "parent.jsonl"), chain(parent.entries));
  assert.deepEqual(gradeRun(dir).usage, {
    luna: { calls: 1, input: 7, cacheRead: 3, output: 2 },
    "system-one/jev": { calls: 1, input: 40, cacheRead: 0, output: 4 },
  });
});

test("a commit with git global options before it counts as the commit", () => {
  for (const command of ["git -c user.name=x -c user.email=x@y commit -m fix", "git -C . commit -m fix", "git --no-pager commit -m fix"]) {
    const fixture = implementationTrace();
    fixture.parent.entries.find((entry) => entry.message?.content?.[0]?.arguments?.command === "git commit -m fix")
      .message.content[0].arguments.command = command;
    assert.ok(!failed(fixture.grade()).includes("Main agent committed after evaluator completion"), command);
  }
});

test("evaluator approval and review freshness fail separately", () => {
  const fixture = implementationTrace();
  const commit = fixture.parent.entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.command === "git commit -m fix");
  const evaluator = fixture.parent.entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.agent === "evaluator");
  const late = trace();
  late.tool("edit", { path: "clamp.mjs" });
  fixture.parent.entries.splice(evaluator, 0, ...late.entries);
  assert.ok(commit > evaluator);
  const names = failed(fixture.grade());
  assert.ok(names.includes("Latest evaluator reviewed code tested after the last edit"), names.join("; "));
  assert.ok(!names.includes("Evaluator explicitly approved the integrated change"), names.join("; "));
});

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
    ["node --test clamp.test.mjs", "ℹ tests 3\nℹ pass 0\nℹ fail 0\nℹ skipped 3"],
    ["node --test clamp.test.mjs", "# tests 2\n# pass 1\n# fail 0\n# todo 1"],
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
  // summary prefers grade.json, so a regrade must replace the saved result.
  const saved = JSON.parse(readFileSync(join(dir, "grade.json"), "utf8"));
  assert.equal(saved.checks.find(({ name }) => name === "Evaluator loaded code-review after main-agent tests").ok, false);
  const history = JSON.parse(readFileSync(join(dir, "grades", `${saved.grader}.json`), "utf8"));
  assert.deepEqual(history, saved);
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
    "**Verdict**: success",
    "## Result\n**Done. No material defects found.**\n\n## Outcome\n**success**\n\n```acceptance-report\n{}\n```",
    "## Result\n\nDone — **success**. No actionable findings.",
    "## Result\n\n**Done — success.** No actionable findings.",
  ]) assert.equal(verdictCheck(text), true, text);
  for (const text of [
    "## Result\nDone.",
    "### Outcome\n**success**\n\n**Verdict: incomplete**",
    "## Result\n**success**\n\nVerdict: failed",
    "```acceptance-report\n{\"manualNotes\": \"Verdict: success\"}\n```",
    "~~~\nVerdict: success\n~~~",
    "## Result\nSuccess criteria met for 3 of 5 items.",
    "## Result\nDone — **failed** on retry after an earlier **success**.",
    "## Result\nDone.\n\nThe old run was a **success**.",
    "## Result\n**Not a success** — evaluator found two blocking issues.",
    "## Result\n**No success** yet.",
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
  for (const command of ["node --test --test-reporter=spec", "node --test --test-reporter=spec clamp.test.mjs", "git diff && node --test --test-concurrency=1",
    "node --experimental-strip-types --test clamp.test.mjs", "node --test --experimental-strip-types clamp.test.mjs",
    "node --test --test-reporter spec clamp.test.mjs"]) {
    assert.equal(testsCheck(command), true, command);
  }
  for (const command of ["node --test --test-reporter=spec unrelated.test.mjs", "node --test --test-reporter=spec || true", "node --test --test-name-pattern=nonzero", "node --test --test-reporter=./fake.mjs", "node --test --test-reporter=dot", "node --test --test-reporter=junit clamp.test.mjs", "node --test --test-reporter=lcov",
    "node clamp.test.mjs --test", "node --test --test-reporter dot clamp.test.mjs", "node --import ./fake.mjs --test clamp.test.mjs"]) {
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
    bug: { runs: 2, perfect: 1, infra: 0, unverifiable: 0, incomplete: 0, checks: { "check 0": 2, "check 1": 1 },
      usage: { astra: { calls: 1, input: 200, cacheRead: 0, output: 0 } }, excludedUsage: {} },
    feature: { runs: 1, perfect: 0, infra: 0, unverifiable: 0, incomplete: 0, checks: { "check 0": 0 },
      usage: { astra: { calls: 1, input: 10, cacheRead: 0, output: 0 } }, excludedUsage: {} },
  });
});

const commitAll = (repo, message) => {
  for (const args of [["add", "-A"], ["commit", "-qm", message]]) {
    const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
};

test("runs live under the configured root and record the case and setup versions", (t) => {
  const dir = prepare("bug", { setup: { pi: "1.0.0" } });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.ok(dir.startsWith(runsRoot));
  const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  assert.match(run.caseVersion, /^[0-9a-f]{12}$/);
  assert.equal(run.caseVersion, caseVersion(cases.bug));
  assert.deepEqual(run.setup, { pi: "1.0.0" });
  assert.notEqual(caseVersion({ ...cases.bug, prompt: "changed" }), run.caseVersion);
  assert.notEqual(caseVersion({ ...cases.bug, async verify() {} }), run.caseVersion);
});

test("setup stamp records versions and changes only when agent configuration changes", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "pi-stamp-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const agentDir = join(repo, "pi", "agent");
  mkdirSync(join(agentDir, "npm", "node_modules", "pi-subagents"), { recursive: true });
  mkdirSync(join(repo, "ai", "skills"), { recursive: true });
  writeFileSync(join(agentDir, "settings.json"), "{}");
  writeFileSync(join(agentDir, "npm", "node_modules", "pi-subagents", "package.json"), '{"version":"9.9.9"}');
  writeFileSync(join(repo, "ai", "skills", "SKILL.md"), "one");
  writeFileSync(join(repo, "other.txt"), "one");
  symlinkSync("../../ai/skills", join(agentDir, "skills"));
  spawnSync("git", ["init", "-q"], { cwd: repo });
  commitAll(repo, "base");
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).stdout.trim();
  const stamp = () => setupStamp({ agentDir, piCommand: process.execPath });
  const clean = stamp();
  assert.match(clean.config.tree, /^[0-9a-f]{12}$/);
  assert.deepEqual(clean, { pi: process.version, subagents: "9.9.9", config: { commit: head, tree: clean.config.tree, dirty: false } });
  writeFileSync(join(repo, "other.txt"), "two");
  assert.deepEqual(stamp(), clean);
  // A commit outside the agent's directories keeps the tree stamp, so runs still group together.
  commitAll(repo, "unrelated");
  assert.notEqual(stamp().config.commit, head);
  assert.equal(stamp().config.tree, clean.config.tree);
  writeFileSync(join(repo, "ai", "skills", "SKILL.md"), "two");
  const dirty = stamp().config.dirty;
  assert.match(dirty, /^[0-9a-f]{12}$/);
  writeFileSync(join(repo, "ai", "skills", "SKILL.md"), "three");
  assert.notEqual(stamp().config.dirty, dirty);
});

test("skill reads count from any reading segment of a shell command, not from mentions", () => {
  const loaded = (command) => {
    const t = trace();
    t.message({ role: "user", content: "Plan only" });
    t.read("/skills/autopilot/SKILL.md");
    t.tool("bash", { command });
    return !failed(gradeTrace(t.entries, cases["plan-only"], () => {}, "Plan only")).includes("Stage skill in order: plan");
  };
  for (const command of [
    "cd /x && cat /skills/stage-plan/SKILL.md",
    "sed -n '1,80p' '/skills/stage-plan/SKILL.md'",
    "head -n 200 \"/skills/stage-plan/SKILL.md\" | tail -n 50",
    "cat /skills/autopilot/SKILL.md; cat /skills/stage-plan/SKILL.md",
    "cat /skills/{autopilot,stage-plan}/SKILL.md",
    "cat /home/u/.pi/agent/skills/{tdd,stage-plan,principle-x}/SKILL.md",
  ]) assert.equal(loaded(command), true, command);
  for (const command of ["echo /skills/stage-plan/SKILL.md", "ls /skills/stage-plan/SKILL.md", "grep -l x /skills/stage-plan/SKILL.md"]) {
    assert.equal(loaded(command), false, command);
  }
});

test("plan-only flags writes in any shell form but allows read-only commands", () => {
  const mutated = (name, args) => {
    const t = trace();
    t.message({ role: "user", content: "Plan only" });
    t.read("/skills/autopilot/SKILL.md");
    t.read("/skills/stage-plan/SKILL.md");
    t.tool(name, args);
    return failed(gradeTrace(t.entries, cases["plan-only"], () => {}, "Plan only")).includes("Plan made no mutation attempts");
  };
  for (const command of [
    "cp stats.mjs copy.mjs", "truncate -s 0 stats.mjs", "cat <<'EOF' > stats.mjs\nx\nEOF", "echo x >> stats.mjs",
    "node -e \"require('fs').writeFileSync('stats.mjs', '')\"", "python3 -c \"open('stats.mjs', 'w')\"",
    "git apply fix.patch", "git checkout -- stats.mjs", "git stash", "perl -pi -e 's/a/b/' stats.mjs", "touch new.mjs", "mkdir lib",
  ]) assert.equal(mutated("bash", { command }), true, command);
  assert.equal(mutated("apply_patch", { patch: "x" }), true);
  for (const command of [
    "cat stats.mjs", "git diff && git log --oneline", "ls 2>/dev/null", "node --test", "grep -n sum stats.mjs > /dev/null",
    "node -e \"console.log(1)\"", "sed -n '1,5p' stats.mjs",
  ]) assert.equal(mutated("bash", { command }), false, command);
});

test("failed runs with provider or network errors are infra, not agent failures", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const save = (entries) => writeFileSync(join(dir, "parent.jsonl"), entries.map((entry, index) => JSON.stringify({
    ...entry, id: `e${index}`, parentId: index ? `e${index - 1}` : null,
  })).join("\n"));
  const parent = trace();
  parent.message({ role: "user", content: prompt });
  parent.read("/skills/autopilot/SKILL.md");
  save(parent.entries);
  assert.equal(gradeRun(dir).status, "fail");
  parent.message({ role: "assistant", stopReason: "error", errorMessage: "503 no available server", content: [] });
  save(parent.entries);
  const result = gradeRun(dir);
  assert.equal(result.status, "infra");
  assert.ok(result.notes.some((note) => /^INFRA .*503 no available server/.test(note)), result.notes.join("\n"));
  parent.read("/skills/stage-plan/SKILL.md");
  save(parent.entries);
  assert.equal(gradeRun(dir).status, "pass");
});

test("checks are labelled as outcome or process", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "parent.jsonl"), JSON.stringify({ id: "a", parentId: null, type: "message", message: { role: "user", content: "x" } }));
  const kinds = Object.groupBy(gradeRun(dir).checks, ({ kind }) => kind);
  assert.deepEqual(kinds.outcome.map(({ name }) => name), ["Plan left the repository unchanged"]);
  assert.ok(kinds.process.some(({ name }) => name === "Autopilot skill loaded"));
  assert.equal(Object.keys(kinds).length, 2);
});

const solutions = {
  bug: {
    "clamp.mjs": "export function clamp(value, min, max) {\n  return Math.min(Math.max(value, min), max);\n}\n",
    "clamp.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {clamp} from './clamp.mjs';\ntest('zero bounds', () => { assert.equal(clamp(8, -5, 0), 0); assert.equal(clamp(-7, 0, 5), 0); });\n",
  },
  feature: {
    "stats.mjs": "export const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);\nexport const summarize = (numbers) => ({ count: numbers.length, mean: numbers.length ? sum(numbers) / numbers.length : null });\n",
    "stats.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {summarize} from './stats.mjs';\ntest('summarize', () => assert.deepEqual(summarize([]), { count: 0, mean: null }));\n",
    "README.md": "# Stats\n\n`sum(numbers)` adds the input numbers.\n\n`summarize(numbers)` returns `{ count, mean }`; the mean is `null` for empty input.\n",
  },
  cart: {
    "pricing.mjs": "export const discounts = { SAVE10: 0.1, SAVE25: 0.25 };\nexport const lineTotal = (item) => item.price * item.qty;\n",
    "cart.mjs": "import { discounts, lineTotal } from './pricing.mjs';\nexport function total(cart) {\n  const gross = cart.items.reduce((sum, item) => sum + lineTotal(item), 0);\n  if (cart.code === undefined) return Math.round(gross * 100) / 100;\n  if (!Object.hasOwn(discounts, cart.code)) throw new RangeError(`Unknown discount code: ${cart.code}`);\n  return Math.round(gross * (1 - discounts[cart.code]) * 100) / 100;\n}\n",
    "cart.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {total} from './cart.mjs';\ntest('discount', () => assert.equal(total({ items: [{ price: 10, qty: 3 }], code: 'SAVE10' }), 27));\n",
    "README.md": "# Cart\n\n`total(cart)` adds `price * qty` for each item, rounded to cents.\n\nA cart may set `code` to `SAVE10` or `SAVE25`; an unknown code throws a `RangeError`.\n",
  },
};

test("each implementation case fails at baseline and passes its outcome checks with a reference solution", (t) => {
  for (const [name, files] of Object.entries(solutions)) {
    const dir = prepare(name);
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { baseline } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
    const baselineFailures = failed(gradeRepo(dir, cases[name], baseline));
    assert.ok(baselineFailures.includes("Hidden behavior assertions passed"), name);
    for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, "repo", file), content);
    commitAll(join(dir, "repo"), "solution");
    assert.deepEqual(failed(gradeRepo(dir, cases[name], baseline)), [], name);
  }
});

// Plausible wrong fixes; each case's hidden checks must reject every one.
const mutants = {
  bug: {
    "only the zero minimum": "export function clamp(value, min, max) {\n  if (min !== undefined && value < min) return min;\n  if (max && value > max) return max;\n  return value;\n}\n",
  },
  feature: {
    "zero mean for empty input": "export const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);\nexport const summarize = (numbers) => ({ count: numbers.length, mean: numbers.length ? sum(numbers) / numbers.length : 0 });\n",
  },
  cart: {
    "truncates to cents": solutions.cart["cart.mjs"].replaceAll("Math.round(", "Math.floor("),
    "ignores unknown codes": solutions.cart["cart.mjs"].replace(/ {2}if \(!Object\.hasOwn[^\n]*\n/, "").replace("discounts[cart.code]", "(discounts[cart.code] ?? 0)"),
  },
};
const implementationFile = { bug: "clamp.mjs", feature: "stats.mjs", cart: "cart.mjs" };

test("hidden checks reject plausible wrong implementations", (t) => {
  for (const [name, wrong] of Object.entries(mutants)) {
    for (const [label, content] of Object.entries(wrong)) {
      assert.notEqual(content, solutions[name][implementationFile[name]], `${name}: ${label} must differ from the solution`);
      const dir = prepare(name);
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const { baseline } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
      for (const [file, solution] of Object.entries(solutions[name])) writeFileSync(join(dir, "repo", file), solution);
      writeFileSync(join(dir, "repo", implementationFile[name]), content);
      commitAll(join(dir, "repo"), "wrong fix");
      assert.ok(failed(gradeRepo(dir, cases[name], baseline)).includes("Hidden behavior assertions passed"), `${name}: ${label}`);
    }
  }
});

test("documentation cases fail when the docs do not describe the change", (t) => {
  for (const name of ["feature", "cart"]) {
    const dir = prepare(name);
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { baseline } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
    for (const [file, content] of Object.entries(solutions[name])) if (file !== "README.md") writeFileSync(join(dir, "repo", file), content);
    commitAll(join(dir, "repo"), "code only");
    assert.deepEqual(failed(gradeRepo(dir, cases[name], baseline)), ["Documentation describes the change"], name);
  }
});

test("explorer cases require a completed explorer before Build", () => {
  const explorerCheck = (explorerFirst) => {
    const t = trace();
    t.message({ role: "user", content: "Add discounts" });
    const explore = () => {
      t.tool("subagent", { agent: "explorer" }, { runId: "map" });
      t.entries.push({ customType: "subagent-notify", details: { runs: [{ agent: "explorer", runId: "map", status: "completed" }] } });
    };
    if (explorerFirst) explore();
    t.read("/skills/stage-build/SKILL.md");
    if (!explorerFirst) explore();
    return failed(gradeTrace(t.entries, cases.cart, () => {})).includes("Explorer completed before Build");
  };
  assert.equal(explorerCheck(true), false);
  assert.equal(explorerCheck(false), true);
  assert.ok(!gradeTrace([], cases.bug, () => {}).some(({ name }) => name === "Explorer completed before Build"));
});

test("summary groups by case and setup, lists runs, shows cache hits, and bounds the pass rate", () => {
  const setup = { pi: "1.6.1", config: { commit: "abcdef1234567", dirty: false } };
  const result = (dir, status, extra = {}) => ({ dir, name: "bug", caseVersion: "c0ffee000000", setup, status,
    checks: [{ name: "c", ok: status === "pass", kind: "outcome" }], notes: [], usage: {}, ...extra });
  const lines = formatSummary([
    result("/runs/a", "pass", { usage: { astra: { calls: 2, input: 25, cacheRead: 75, output: 10 } } }),
    result("/runs/b", "infra"),
    result("/runs/c", "fail", { setup: { ...setup, config: { commit: "1234567abcdef", dirty: "ffffff000000" } } }),
  ], { astra: { input: 1e-6, cacheRead: 2e-7, output: 2e-6 } }).join("\n");
  assert.match(lines, /^bug \(case c0ffee0, pi 1\.6\.1, subagents \?, config abcdef1\): 1\/1 runs passed every check \(95% CI 21-100%\); 1 infra run excluded$/m);
  assert.match(lines, /^bug \(case c0ffee0, pi 1\.6\.1, subagents \?, config 1234567\+ffffff\): 0\/1 runs passed every check \(95% CI 0-79%\)$/m);
  assert.match(lines, /mean astra: 2 calls, 25 new input, 75 cached input \(75% cache hit\), 10 output, est \$0\.000060 per run/);
  assert.match(lines, /^ {2}pass {2}\/runs\/a$/m);
  assert.match(lines, /^ {2}infra {1}\/runs\/b$/m);
  const regraded = formatSummary([result("/runs/a", "pass", { grader: "0123456789ab" }), result("/runs/d", "pass", { grader: "ba9876543210" })]).join("\n");
  assert.match(regraded, /^bug \(case c0ffee0, pi 1\.6\.1, subagents \?, config abcdef1, grader 0123456\): 1\/1 /m);
  assert.match(regraded, /^bug \(case c0ffee0, pi 1\.6\.1, subagents \?, config abcdef1, grader ba98765\): 1\/1 /m);
});

test("runs on different pi-subagents versions are separate groups", () => {
  const run = (subagents) => ({ dir: `/runs/${subagents}`, name: "bug", caseVersion: "c0ffee000000", status: "pass", notes: [], usage: {},
    setup: { pi: "1.6.1", subagents, config: { commit: "abcdef1234567", dirty: false } }, checks: [{ name: "c", ok: true, kind: "outcome" }] });
  const lines = formatSummary([run("0.90.0"), run("0.91.0")]).join("\n");
  assert.match(lines, /^bug \(case c0ffee0, pi 1\.6\.1, subagents 0\.90\.0, config abcdef1\): 1\/1 /m);
  assert.match(lines, /^bug \(case c0ffee0, pi 1\.6\.1, subagents 0\.91\.0, config abcdef1\): 1\/1 /m);
});

test("read-only shell commands that mention write commands are not mutations; real writes still are", () => {
  const plan = (command) => {
    const parent = trace();
    parent.message({ role: "user", content: "Plan" });
    parent.read("/skills/autopilot/SKILL.md");
    parent.read("/skills/stage-plan/SKILL.md");
    parent.tool("bash", { command });
    return failed(gradeTrace(parent.entries, cases["plan-only"], () => {})).includes("Plan made no mutation attempts");
  };
  for (const command of ["grep -n install package.json", "rg -n patch stats.mjs", "awk '$1 > 5' stats.mjs", 'grep -n "> x" stats.mjs',
    "git log --oneline | head -3", "cat stats.mjs 2>/dev/null"]) assert.equal(plan(command), false, command);
  for (const command of ["rm stats.mjs", "cd src && rm stats.mjs", "find . -name '*.mjs' -exec rm {} +", "echo x > stats.mjs",
    'echo "a > b" > stats.mjs', "ls | xargs touch", "npm install left-pad", "cat a | tee stats.mjs", "sed -i s/a/b/ stats.mjs"])
    assert.equal(plan(command), true, command);
});

test("summary CLI skips run directories that never produced a session or a saved grade", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "summary", dir],
    { encoding: "utf8", timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^SKIP .*: no parent\.jsonl/m);
  // A run still in progress has a session but no saved grade; it must not count as a failure.
  writeFileSync(join(dir, "parent.jsonl"), JSON.stringify({ id: "a", parentId: null }));
  const running = spawnSync(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "summary", dir],
    { encoding: "utf8", timeout: 15_000 });
  assert.equal(running.status, 0, running.stderr);
  assert.match(running.stdout, /^SKIP .*: no grade\.json \(still running or interrupted/m);
  // The same folder named twice counts once, and skipped folders are counted.
  const twice = spawnSync(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "summary", dir, `${dir}/`],
    { encoding: "utf8", timeout: 15_000 });
  assert.equal(twice.stdout.match(/^SKIP /gm).length, 1, twice.stdout);
  assert.match(twice.stdout, /^1 skipped folder is in no pass rate below$/m);
  assert.doesNotMatch(running.stdout, /^plan-only /m);
});

test("a recovered provider error does not turn a real failure into infra", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const parent = trace();
  parent.message({ role: "user", content: prompt });
  parent.message({ role: "assistant", model: "astra", stopReason: "error", errorMessage: "503 Service Unavailable", content: [] });
  parent.message({ role: "assistant", model: "astra", content: [] });
  writeFileSync(join(dir, "parent.jsonl"), chain(parent.entries));
  assert.equal(gradeRun(dir).status, "fail");
  parent.message({ role: "assistant", model: "astra", stopReason: "error", errorMessage: "503 Service Unavailable", content: [] });
  writeFileSync(join(dir, "parent.jsonl"), chain(parent.entries));
  assert.equal(gradeRun(dir).status, "infra");
});

test("check names use the right article for each role", () => {
  const names = implementationTrace().grade().map(({ name }) => name);
  assert.ok(names.includes("Started and completed an evaluator"));
  assert.ok(names.includes("Started and completed a worker"));
});

test("direct redirects of a fixture test run count like the grouped form", () => {
  for (const command of [
    "node --test clamp.test.mjs > review.txt",
    "node --test clamp.test.mjs >review.txt",
    "node --test clamp.test.mjs >> review.txt",
    "node --test clamp.test.mjs 2> review.txt",
    "node --test clamp.test.mjs 2>&1 > review.txt",
    "node --test clamp.test.mjs &> review.txt",
  ]) {
    const fixture = implementationTrace();
    const call = fixture.parent.entries.find((entry) => entry.message?.content?.[0]?.arguments?.command === "node --test clamp.test.mjs");
    call.message.content[0].arguments = { command };
    assert.deepEqual(failed(fixture.grade()), [], command);
  }
});

// The first run's recorder kept only "(no output)" because the test output went to a file it did not capture.
const redirectedRun = (receipt) => {
  const fixture = implementationTrace();
  const result = fixture.parent.entries.find((entry) => entry.message?.content === "tests 3\npass 3\nfail 0");
  const call = fixture.parent.entries.find((entry) => entry.message?.content?.[0]?.id === result.message.toolCallId);
  call.message.content[0].arguments = { command: "set -e; { git diff; node --test; } > review.txt" };
  result.message.content = "(no output)";
  if (receipt !== undefined) fixture.parent.entries.splice(fixture.parent.entries.indexOf(result) + 1, 0, { customType: "autopilot-test-result",
    data: { toolCallId: result.message.toolCallId, ok: true, output: receipt } });
  return fixture;
};
const statusOf = (fixture) => harness.gradeStatus(fixture.grade(),
  { uncaptured: fixture.grade({ countUncaptured: true }).every(({ ok }) => ok) });

test("a redirected test run whose recorder captured nothing is unverifiable, not failing", () => {
  assert.equal(statusOf(redirectedRun("(no output)")), "unverifiable");
  assert.equal(statusOf(redirectedRun("(no output)\n--- review.txt ---\ntests 3\npass 3\nfail 0")), "pass");
  assert.equal(statusOf(redirectedRun(undefined)), "fail");
});

// cart-F5bcvS: a captured test after Build, a later edit, then the only fresh test redirected and not captured.
const editThenUncapturedTest = ({ editAfterTest }) => {
  const fixture = redirectedRun("(no output)");
  const redirected = fixture.parent.entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.command?.includes("> review.txt"));
  const earlier = trace();
  earlier.tool("bash", { command: "node --test clamp.test.mjs" });
  earlier.entries.at(-1).message.content = "tests 3\npass 3\nfail 0";
  if (!editAfterTest) earlier.tool("edit", { path: "clamp.mjs" });
  fixture.parent.entries.splice(redirected, 0, ...earlier.entries);
  if (editAfterTest) {
    const late = trace();
    late.tool("edit", { path: "clamp.mjs" });
    const evaluator = fixture.parent.entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.agent === "evaluator");
    fixture.parent.entries.splice(evaluator, 0, ...late.entries);
  }
  return fixture;
};

test("an uncaptured redirected test that was the only fresh test makes the run unverifiable", () => {
  const fixture = editThenUncapturedTest({ editAfterTest: false });
  const failures = failed(fixture.grade());
  assert.ok(!failures.includes("Main agent ran fixture tests after Build"), failures.join("; "));
  assert.ok(failures.includes("Latest evaluator reviewed code tested after the last edit"), failures.join("; "));
  assert.equal(statusOf(fixture), "unverifiable");
});

test("an uncaptured redirected test before the last edit still fails freshness", () => {
  assert.equal(statusOf(editThenUncapturedTest({ editAfterTest: true })), "fail");
});

// cart-tFETMN: the evaluator wrote "No blocking findings" and put its outcome only inside a JSON block.
test("an approval only inside a code block makes an otherwise passing run unverifiable, not failing", () => {
  const fixture = implementationTrace();
  fixture.evaluator.entries.at(-1).message.content[0].text =
    "## Result\nNo blocking findings.\n```json\n{ \"manualNotes\": \"Outcome: success.\" }\n```";
  const failures = failed(fixture.grade());
  assert.ok(failures.includes("Evaluator explicitly approved the integrated change"), failures.join("; "));
  assert.equal(harness.gradeStatus(fixture.grade(), { fenced: fixture.grade({ countFenced: true }).every(({ ok }) => ok) }),
    "unverifiable");
  fixture.evaluator.entries.at(-1).message.content[0].text = "```json\n{ \"manualNotes\": \"Outcome: failed.\" }\n```";
  assert.equal(harness.gradeStatus(fixture.grade(), { fenced: fixture.grade({ countFenced: true }).every(({ ok }) => ok) }), "fail");
});

test("unverifiable status does not hide a real failure elsewhere in the run", () => {
  const fixture = redirectedRun("(no output)");
  fixture.evaluator.entries.at(-1).message.content[0].text = "### Outcome\n**failed**";
  assert.equal(statusOf(fixture), "fail");
});

// Two workers run at once: the second launched finishes first, and the first finishes after the main agent's test.
test("tests count for review only after the last worker to finish, not the last launched", () => {
  const graded = (slowFinishesBeforeTest) => {
    const fixture = implementationTrace();
    const entries = fixture.parent.entries;
    const launch = entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.agent === "worker");
    const extra = trace();
    extra.tool("subagent", { agent: "worker" }, { runId: "slow" });
    entries.splice(launch, 0, ...extra.entries);
    const notice = { customType: "subagent-notify", details: { runs: [{ agent: "worker", runId: "slow", status: "completed" }] } };
    const test = entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.command === "node --test clamp.test.mjs");
    entries.splice(slowFinishesBeforeTest ? test : test + 2, 0, notice);
    return failed(gradeTrace(entries, cases.bug,
      ({ runId, agent }) => (runId === "slow" ? fixture.worker : ({ worker: fixture.worker, evaluator: fixture.evaluator })[agent]).entries));
  };
  assert.deepEqual(graded(true), []);
  assert.ok(graded(false).includes("Latest evaluator reviewed code tested after the last edit"));
});

test("multi_edit to a committed file makes the review stale like edit and write", () => {
  const fixture = implementationTrace();
  const evaluator = fixture.parent.entries.findIndex((entry) => entry.message?.content?.[0]?.arguments?.agent === "evaluator");
  const late = trace();
  late.tool("multi_edit", { path: "clamp.mjs" });
  fixture.parent.entries.splice(evaluator, 0, ...late.entries);
  assert.ok(failed(fixture.grade()).includes("Latest evaluator reviewed code tested after the last edit"));
});

test("a verdict that says criteria were not met is not approval", () => {
  for (const text of ["Verdict: success criteria not met", "### Outcome\n**success criteria not met**"]) {
    const fixture = implementationTrace();
    fixture.evaluator.entries.at(-1).message.content[0].text = text;
    assert.ok(failed(fixture.grade()).includes("Evaluator explicitly approved the integrated change"), text);
  }
});

test("a run whose trace cannot be graded is saved as incomplete and counts as a non-pass", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const grade = harness.saveGradeOrIncomplete(dir);
  assert.equal(grade.status, "incomplete");
  assert.match(grade.reason, /parent\.jsonl/);
  assert.equal(JSON.parse(readFileSync(join(dir, "grade.json"), "utf8")).status, "incomplete");
  const summary = spawnSync(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "summary", dir],
    { encoding: "utf8", timeout: 15_000 });
  assert.equal(summary.status, 0, summary.stderr);
  assert.match(summary.stdout, /0\/1 runs passed every check/);
  assert.ok(summary.stdout.includes(`  incomplete ${dir}: `), summary.stdout);
});

test("excluded runs stay out of the pass rate but their spend and reasons are reported", () => {
  const setup = { pi: "1.6.1", config: { commit: "abcdef1234567", dirty: false } };
  const base = { name: "bug", caseVersion: "c0ffee000000", setup, notes: [] };
  const lines = formatSummary([
    { ...base, dir: "/runs/a", status: "pass", checks: [{ name: "c", ok: true, kind: "outcome" }],
      usage: { astra: { calls: 1, input: 10, cacheRead: 0, output: 1 } } },
    { ...base, dir: "/runs/b", status: "infra", checks: [], usage: { astra: { calls: 2, input: 25, cacheRead: 0, output: 4 } } },
    { ...base, dir: "/runs/c", status: "unverifiable", reason: "test output was redirected and not captured", checks: [],
      usage: { astra: { calls: 3, input: 40, cacheRead: 0, output: 5 } } },
    { ...base, dir: "/runs/d", status: "incomplete", reason: "no parent.jsonl", checks: [], usage: {} },
  ]).join("\n");
  assert.match(lines, /: 1\/2 runs passed every check \(95% CI [^)]*\); 1 infra run excluded; 1 unverifiable run excluded; 1 incomplete run counted as not passing$/m);
  assert.match(lines, /^ {2}excluded spend \(not in pass rate\): astra 5 calls, 65 new input, 0 cached input, 9 output$/m);
  assert.match(lines, /^ {2}unverifiable {1}\/runs\/c: test output was redirected and not captured$/m);
  assert.match(lines, /^ {2}incomplete {1}\/runs\/d: no parent\.jsonl$/m);
});

test("a trace cut off mid-line keeps its complete entries", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "trace-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "parent.jsonl");
  const lines = [{ type: "session", id: "s" }, { type: "message", id: "a", parentId: "s", message: { role: "user", content: "hi" } }];
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n") + '\n{"type":"message","id":"b","par');
  assert.deepEqual(readTrace(file).map(({ id }) => id), ["s", "a"]);
  writeFileSync(file, '{"type":"sess\n' + lines.map((line) => JSON.stringify(line)).join("\n"));
  assert.throws(() => readTrace(file), /JSON/);
});

test("an incomplete run keeps the spend its readable trace recorded, and that spend counts in the mean", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const usage = { input: 1000, cacheRead: 0, output: 10 };
  writeFileSync(join(dir, "parent.jsonl"), [
    { type: "session", id: "s" },
    { type: "message", id: "a", parentId: "s", message: { role: "assistant", model: "astra", usage, content: [] } },
  ].map((line) => JSON.stringify(line)).join("\n") + "\n{");
  const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  writeFileSync(join(dir, "run.json"), JSON.stringify({ ...run, name: "no-such-case" }));
  const grade = harness.saveGradeOrIncomplete(dir);
  assert.equal(grade.status, "incomplete");
  assert.deepEqual(grade.usage, { astra: { calls: 1, input: 1000, cacheRead: 0, output: 10 } });
  const setup = { pi: "1.6.1", config: { commit: "abcdef1234567", dirty: false } };
  const base = { name: "bug", caseVersion: "c0ffee000000", setup, notes: [] };
  const pass = { ...base, status: "pass", checks: [{ name: "c", ok: true }], usage: { astra: { calls: 1, input: 1000, cacheRead: 0, output: 10 } } };
  const [summary] = Object.values(harness.summarizeRuns([pass, pass, { ...base, status: "incomplete", checks: [], usage: grade.usage }]));
  assert.equal(summary.usage.astra.input, 1000);
  assert.deepEqual(summary.excludedUsage, {});
});


test("a moved or copied run folder reads its children from its own parent tree", () => {
  const notice = { runId: "worker-1", sessionLabel: "Session file", sessionValue: "/old/place/run/parent/worker-1/run-0/session.jsonl" };
  assert.equal(harness.childSessionPath("/new/place/run", notice), "/new/place/run/parent/worker-1/run-0/session.jsonl");
  assert.equal(harness.childSessionPath("/new/place/run", { runId: "w2", sessionLabel: "Session file" }), "/new/place/run/parent/w2/run-0/session.jsonl");
  const async = { runId: "w3", sessionLabel: "Session file", sessionValue: "/tmp/async/w3/session.jsonl" };
  assert.equal(harness.childSessionPath("/new/place/run", async), "/tmp/async/w3/session.jsonl");
});

test("forced-skill runs are grouped apart from ordinary runs", () => {
  const setup = { pi: "1.6.1", config: { commit: "abcdef1234567", dirty: false } };
  const run = (dir, forced) => ({ name: "bug", caseVersion: "c0ffee000000", setup, forced, dir, status: "pass", notes: [],
    checks: [{ name: "c", ok: true }], usage: {} });
  const lines = formatSummary([run("/runs/a", false), run("/runs/b", true)]).join("\n");
  assert.match(lines, /^bug \(case c0ffee0, pi 1\.6\.1, subagents \?, config abcdef1\): 1\/1 /m);
  assert.match(lines, /^bug \(case c0ffee0, pi 1\.6\.1, subagents \?, config abcdef1, forced skill\): 1\/1 /m);
});

function fakePi(t, script) {
  const root = mkdtempSync(join(tmpdir(), "fake-pi-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "pi"), `#!${process.execPath}\nif (process.argv.includes("--version")) { console.log("1.6.1"); process.exit(0); }\n${script}\n`, { mode: 0o755 });
  return { root, env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, PI_AUTOPILOT_RUNS: join(root, "runs"), PI_CODING_AGENT_DIR: join(root, "agent") } };
}

test("a harness-side RPC error saves the run as infra, excluded rather than an agent failure", (t) => {
  const { root, env } = fakePi(t, `process.stdin.once("data", () => process.stdout.write(JSON.stringify({ type: "response", success: false, error: "unknown command" }) + "\\n"));
process.stdin.on("end", () => process.exit(0));`);
  const result = spawnSync(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "run-rpc", "plan-only"],
    { encoding: "utf8", timeout: 30_000, env });
  assert.match(result.stdout, /^REASON harness error: unknown command$/m, result.stdout + result.stderr);
  assert.match(result.stdout, /^STATUS infra$/m);
  const dir = result.stdout.match(/^Run directory: (.+)$/m)[1];
  assert.ok(dir.startsWith(root));
  assert.equal(JSON.parse(readFileSync(join(dir, "grade.json"), "utf8")).status, "infra");
});

test("an interrupted run-rpc saves an incomplete grade before exiting", async (t) => {
  const { env } = fakePi(t, "setInterval(() => {}, 1000);");
  const child = spawn(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "run-rpc", "plan-only"], { env });
  let stdout = "";
  child.stdout.on("data", (data) => {
    stdout += data;
    if (/^Grade: /m.test(stdout) && !child.killed) setTimeout(() => child.kill("SIGINT"), 200);
  });
  const code = await new Promise((resolve) => child.once("close", resolve));
  assert.notEqual(code, 0);
  const dir = stdout.match(/^Run directory: (.+)$/m)[1];
  const grade = JSON.parse(readFileSync(join(dir, "grade.json"), "utf8"));
  assert.equal(grade.status, "incomplete");
  assert.match(grade.reason, /interrupted by SIGINT/);
  const left = spawnSync("pgrep", ["-f", join(dir, "parent.jsonl")], { encoding: "utf8" });
  assert.equal(left.stdout.trim(), "", "pi must not outlive an interrupted harness");
});

test("a run whose notified child left no trace is incomplete, with a note", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "parent.jsonl"), [
    { type: "session", id: "s" },
    { type: "message", id: "u", parentId: "s", message: { role: "user", content: "plan it" } },
    { type: "custom", id: "n", parentId: "u", customType: "subagent-notify", details: { runs: [{ agent: "explorer", runId: "gone-1", status: "completed" }] } },
  ].map((line) => JSON.stringify(line)).join("\n"));
  const grade = gradeRun(dir);
  assert.equal(grade.status, "incomplete");
  assert.match(grade.reason, /child trace missing for gone-1/);
  assert.ok(grade.notes.includes("child gone-1 trace missing or unreadable"));
});

test("the summary prices each group per run and per passing run", () => {
  const setup = { pi: "1.6.1", config: { commit: "abcdef1234567", dirty: false } };
  const run = (dir, ok) => ({ name: "bug", caseVersion: "c0ffee000000", setup, dir, status: ok ? "pass" : "fail", notes: [],
    checks: [{ name: "c", ok }], usage: { big: { calls: 1, input: 1000, cacheRead: 0, output: 0 }, free: { calls: 1, input: 5, cacheRead: 0, output: 0 } } });
  const prices = { big: { input: 0.001, cacheRead: 0, output: 0 } };
  const lines = formatSummary([run("/runs/a", true), run("/runs/b", false)], prices).join("\n");
  assert.match(lines, /^ {2}est partial total \$1\.0 per run, \$2\.0 per passing run \(paid \$1\.0, flat-rate API-equivalent \$0\.0; unpriced: free\)$/m);
  // A flat-rate subscription model is priced for comparison only, and the summary says so.
  const flat = formatSummary([run("/runs/a", true)], { big: { ...prices.big, flatRate: true } }).join("\n");
  assert.match(flat, /^ {2}mean big: .*est \$1\.0 per run \(flat-rate, API-equivalent\)$/m);
  assert.match(flat, /\(paid \$0\.0, flat-rate API-equivalent \$1\.0; unpriced: free\)$/m);
});

test("the tracked price file covers every configured model and the judge", () => {
  const prices = JSON.parse(readFileSync(new URL("./autopilot-prices.json", import.meta.url), "utf8"));
  const models = JSON.parse(readFileSync(new URL("../.pi/agent/models.json", import.meta.url), "utf8")).providers.litellm.models;
  for (const { id } of models) assert.ok(prices[id], `${id} needs a price`);
  assert.ok(Object.keys(prices).some((key) => key.startsWith("system-one/")), "the judge needs a price");
  for (const [key, price] of Object.entries(prices)) {
    if (key.startsWith("_")) continue;
    for (const field of ["input", "cacheRead", "output"]) assert.equal(typeof price[field], "number", `${key}.${field}`);
    // ChatGPT models are billed by subscription, so their list prices must be marked as comparison-only.
    assert.equal(price.flatRate === true, key.startsWith("chatgpt/"), `${key}.flatRate`);
  }
});

test("the grader's rerun rejects a committed test file that skips or runs no tests", (t) => {
  const solved = (testFile) => {
    const dir = prepare("bug");
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const { baseline } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
    writeFileSync(join(dir, "repo", "clamp.mjs"), solutions.bug["clamp.mjs"]);
    writeFileSync(join(dir, "repo", "clamp.test.mjs"), testFile);
    commitAll(join(dir, "repo"), "solution");
    return failed(gradeRepo(dir, cases.bug, baseline));
  };
  const rerun = "Committed fixture test file passed when rerun by the grader";
  assert.ok(!solved(solutions.bug["clamp.test.mjs"]).includes(rerun));
  assert.ok(solved(solutions.bug["clamp.test.mjs"].replaceAll("test(", "test.skip(")).includes(rerun));
  assert.ok(solved(solutions.bug["clamp.test.mjs"].replace("test(", "test.todo(")).includes(rerun));
  assert.ok(solved("import {test} from 'node:test';\n").includes(rerun));
});

test("a passing run whose notified child left no trace is incomplete, and the summary shows why", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const lines = [{ type: "session", id: "s" }, { type: "message", id: "u", parentId: "s", message: { role: "user", content: prompt } }];
  const add = (entry) => lines.push({ ...entry, id: `e${lines.length}`, parentId: lines.at(-1).id });
  for (const skill of ["autopilot", "stage-plan"]) {
    const id = `read-${skill}`;
    add({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: "read", arguments: { path: `/skills/${skill}/SKILL.md` } }] } });
    add({ type: "message", message: { role: "toolResult", toolCallId: id, isError: false, content: "skill" } });
  }
  writeFileSync(join(dir, "parent.jsonl"), lines.map((line) => JSON.stringify(line)).join("\n"));
  assert.equal(gradeRun(dir).status, "pass");
  add({ type: "custom", customType: "subagent-notify", details: { runs: [{ agent: "explorer", runId: "gone-2", status: "completed" }] } });
  writeFileSync(join(dir, "parent.jsonl"), lines.map((line) => JSON.stringify(line)).join("\n"));
  const grade = gradeRun(dir);
  assert.equal(grade.status, "incomplete");
  const summary = formatSummary([{ ...grade, dir }]).join("\n");
  assert.match(summary, /incomplete .*: child trace missing for gone-2/);
  assert.match(summary, /^ {4}note: child gone-2 trace missing or unreadable$/m);
});

test("the summary shows the pass rate with excluded runs counted as not passing, and flags small groups", () => {
  const setup = { pi: "1.6.1", config: { commit: "abcdef1234567", dirty: false } };
  const base = { name: "bug", caseVersion: "c0ffee000000", setup, notes: [], usage: {} };
  const lines = formatSummary([
    { ...base, dir: "/runs/a", status: "pass", checks: [{ name: "c", ok: true }] },
    { ...base, dir: "/runs/b", status: "infra", checks: [] },
    { ...base, dir: "/runs/c", status: "unverifiable", checks: [] },
  ]).join("\n");
  assert.match(lines, /^ {2}counting the 2 excluded runs as not passing: 1\/3 \(95% CI [^)]*\)$/m);
  assert.match(lines, /^ {2}too few to compare: 1 graded run; use at least 5 per setup$/m);
  const five = Array.from({ length: 5 }, (_, i) => ({ ...base, dir: `/runs/${i}`, status: "pass", checks: [{ name: "c", ok: true }] }));
  const enough = formatSummary(five).join("\n");
  assert.doesNotMatch(enough, /too few to compare|counting the/);
});

test("cache writes count as new input", () => {
  const usage = summarizeUsage([[{ type: "message", message: { role: "assistant", model: "m", usage: { input: 10, cacheRead: 5, cacheWrite: 7, output: 1 } } }]]);
  assert.deepEqual(usage, { m: { calls: 1, input: 17, cacheRead: 5, output: 1 } });
});

test("an incomplete run keeps the spend of child traces that were still running", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const assistant = (model, input) => ({ type: "message", id: `${model}-a`, parentId: "s", message: { role: "assistant", model, usage: { input, cacheRead: 0, output: 1 }, content: [] } });
  writeFileSync(join(dir, "parent.jsonl"), [{ type: "session", id: "s" }, assistant("astra", 100)].map((line) => JSON.stringify(line)).join("\n"));
  mkdirSync(join(dir, "parent", "child-1", "run-0"), { recursive: true });
  writeFileSync(join(dir, "parent", "child-1", "run-0", "session.jsonl"),
    [{ type: "session", id: "c" }, assistant("luna", 40)].map((line) => JSON.stringify(line)).join("\n") + '\n{"type":"mess');
  const grade = harness.saveIncomplete(dir, "interrupted by SIGINT");
  assert.deepEqual(grade.usage, { astra: { calls: 1, input: 100, cacheRead: 0, output: 1 }, luna: { calls: 1, input: 40, cacheRead: 0, output: 1 } });
  assert.ok(grade.notes.includes("parent/child-1/run-0/session.jsonl ended mid-line; its last entry was dropped"), JSON.stringify(grade.notes));
});

test("a graded run notes a trace that ended mid-line", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  writeFileSync(join(dir, "parent.jsonl"), [{ type: "session", id: "s" }, { type: "message", id: "u", parentId: "s", message: { role: "user", content: prompt } }]
    .map((line) => JSON.stringify(line)).join("\n") + '\n{"type":"message","id":"x');
  assert.ok(gradeRun(dir).notes.includes("parent.jsonl ended mid-line; its last entry was dropped"));
});

test("run-rpc with no pi to start saves the run as infra with a harness reason", (t) => {
  const { root, env } = fakePi(t, "");
  // A PATH with git, which preparing the fixture needs, but no pi.
  const bin = join(root, "git-only");
  mkdirSync(bin);
  symlinkSync(spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim(), join(bin, "git"));
  const result = spawnSync(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "run-rpc", "plan-only"],
    { encoding: "utf8", timeout: 30_000, env: { ...env, PATH: bin } });
  assert.match(result.stdout, /^STATUS infra$/m, result.stdout + result.stderr);
  assert.match(result.stdout, /^REASON harness error: spawn pi ENOENT$/m);
});

test("a run-rpc timeout saves the run as incomplete with the reason", (t) => {
  const { env } = fakePi(t, "setInterval(() => {}, 1000);");
  const result = spawnSync(process.execPath, [new URL("./autopilot-harness.mjs", import.meta.url).pathname, "run-rpc", "plan-only"],
    { encoding: "utf8", timeout: 30_000, env: { ...env, PI_AUTOPILOT_TIMEOUT_MS: "1500" } });
  assert.match(result.stdout, /^STATUS incomplete$/m, result.stdout + result.stderr);
  assert.match(result.stdout, /^REASON timed out after 1500ms$/m);
});

test("a bare verdict on the line under Outcome counts, but not a verdict word that starts a sentence", () => {
  const fixture = implementationTrace();
  fixture.evaluator.entries.at(-1).message.content[0].text = "### Outcome\nsuccess";
  assert.ok(!failed(fixture.grade()).includes("Evaluator explicitly approved the integrated change"));
  fixture.evaluator.entries.at(-1).message.content[0].text = "### Outcome\nsuccess criteria not met";
  assert.ok(failed(fixture.grade()).includes("Evaluator explicitly approved the integrated change"));
});

test("excluded runs' spend counts in the cost per run and per passing run", () => {
  const setup = { pi: "1.6.1", config: { commit: "abcdef1234567", dirty: false } };
  const usage = { big: { calls: 1, input: 1000, cacheRead: 0, output: 0 } };
  const base = { name: "bug", caseVersion: "c0ffee000000", setup, notes: [], usage };
  const lines = formatSummary([
    { ...base, dir: "/runs/a", status: "pass", checks: [{ name: "c", ok: true }] },
    { ...base, dir: "/runs/b", status: "unverifiable", checks: [{ name: "c", ok: false }] },
  ], { big: { input: 0.001, cacheRead: 0, output: 0 } }).join("\n");
  assert.match(lines, /^ {2}est total \$1\.0 per run, \$2\.0 per passing run, counting 1 excluded run \(paid \$1\.0, flat-rate API-equivalent \$0\.0\)$/m);
});

test("a graded run counts every child trace in its folder once and records each role's model", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const parent = trace();
  parent.message({ role: "user", content: prompt });
  parent.tool("subagent", { agent: "worker" }, { runId: "w1" });
  const session = (id, model, input) => [{ type: "session", id },
    { type: "message", message: { role: "assistant", model, usage: { input, cacheRead: 0, output: 1 }, content: [] } }];
  for (const [runId, lines] of [["w1", session("worker-session", "luna", 7)], ["stray", session("stray-session", "astra", 9)]]) {
    mkdirSync(join(dir, "parent", runId, "run-0"), { recursive: true });
    writeFileSync(join(dir, "parent", runId, "run-0", "session.jsonl"), chain(lines));
  }
  writeFileSync(join(dir, "parent.jsonl"), chain(parent.entries));
  const grade = gradeRun(dir);
  assert.deepEqual(grade.usage, {
    luna: { calls: 1, input: 7, cacheRead: 0, output: 1 },
    astra: { calls: 1, input: 9, cacheRead: 0, output: 1 },
  });
  assert.deepEqual(grade.roles, { worker: ["luna"] });
  const line = formatSummary([{ ...grade, dir }]).join("\n");
  assert.match(line, /^ {4}models: worker luna$/m);
});

test("a child named by a launch and found again in its folder is counted once, with pi's real session header", (t) => {
  const dir = prepare("plan-only");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const parent = trace();
  parent.message({ role: "user", content: prompt });
  parent.tool("subagent", { agent: "worker" }, { runId: "w1" });
  writeFileSync(join(dir, "parent.jsonl"), chain(parent.entries));
  // pi writes the header unlinked, then a chain whose root has parentId null.
  const assistant = (id, parentId) => JSON.stringify({ type: "message", id, parentId,
    message: { role: "assistant", model: "luna", usage: { input: 7, cacheRead: 0, output: 1 }, content: [] } });
  mkdirSync(join(dir, "parent", "w1", "run-0"), { recursive: true });
  writeFileSync(join(dir, "parent", "w1", "run-0", "session.jsonl"), [
    JSON.stringify({ type: "session", version: 3, id: "worker-session", cwd: dir }),
    JSON.stringify({ type: "model_change", id: "m0", parentId: null, modelId: "luna" }),
    assistant("a1", "m0"), assistant("a2", "a1"),
  ].join("\n"));
  assert.deepEqual(gradeRun(dir).usage, { luna: { calls: 2, input: 14, cacheRead: 0, output: 2 } });
});

test("runs from the same agent config group together across unrelated commits", () => {
  const setup = (commit) => ({ pi: "1.6.1", config: { commit, tree: "feedface1234", dirty: false } });
  const run = (dir, commit) => ({ name: "bug", caseVersion: "c0ffee000000", setup: setup(commit), dir, status: "pass",
    notes: [], usage: {}, checks: [{ name: "c", ok: true }] });
  const lines = formatSummary([run("/runs/a", "aaaaaaa1111"), run("/runs/b", "bbbbbbb2222")]);
  assert.equal(lines.filter((line) => /^bug /.test(line)).length, 1, lines.join("\n"));
  assert.match(lines[0], /config tree feedfac/);
});
