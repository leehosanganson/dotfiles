#!/usr/bin/env node
// Claude Code adapter for Playbook: eval. Runs organic prompts headless and
// grades which skills the session invoked, from the stream-json transcript.
// It measures the skills installed in the user's Claude Code config. For a
// control-versus-variant comparison, run it with --label control, install the
// variant, then run the same cases and trials with --label variant.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function invokedSkills(streamJson) {
  const skills = [];
  for (const line of streamJson.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type !== "assistant") continue;
    for (const part of event.message?.content ?? []) {
      if (part.type === "tool_use" && part.name === "Skill" && typeof part.input?.skill === "string") {
        skills.push(part.input.skill);
      }
    }
  }
  return skills;
}

export function completed(streamJson) {
  return streamJson.split("\n").some((line) => {
    try {
      const event = JSON.parse(line);
      return event.type === "result" && event.subtype === "success";
    } catch {
      return false;
    }
  });
}

// A run that crashed, timed out, hit its budget, or never finished proves nothing about triggering.
export function trialOutcome(testCase, out) {
  const stdout = out.stdout ?? "";
  const skills = invokedSkills(stdout);
  if (out.error || out.status !== 0 || !completed(stdout)) {
    const reason = out.error?.code ?? out.error?.message ?? (out.status !== 0 ? `exit ${out.status}` : "no success result");
    return { valid: false, reason, skills };
  }
  return { valid: true, skills, ...grade(testCase, skills) };
}

export function grade(testCase, skills) {
  const missing = (testCase.expect ?? []).filter((name) => !skills.includes(name));
  const forbidden = (testCase.forbid ?? []).filter((name) => skills.includes(name));
  const anyOf = testCase.expectAny ?? [];
  if (anyOf.length && !anyOf.some((name) => skills.includes(name))) missing.push(`one of ${anyOf.join("|")}`);
  return { pass: missing.length === 0 && forbidden.length === 0, missing, forbidden };
}

export function parseArgs(argv) {
  const options = { trials: 2, budget: "0.50", dryRun: false, model: undefined, cases: undefined, only: undefined, label: "run" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--trials") options.trials = Number(argv[++i]);
    else if (arg === "--budget-usd") options.budget = argv[++i];
    else if (arg === "--model") options.model = argv[++i];
    else if (arg === "--only") options.only = argv[++i];
    else if (arg === "--label") options.label = argv[++i];
    else if (arg.startsWith("--")) throw new Error(`unknown option: ${arg}`);
    else if (!options.cases) options.cases = arg;
    else throw new Error(`unexpected argument: ${arg}`);
  }
  if (!options.cases) throw new Error("usage: skill-trigger.mjs <cases.json> [--trials N] [--model M] [--budget-usd X] [--only id] [--label name] [--dry-run]");
  if (!Number.isInteger(options.trials) || options.trials < 1) throw new Error("--trials must be a positive integer");
  if (!(Number(options.budget) > 0)) throw new Error("--budget-usd must be a positive number");
  return options;
}

export function command(testCase, options) {
  const args = ["-p", testCase.prompt, "--output-format", "stream-json", "--verbose", "--no-session-persistence",
    "--permission-mode", "plan", "--max-budget-usd", options.budget];
  if (options.model) args.push("--model", options.model);
  return args;
}

function run(options) {
  const cases = JSON.parse(readFileSync(options.cases, "utf8")).filter((c) => !options.only || c.id === options.only);
  const results = [];
  for (const testCase of cases) {
    const trials = [];
    for (let trial = 0; trial < options.trials; trial++) {
      const args = command(testCase, options);
      if (options.dryRun) {
        console.log(["claude", ...args.map((a) => JSON.stringify(a))].join(" "));
        continue;
      }
      const dir = mkdtempSync(join(tmpdir(), "notes-app-"));
      try {
        for (const [path, text] of Object.entries(testCase.files ?? {})) {
          mkdirSync(dirname(join(dir, path)), { recursive: true });
          writeFileSync(join(dir, path), text);
        }
        const out = spawnSync("claude", args, { cwd: dir, encoding: "utf8", timeout: 10 * 60 * 1000 });
        trials.push(trialOutcome(testCase, out));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    if (!options.dryRun) {
      const valid = trials.filter((t) => t.valid);
      const passed = valid.filter((t) => t.pass).length;
      const invalid = trials.length - valid.length;
      results.push({ id: testCase.id, passed, valid: valid.length, invalid, assigned: trials.length, detail: trials });
      const shown = trials.map((t) => (t.valid ? `[${t.skills.join(",")}]` : `invalid(${t.reason})`)).join(" ");
      console.log(`${testCase.id}: ${passed}/${trials.length} passed, ${invalid} invalid  ${shown}`);
    }
  }
  if (!options.dryRun) console.log(JSON.stringify({ label: options.label, model: options.model ?? "default", results }, null, 2));
  return results;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const results = run(parseArgs(process.argv.slice(2)));
    if (results.some((r) => r.invalid > 0)) process.exitCode = 3;
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}
