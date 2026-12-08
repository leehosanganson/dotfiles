import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  childEnv,
  command,
  shouldStop,
  grade,
  invokedSkills,
  invokedTools,
  parseArgs,
  prepareWorkspace,
  trialOutcome,
} from "./skill-trigger.mjs";

const script = fileURLToPath(new URL("./skill-trigger.mjs", import.meta.url));
const casesPath = fileURLToPath(new URL("./cases.json", import.meta.url));

const stream = [
  JSON.stringify({ type: "system", subtype: "init", tools: ["Skill"] }),
  JSON.stringify({
    type: "assistant",
    message: {
      content: [
        { type: "text", text: "Routing." },
        { type: "tool_use", name: "Skill", input: { skill: "autopilot" } },
      ],
    },
  }),
  "not json at all",
  JSON.stringify({
    type: "user",
    message: { content: [{ type: "tool_result", content: "loaded" }] },
  }),
  JSON.stringify({
    type: "assistant",
    message: {
      content: [
        { type: "tool_use", name: "Read", input: { file_path: "x" } },
        {
          type: "tool_use",
          name: "Skill",
          input: { skill: "plan", args: "a" },
        },
      ],
    },
  }),
  JSON.stringify({ type: "result", subtype: "success" }),
].join("\n");

test("invoked skills come from assistant Skill tool calls in order, ignoring other events", () => {
  assert.deepEqual(invokedSkills(stream), ["autopilot", "plan"]);
  assert.deepEqual(invokedTools(stream).filter((n) => n === "Skill").length, 2);
  assert.deepEqual(invokedSkills(""), []);
});

test("grading enforces expected, any-of, and forbidden skills", () => {
  assert.equal(grade({ expect: ["plan"] }, ["autopilot", "plan"]).pass, true);
  assert.deepEqual(grade({ expect: ["tdd"] }, ["plan"]).missing, ["tdd"]);
  assert.equal(
    grade({ expectAny: ["plan", "autopilot"] }, ["autopilot"]).pass,
    true,
  );
  assert.deepEqual(
    grade({ expectAny: ["plan", "tdd"] }, ["autopilot"]).missing,
    ["one of plan|tdd"],
  );
  assert.deepEqual(grade({ forbid: ["autopilot"] }, ["autopilot"]).forbidden, [
    "autopilot",
  ]);
  assert.equal(grade({ forbid: ["autopilot"] }, []).pass, true);
});

test("arguments default to two trials and a spending cap, and reject bad trial counts", () => {
  const defaults = parseArgs(["c.json"]);
  assert.equal(defaults.trials, 2);
  assert.equal(defaults.budget, "0.50");
  assert.equal(defaults.maxActions, 3);
  assert.equal(defaults.stack, undefined);
  assert.deepEqual(parseArgs(["c.json", "--only", "a,b"]).only, ["a", "b"]);
  assert.throws(
    () => parseArgs(["c.json", "--stack", "/nonexistent-stack"]),
    /no skills directory/,
  );
  assert.throws(() => parseArgs(["c.json", "--model"]), /missing value/);
  assert.throws(() => parseArgs(["c.json", "--trails", "3"]), /unknown option/);
  assert.throws(
    () => parseArgs(["c.json", "--budget-usd", "free"]),
    /positive number/,
  );
  assert.equal(
    parseArgs(["c.json", "--trials", "3", "--model", "m"]).model,
    "m",
  );
  assert.throws(() => parseArgs([]), /usage/);
  assert.throws(
    () => parseArgs(["c.json", "--trials", "0"]),
    /positive integer/,
  );
});

test("each run is headless, read-only, unpersisted, and budget-capped", () => {
  const args = command({ prompt: "hi" }, { budget: "0.25", model: "m" });
  for (const flag of [
    "-p",
    "--no-session-persistence",
    "--max-budget-usd",
    "--output-format",
  ])
    assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf("--permission-mode") + 1], "default");
  assert.equal(
    args[args.indexOf("--disallowedTools") + 1],
    "Edit,Write,NotebookEdit",
  );
  assert.equal(args[args.indexOf("--max-budget-usd") + 1], "0.25");
  assert.equal(args[args.indexOf("--model") + 1], "m");
  assert.ok(!args.includes("--setting-sources"));
  const isolated = command({ prompt: "hi" }, { budget: "0.25", stack: "/s" });
  assert.equal(isolated[isolated.indexOf("--setting-sources") + 1], "project");
});

test("child sessions drop coordinator session variables but keep the subagent model", () => {
  const env = childEnv({
    PATH: "/bin",
    CLAUDE_CODE_SESSION_ID: "x",
    CLAUDE_CODE_MESSAGING_TOKEN: "t",
    CLAUDE_PID: "1",
    CLAUDE_EFFORT: "medium",
    CLAUDE_CODE_SUBAGENT_MODEL: "haiku",
    CLAUDE_CODE_OAUTH_TOKEN: "o",
    CLAUDE_CODE_USE_BEDROCK: "1",
    ANTHROPIC_BASE_URL: "u",
  });
  assert.deepEqual(env, {
    PATH: "/bin",
    CLAUDE_CODE_SUBAGENT_MODEL: "haiku",
    CLAUDE_CODE_OAUTH_TOKEN: "o",
    CLAUDE_CODE_USE_BEDROCK: "1",
    ANTHROPIC_BASE_URL: "u",
  });
});

test("runs stop at the first non-router skill or the action limit, and never when the limit is 0", () => {
  const skill = (name) => ({
    type: "tool_use",
    name: "Skill",
    input: { skill: name },
  });
  const read = { type: "tool_use", name: "Read", input: {} };
  const opts = { maxActions: 3, routers: ["autopilot"] };
  const state = { actions: 0 };
  assert.equal(shouldStop([skill("autopilot")], state, opts), false);
  assert.equal(shouldStop([skill("teach")], state, opts), true);
  const counted = { actions: 0 };
  assert.equal(shouldStop([read, read], counted, opts), false);
  assert.equal(shouldStop([read], counted, opts), true);
  assert.equal(
    shouldStop(
      [skill("teach"), read, read, read],
      { actions: 0 },
      { maxActions: 0, routers: [] },
    ),
    false,
  );
});

test("an isolated workspace links only the given stack and plants a git branch with changes", () => {
  const stack = mkdtempSync(join(tmpdir(), "stack-"));
  mkdirSync(join(stack, "skills", "teach"), { recursive: true });
  writeFileSync(
    join(stack, "skills", "teach", "SKILL.md"),
    "---\nname: teach\n---\n",
  );
  mkdirSync(join(stack, "skills", "stray"), { recursive: true });
  mkdirSync(join(stack, "agents"));
  const memory = join(stack, "memory.md");
  writeFileSync(memory, "Use autopilot.\n");
  const dir = mkdtempSync(join(tmpdir(), "ws-"));
  prepareWorkspace(
    dir,
    {
      files: { "a.js": "1\n" },
      git: { branch: "topic" },
      changes: { "a.js": "2\n" },
    },
    { stack, instructions: memory },
  );
  assert.equal(
    readlinkSync(join(dir, ".claude", "skills", "teach")),
    join(stack, "skills", "teach"),
  );
  assert.ok(!existsSync(join(dir, ".claude", "skills", "stray")));
  assert.equal(
    readFileSync(join(dir, "CLAUDE.md"), "utf8"),
    "Use autopilot.\n",
  );
  const linkDir = mkdtempSync(join(tmpdir(), "inst-"));
  writeFileSync(join(linkDir, "AGENTS.md"), "Shared.\n");
  mkdirSync(join(linkDir, "rt"));
  symlinkSync("../AGENTS.md", join(linkDir, "rt", "CLAUDE.md"));
  const linked = mkdtempSync(join(tmpdir(), "ws-"));
  prepareWorkspace(
    linked,
    {},
    { instructions: join(linkDir, "rt", "CLAUDE.md") },
  );
  assert.equal(readFileSync(join(linked, "CLAUDE.md"), "utf8"), "Shared.\n");
  const git = (...a) =>
    spawnSync("git", a, { cwd: dir, encoding: "utf8" }).stdout.trim();
  assert.equal(git("branch", "--show-current"), "topic");
  assert.match(git("diff", "--stat"), /a\.js/);
  const committed = mkdtempSync(join(tmpdir(), "ws-"));
  prepareWorkspace(
    committed,
    {
      files: { "a.js": "1\n" },
      git: { commitChanges: true, message: "wip" },
      changes: { "a.js": "2\n" },
    },
    {},
  );
  const gitC = (...a) =>
    spawnSync("git", a, { cwd: committed, encoding: "utf8" }).stdout.trim();
  assert.equal(gitC("status", "--porcelain"), "");
  assert.match(gitC("diff", "--stat", "main...HEAD"), /a\.js/);
});

test("seed cases are well formed and their prompts do not reveal the experiment", () => {
  const cases = JSON.parse(readFileSync(casesPath, "utf8"));
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  for (const c of cases) {
    assert.ok(c.prompt && (c.expect || c.expectAny || c.forbid), c.id);
    assert.doesNotMatch(
      c.prompt,
      /\b(eval|test case|judge|experiment|rubric|score|compare|benchmark|candidate|arena|skill)\b/i,
      c.id,
    );
  }
});

test("dry run prints one command per trial without calling the model", () => {
  const out = spawnSync(
    process.execPath,
    [script, casesPath, "--only", "bug-fix", "--trials", "2", "--dry-run"],
    { encoding: "utf8" },
  );
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim().split("\n").length, 2);
  assert.match(out.stdout, /^claude "-p" "Saving a note/m);
});

test("a crashed, failed, or unfinished run is invalid rather than a pass", () => {
  const negative = { forbid: ["autopilot"] };
  assert.equal(
    trialOutcome(negative, {
      error: Object.assign(new Error("spawn claude ENOENT"), {
        code: "ENOENT",
      }),
      status: null,
    }).valid,
    false,
  );
  assert.equal(
    trialOutcome(negative, { status: 1, stdout: "" }).reason,
    "exit 1",
  );
  assert.equal(
    trialOutcome(negative, { status: 0, stdout: "" }).reason,
    "no success result",
  );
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
  const out = spawnSync(
    process.execPath,
    [script, casesPath, "--only", "simple-question", "--trials", "2"],
    { encoding: "utf8", env: fakeClaude("echo boom >&2; exit 1") },
  );
  assert.equal(out.status, 3, out.stderr);
  assert.match(out.stdout, /simple-question: 0\/2 passed, 2 invalid/);
});

test("end to end, a completed run is graded from its transcript and planted files exist", () => {
  const events = [
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", name: "Skill", input: { skill: "autopilot" } },
        ],
      },
    }),
    JSON.stringify({ type: "result", subtype: "success" }),
  ].join("\n");
  const out = spawnSync(
    process.execPath,
    [script, casesPath, "--only", "resume", "--trials", "1"],
    {
      encoding: "utf8",
      env: fakeClaude(
        `test -f docs/plans/sqlite-migration.md || exit 9\ncat <<'JSON'\n${events}\nJSON`,
      ),
    },
  );
  assert.equal(out.status, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /resume: 1\/1 passed, 0 invalid/);
});

test("end to end, a run is stopped once it routes to a skill and still counts as valid", () => {
  const skill = JSON.stringify({
    type: "assistant",
    message: {
      content: [{ type: "tool_use", name: "Skill", input: { skill: "teach" } }],
    },
  });
  const started = Date.now();
  const out = spawnSync(
    process.execPath,
    [script, casesPath, "--only", "walkthrough", "--trials", "1"],
    { encoding: "utf8", env: fakeClaude(`echo '${skill}'\nexec sleep 30`) },
  );
  assert.equal(out.status, 0, out.stderr + out.stdout);
  assert.match(out.stdout, /walkthrough: 1\/1 passed, 0 invalid/);
  assert.ok(Date.now() - started < 20000, "run was not stopped early");
});
