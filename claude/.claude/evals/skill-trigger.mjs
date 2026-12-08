#!/usr/bin/env node
// Claude Code adapter for Playbook: eval. Runs organic prompts headless and
// grades which skills the session invoked, from the stream-json transcript.
// With --stack, each run sees only that stack's skills and agents (project
// setting source), so a control stack and a variant stack can be compared
// side by side. Without --stack it measures the user's installed config.
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

const toolUses = (event) =>
  event?.type === "assistant"
    ? (event.message?.content ?? []).filter((part) => part.type === "tool_use")
    : [];

export function invokedSkills(streamJson) {
  return streamJson
    .split("\n")
    .flatMap((line) => toolUses(parse(line)))
    .filter(
      (part) => part.name === "Skill" && typeof part.input?.skill === "string",
    )
    .map((part) => part.input.skill);
}

export function invokedTools(streamJson) {
  return streamJson
    .split("\n")
    .flatMap((line) => toolUses(parse(line)))
    .map((part) => part.name);
}

export function completed(streamJson) {
  return streamJson.split("\n").some((line) => {
    const event = parse(line);
    return event?.type === "result" && event.subtype === "success";
  });
}

// A run that crashed, timed out, hit its budget, or never finished proves nothing about triggering.
// A run stopped on purpose after its action window is valid: routing is graded within that window.
export function trialOutcome(testCase, out) {
  const stdout = out.stdout ?? "";
  const skills = invokedSkills(stdout);
  if (
    out.error ||
    (!out.stoppedEarly && (out.status !== 0 || !completed(stdout)))
  ) {
    const reason =
      out.error?.code ??
      out.error?.message ??
      (out.status !== 0 ? `exit ${out.status}` : "no success result");
    return { valid: false, reason, skills };
  }
  return {
    valid: true,
    skills,
    tools: invokedTools(stdout),
    ...grade(testCase, skills),
  };
}

export function grade(testCase, skills) {
  const missing = (testCase.expect ?? []).filter(
    (name) => !skills.includes(name),
  );
  const forbidden = (testCase.forbid ?? []).filter((name) =>
    skills.includes(name),
  );
  const anyOf = testCase.expectAny ?? [];
  if (anyOf.length && !anyOf.some((name) => skills.includes(name)))
    missing.push(`one of ${anyOf.join("|")}`);
  return {
    pass: missing.length === 0 && forbidden.length === 0,
    missing,
    forbidden,
  };
}

export function parseArgs(argv) {
  const options = {
    trials: 2,
    budget: "0.50",
    dryRun: false,
    model: undefined,
    cases: undefined,
    only: undefined,
    label: "run",
    stack: undefined,
    instructions: undefined,
    maxActions: 3,
    routers: ["autopilot"],
  };
  const value = (i) => {
    if (i >= argv.length) throw new Error(`missing value for ${argv[i - 1]}`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--trials") options.trials = Number(value(++i));
    else if (arg === "--budget-usd") options.budget = value(++i);
    else if (arg === "--model") options.model = value(++i);
    else if (arg === "--only") options.only = value(++i).split(",");
    else if (arg === "--label") options.label = value(++i);
    else if (arg === "--stack") options.stack = resolve(value(++i));
    else if (arg === "--instructions")
      options.instructions = resolve(value(++i));
    else if (arg === "--max-actions") options.maxActions = Number(value(++i));
    else if (arg === "--routers")
      options.routers = value(++i).split(",").filter(Boolean);
    else if (arg.startsWith("--")) throw new Error(`unknown option: ${arg}`);
    else if (!options.cases) options.cases = arg;
    else throw new Error(`unexpected argument: ${arg}`);
  }
  if (!options.cases) {
    throw new Error(
      "usage: skill-trigger.mjs <cases.json> [--stack dir] [--instructions file] [--trials N] [--model M] [--budget-usd X] [--max-actions N] [--routers a,b] [--only a,b] [--label name] [--dry-run]",
    );
  }
  if (!Number.isInteger(options.trials) || options.trials < 1)
    throw new Error("--trials must be a positive integer");
  if (!(Number(options.budget) > 0))
    throw new Error("--budget-usd must be a positive number");
  if (!Number.isInteger(options.maxActions) || options.maxActions < 0)
    throw new Error("--max-actions must be a non-negative integer");
  if (options.stack && !existsSync(join(options.stack, "skills")))
    throw new Error(`--stack has no skills directory: ${options.stack}`);
  return options;
}

export function command(testCase, options) {
  const args = [
    "-p",
    testCase.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--permission-mode",
    "default",
    "--disallowedTools",
    "Edit,Write,NotebookEdit",
    "--max-budget-usd",
    options.budget,
  ];
  if (options.model) args.push("--model", options.model);
  if (options.stack) args.push("--setting-sources", "project");
  return args;
}

// Child sessions must not attach to the coordinating session. Auth and provider variables pass through.
const SESSION_VARS = new Set([
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_BRIDGE_SESSION_ID",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
  "CLAUDECODE",
]);
export function childEnv(env = process.env) {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !SESSION_VARS.has(key)),
  );
}

// Stop once routing is decided: the first skill that is not a router, or the action limit. 0 disables stopping.
export function shouldStop(uses, state, options) {
  state.actions += uses.length;
  const routed = uses.some(
    (part) =>
      part.name === "Skill" && !options.routers.includes(part.input?.skill),
  );
  return (
    options.maxActions > 0 && (routed || state.actions >= options.maxActions)
  );
}

export function prepareWorkspace(dir, testCase, options) {
  const write = (files) => {
    for (const [path, text] of Object.entries(files ?? {})) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
  };
  write(testCase.files);
  if (testCase.git) {
    const git = (...args) => {
      const out = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      if (out.status !== 0)
        throw new Error(`git ${args.join(" ")}: ${out.stderr}`);
    };
    const who = [
      "-c",
      "user.name=dev",
      "-c",
      "user.email=dev@example.invalid",
      "-c",
      "commit.gpgsign=false",
    ];
    git("init", "-q");
    git("checkout", "-qb", "main");
    git("add", "-A");
    git(...who, "commit", "-qm", "initial");
    git("checkout", "-qb", testCase.git.branch ?? "feature");
    write(testCase.changes);
    if (testCase.git.commitChanges) {
      git("add", "-A");
      git(...who, "commit", "-qm", testCase.git.message ?? "work in progress");
    }
  } else {
    write(testCase.changes);
  }
  if (options.stack) {
    const skillsDir = join(dir, ".claude", "skills");
    mkdirSync(skillsDir, { recursive: true });
    for (const name of readdirSync(join(options.stack, "skills"))) {
      if (existsSync(join(options.stack, "skills", name, "SKILL.md")))
        symlinkSync(join(options.stack, "skills", name), join(skillsDir, name));
    }
    if (existsSync(join(options.stack, "agents")))
      symlinkSync(
        join(options.stack, "agents"),
        join(dir, ".claude", "agents"),
      );
  }
  if (options.instructions)
    writeFileSync(join(dir, "CLAUDE.md"), readFileSync(options.instructions));
}

function runOnce(args, cwd, options) {
  return new Promise((done) => {
    const child = spawn("claude", args, {
      cwd,
      env: childEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    const state = { actions: 0 };
    let stoppedEarly = false;
    const timer = setTimeout(() => child.kill("SIGKILL"), 10 * 60 * 1000);
    createInterface({ input: child.stdout }).on("line", (line) => {
      stdout += `${line}\n`;
      if (shouldStop(toolUses(parse(line)), state, options) && !stoppedEarly) {
        stoppedEarly = true;
        child.kill("SIGTERM");
      }
    });
    child.stderr.resume();
    child.on("error", (error) => {
      clearTimeout(timer);
      done({ error, status: null, stdout, stoppedEarly: false });
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      done({ status, stdout, stoppedEarly });
    });
  });
}

async function run(options) {
  const cases = JSON.parse(readFileSync(options.cases, "utf8")).filter(
    (c) => !options.only || options.only.includes(c.id),
  );
  if (options.only && cases.length !== options.only.length)
    throw new Error(`unknown case id in --only: ${options.only.join(",")}`);
  const results = [];
  for (const testCase of cases) {
    const trials = [];
    for (let trial = 0; trial < options.trials; trial++) {
      const args = command(testCase, options);
      if (options.dryRun) {
        console.log(
          ["claude", ...args.map((a) => JSON.stringify(a))].join(" "),
        );
        continue;
      }
      const dir = mkdtempSync(join(tmpdir(), "notes-app-"));
      try {
        prepareWorkspace(dir, testCase, options);
        trials.push(trialOutcome(testCase, await runOnce(args, dir, options)));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    if (!options.dryRun) {
      const valid = trials.filter((t) => t.valid);
      const passed = valid.filter((t) => t.pass).length;
      const invalid = trials.length - valid.length;
      results.push({
        id: testCase.id,
        passed,
        valid: valid.length,
        invalid,
        assigned: trials.length,
        detail: trials,
      });
      const shown = trials
        .map((t) =>
          t.valid ? `[${t.skills.join(",")}]` : `invalid(${t.reason})`,
        )
        .join(" ");
      console.log(
        `${testCase.id}: ${passed}/${trials.length} passed, ${invalid} invalid  ${shown}`,
      );
    }
  }
  if (!options.dryRun) {
    const summary = {
      label: options.label,
      model: options.model ?? "default",
      stack: options.stack ?? "installed",
      maxActions: options.maxActions,
      routers: options.routers,
      results,
    };
    console.log(JSON.stringify(summary, null, 2));
  }
  return results;
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    const results = await run(parseArgs(process.argv.slice(2)));
    if (results.some((r) => r.invalid > 0)) process.exitCode = 3;
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}
