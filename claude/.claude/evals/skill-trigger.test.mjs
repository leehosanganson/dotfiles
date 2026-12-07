import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { command, grade, invokedSkills, parseArgs, trialOutcome } from "./skill-trigger.mjs";

const script = fileURLToPath(new URL("./skill-trigger.mjs", import.meta.url));
const casesPath = fileURLToPath(new URL("./cases.json", import.meta.url));

const stream = [
  JSON.stringify({ type: "system", subtype: "init", tools: ["Skill"] }),
  JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Routing." },
    { type: "tool_use", name: "Skill", input: { skill: "autopilot" } }] } }),
  "not json at all",
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: "loaded" }] } }),
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "x" } },
    { type: "tool_use", name: "Skill", input: { skill: "plan", args: "a" } }] } }),
  JSON.stringify({ type: "result", subtype: "success" }),
].join("\n");

test("invoked skills come from assistant Skill tool calls in order, ignoring other events", () => {
  assert.deepEqual(invokedSkills(stream), ["autopilot", "plan"]);
  assert.deepEqual(invokedSkills(""), []);
});

test("grading enforces expected, any-of, and forbidden skills", () => {
  assert.equal(grade({ expect: ["plan"] }, ["autopilot", "plan"]).pass, true);
  assert.deepEqual(grade({ expect: ["tdd"] }, ["plan"]).missing, ["tdd"]);
  assert.equal(grade({ expectAny: ["plan", "autopilot"] }, ["autopilot"]).pass, true);
  assert.deepEqual(grade({ expectAny: ["plan", "tdd"] }, ["autopilot"]).missing, ["one of plan|tdd"]);
  assert.deepEqual(grade({ forbid: ["autopilot"] }, ["autopilot"]).forbidden, ["autopilot"]);
  assert.equal(grade({ forbid: ["autopilot"] }, []).pass, true);
});

test("arguments default to two trials and a spending cap, and reject bad trial counts", () => {
  assert.deepEqual(parseArgs(["c.json"]), { trials: 2, budget: "0.50", dryRun: false, model: undefined, cases: "c.json", only: undefined, label: "run" });
  assert.throws(() => parseArgs(["c.json", "--trails", "3"]), /unknown option/);
  assert.throws(() => parseArgs(["c.json", "--budget-usd", "free"]), /positive number/);
  assert.equal(parseArgs(["c.json", "--trials", "3", "--model", "m"]).model, "m");
  assert.throws(() => parseArgs([]), /usage/);
  assert.throws(() => parseArgs(["c.json", "--trials", "0"]), /positive integer/);
});

test("each run is headless, read-only, unpersisted, and budget-capped", () => {
  const args = command({ prompt: "hi" }, { budget: "0.25", model: "m" });
  for (const flag of ["-p", "--no-session-persistence", "--max-budget-usd", "--output-format"]) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf("--permission-mode") + 1], "plan");
  assert.equal(args[args.indexOf("--max-budget-usd") + 1], "0.25");
  assert.equal(args[args.indexOf("--model") + 1], "m");
});

test("seed cases are well formed and their prompts do not reveal the experiment", () => {
  const cases = JSON.parse(readFileSync(casesPath, "utf8"));
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  for (const c of cases) {
    assert.ok(c.prompt && (c.expect || c.expectAny || c.forbid), c.id);
    assert.doesNotMatch(c.prompt, /\b(eval|test case|judge|experiment|rubric|score|compare|benchmark|candidate|arena|skill)\b/i, c.id);
  }
});

test("dry run prints one command per trial without calling the model", () => {
  const out = spawnSync(process.execPath, [script, casesPath, "--only", "bug-fix", "--trials", "2", "--dry-run"], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim().split("\n").length, 2);
  assert.match(out.stdout, /^claude "-p" "Saving a note/m);
});

test("a crashed, failed, or unfinished run is invalid rather than a pass", () => {
  const negative = { forbid: ["autopilot"] };
  assert.equal(trialOutcome(negative, { error: Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" }), status: null }).valid, false);
  assert.equal(trialOutcome(negative, { status: 1, stdout: "" }).reason, "exit 1");
  assert.equal(trialOutcome(negative, { status: 0, stdout: "" }).reason, "no success result");
  const ok = trialOutcome(negative, { status: 0, stdout: `${stream}\n` });
  assert.equal(ok.valid, true);
  assert.equal(ok.pass, false);
});

function fakeClaude(body) {
  const bin = mkdtempSync(join(tmpdir(), "bin-"));
  writeFileSync(join(bin, "claude"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, "claude"), 0o755);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}` };
}

test("end to end, a failing runtime marks the negative control invalid and exits 3", () => {
  const out = spawnSync(process.execPath, [script, casesPath, "--only", "simple-question", "--trials", "2"],
    { encoding: "utf8", env: fakeClaude("echo boom >&2; exit 1") });
  assert.equal(out.status, 3, out.stderr);
  assert.match(out.stdout, /simple-question: 0\/2 passed, 2 invalid/);
});

test("end to end, a completed run is graded from its transcript and planted files exist", () => {
  const events = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "autopilot" } }] } }),
    JSON.stringify({ type: "result", subtype: "success" }),
  ].join("\n");
  const out = spawnSync(process.execPath, [script, casesPath, "--only", "resume", "--trials", "1"],
    { encoding: "utf8", env: fakeClaude(`test -f docs/plans/sqlite-migration.md || exit 9\ncat <<'JSON'\n${events}\nJSON`) });
  assert.equal(out.status, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /resume: 1\/1 passed, 0 invalid/);
});
