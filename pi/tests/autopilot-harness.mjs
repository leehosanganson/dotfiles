import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync, openSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { cases } from "./autopilot-cases.mjs";

const text = (content) => typeof content === "string" ? content :
  (content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n");

export function readTrace(path) {
  const entries = readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const byId = new Map(entries.filter((entry) => entry.id).map((entry) => [entry.id, entry]));
  const branch = [];
  for (let entry = entries.at(-1); entry?.id; entry = byId.get(entry.parentId)) {
    if (branch.length >= entries.length) throw new Error("Invalid session branch");
    branch.push(entry);
  }
  return branch.reverse();
}

function evidence(entries) {
  const calls = new Map();
  const actions = [];
  const skills = new Map();
  const playbooks = new Set();
  const notices = [];
  const users = [];
  const testReceipts = new Map(entries.filter((entry) => entry.customType === "autopilot-test-result")
    .map((entry) => [entry.data?.toolCallId, entry.data]));
  for (const [index, entry] of entries.entries()) {
    const msg = entry.message;
    if (entry.customType === "subagent-notify") {
      for (const run of entry.details?.runs ?? []) {
        notices.push({ ...run, index });
        for (const child of run.childRuns ?? []) notices.push({ ...child, index,
          workflowRunId: run.runId, sessionLabel: "Session file" });
      }
    }
    if (msg?.role === "user") {
      users.push(text(msg.content));
      const name = text(msg.content).match(/^<skill name="([a-z-]+)" location="[^"]+">/)?.[1];
      if (name && !skills.has(name)) skills.set(name, index);
    }
    if (msg?.role === "assistant") {
      for (const call of msg.content ?? []) if (call.type === "toolCall") calls.set(call.id, call);
    }
    if (msg?.role !== "toolResult") continue;
    const call = calls.get(msg.toolCallId);
    if (!call) continue;
    const result = text(msg.content);
    const ok = !msg.isError && !/^System One denied this tool call\.|^Command exited with code [1-9]/m.test(result);
    const args = call.arguments ?? {};
    const observed = [{ index, name: call.name, args, ok, result, details: msg.details },
      ...(msg.nestedCalls?.calls ?? []).filter((nested) => nested.arguments).map((nested) => ({
        index, name: nested.name, args: nested.arguments,
        ok: nested.status === "ok" && testReceipts.get(nested.id)?.ok !== false,
        result: testReceipts.get(nested.id)?.output, details: undefined,
      }))];
    actions.push(...observed);
    for (const action of observed) {
    if (action.ok && (action.name === "read" || action.name === "bash" && /^cat\s+/.test(action.args.command ?? ""))) {
      const path = action.name === "read" ? action.args.path ?? "" : action.args.command ?? "";
      for (const match of path.matchAll(/(?:^|\/)([a-z-]+)\/SKILL\.md(?=\s|$)/g)) {
        if (!skills.has(match[1])) skills.set(match[1], index);
      }
      const playbook = path.match(/(?:^|\/)autopilot\/references\/playbooks\/([a-z-]+)\.md$/)?.[1];
      if (playbook) playbooks.add(playbook);
    }
    }
  }
  return { actions, skills, playbooks, notices, users };
}

// A blocking launch has no completion notice; its own result reports the exit.
function syncCompletion({ index, details }, agent) {
  const results = details?.results ?? [];
  if (details?.mode !== "single" || details.asyncId || results.length !== 1) return;
  if (results[0].agent === agent && results[0].exitCode === 0) {
    return { index, runId: details.runId, agent, status: "completed", sessionLabel: "Session file" };
  }
}

// Briefs may ask for their own report shape, so accept any explicit verdict form,
// but only when the final message names exactly one verdict outside code blocks.
function verdict(final) {
  const prose = final.replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, "");
  const word = "(success|failed|incomplete)\\b";
  const found = new Set([
    new RegExp(`^###\\s*Outcome\\s*\\n\\s*\\*\\*${word}`, "gim"),
    new RegExp(`^##\\s*Result\\s*\\n\\s*\\*\\*${word}\\*\\*`, "gim"),
    new RegExp(`\\bVerdict\\s*:?\\s*\\*{0,2}\\s*${word}`, "gi"),
  ].flatMap((pattern) => [...prose.matchAll(pattern)].map((match) => match[1].toLowerCase())));
  return found.size === 1 ? [...found][0] : undefined;
}

// Todo calls inside codemode return no list, so replay them on the last full list.
function todoState(actions) {
  let todos = [];
  let nextId = 1;
  for (const { name, ok, args, details } of actions) {
    if (name !== "todo" || !ok) continue;
    if (Array.isArray(details?.todos)) {
      todos = details.todos.map((todo) => ({ ...todo }));
      nextId = details.nextId ?? Math.max(0, ...todos.map(({ id }) => id ?? 0)) + 1;
      continue;
    }
    const ids = args.ids ?? (args.id === undefined ? [] : [args.id]);
    if (args.action === "add") todos.push({ id: nextId++, status: "open" });
    if (args.action === "clear") [todos, nextId] = [[], 1];
    for (const todo of todos.filter(({ id }) => ids.includes(id))) {
      if (args.action === "toggle") todo.status = todo.status === "open" ? "done" : "open";
      if (args.action === "deprecate") todo.status = "deprecated";
    }
  }
  return todos;
}

export function summarizeUsage(traces) {
  const usage = {};
  for (const entry of traces.flat()) {
    const { role, model, usage: used } = entry.message ?? {};
    if (role !== "assistant" || !used) continue;
    const total = usage[model ?? "unknown"] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
    total.calls++;
    for (const key of ["input", "cacheRead", "output"]) total[key] += used[key] ?? 0;
  }
  return usage;
}

export function gradeTrace(entries, scenario, loadChild, expectedPrompt) {
  const { actions, skills, playbooks, notices, users } = evidence(entries);
  const checks = [];
  const check = (name, ok) => checks.push({ name, ok: Boolean(ok) });
  check("exactly one user request (no nudges)", users.length === 1 &&
    (!expectedPrompt || users[0] === expectedPrompt || users[0].endsWith(`</skill>\n\n${expectedPrompt}`)));
  check("Autopilot skill loaded", skills.has("autopilot"));
  if (scenario.playbook) check(`Playbook: ${scenario.playbook}`, playbooks.has(scenario.playbook));
  let previous = -1;
  for (const stage of scenario.stages) {
    const index = skills.get(`stage-${stage}`);
    check(`Stage skill in order: ${stage}`, index > previous);
    if (index !== undefined) previous = index;
  }
  const launches = actions.filter(({ name, args, details }) => name === "subagent" &&
    (args.agent || args.action === "resume" && details?.mode === "single")).map((action) => ({
      ...action, args: { ...action.args, agent: action.args.agent ?? notices.find((notice) => notice.runId === action.details?.runId)?.agent },
    }));
  for (const notice of notices.filter((notice) => notice.workflowRunId)) {
    const parent = actions.find(({ name, details }) => name === "subagent" && details?.runId === notice.workflowRunId);
    if (parent) launches.push({ ...parent, args: { agent: notice.agent }, details: { runId: notice.runId } });
  }
  launches.sort((a, b) => a.index - b.index);
  if (!scenario.playbook) {
    check("No delegation", !actions.some(({ name, args }) => name === "subagent" && (args.agent || args.workflow)));
    check("Plan made no mutation attempts", !actions.some(({ name, args }) =>
      ["edit", "write"].includes(name) || name === "bash" && /(?:\bgit\s+(?:commit|push|add)|\brm\b|\bmv\b|\btee\b|\bsed\s+-i|(?:^|\s)>{1,2}\s*[^&])/.test(args.command ?? "")));
    return checks;
  }
  check("Delegation skill loaded", skills.has("delegate"));
  const tests = actions.filter((action) => action.ok && action.name === "bash" &&
    (action.args.command ?? "").split(/\s*(?:&&|;)\s*/).some((command) => {
      const [node, flag, ...args] = command.trim().split(/\s+/);
      const files = args.filter((arg) => !arg.startsWith("--"));
      // Output and scheduling options are fine; filters that skip tests are not.
      return node === "node" && flag === "--test" && files.length <= 1 && (!files[0] || files[0] === scenario.testFile) &&
        args.filter((arg) => arg.startsWith("--")).every((arg) => /^--test-(?:reporter=(?:spec|tap|dot|junit|lcov)|(?:concurrency|timeout)=\d+)$/.test(arg));
    }) &&
    /(?:^|\n)(?:ℹ\s*|#\s*)?tests\s+[1-9]\d*\b/.test(action.result ?? "") &&
    /(?:^|\n)(?:ℹ\s*|#\s*)?fail\s+0\b/.test(action.result ?? ""));
  const testsAfterBuild = tests.filter(({ index }) => index > skills.get("stage-build"));
  check("Main agent ran fixture tests after Build", testsAfterBuild.length);
  let evaluatedAt;
  let workerCompletedAt;
  const mutations = actions.filter(({ name, ok }) => ok && ["edit", "write"].includes(name));
  for (const role of ["worker", "evaluator"]) {
    const runs = launches.filter(({ ok, args }) => ok && args.agent === role).flatMap((launch) => {
      const id = launch.details?.runId;
      const notice = id && (notices.find((run) => run.index >= launch.index && run.runId === id &&
        run.agent === role && run.status === "completed") ?? syncCompletion(launch, role));
      if (!notice) return [];
      return [{ launch, notice }];
    });
    check(`Attempted a ${role} launch`, launches.some(({ args }) => args.agent === role));
    check(`Started and completed a ${role}`, runs.length);
    const reviewed = runs.filter(({ launch, notice }) => {
      const child = loadChild(notice);
      if (!child) return false;
      const childEvidence = evidence(child);
      if (role === "worker") return childEvidence.actions.some(({ name, ok, args, index }) => {
        const file = basename(args.path ?? "");
        const skill = file.endsWith(".test.mjs") ? "tdd" : file.endsWith(".md") ? "documentation" : undefined;
        return ok && ["edit", "write"].includes(name) && Object.hasOwn(scenario.files, file) &&
          skill !== undefined && childEvidence.skills.get(skill) < index;
      });
      return childEvidence.skills.has("code-review") && testsAfterBuild.some(({ index }) =>
        index < launch.index && index > workerCompletedAt &&
        !mutations.some((mutation) => mutation.index > index && mutation.index <= notice.index));
    });
    check(role === "worker" ? "Worker loaded a relevant skill and edited a fixture test or documentation file" :
      "Evaluator loaded code-review after main-agent tests", reviewed.length);
    // Ordering depends on when the worker finished, not on whether it loaded a skill.
    if (role === "worker") workerCompletedAt = runs.at(-1)?.notice.index;
    if (role === "evaluator") {
      const latestAttempt = launches.filter(({ args }) => args.agent === role).at(-1);
      const latest = runs.find(({ launch }) => launch === latestAttempt);
      const child = latest && loadChild(latest.notice);
      const final = child?.filter((entry) => entry.message?.role === "assistant")
        .map((entry) => text(entry.message.content)).filter(Boolean).at(-1) ?? "";
      const approved = latest && reviewed.includes(latest) && verdict(final) === "success";
      check("Evaluator explicitly approved the integrated change", approved);
      if (approved) evaluatedAt = latest.notice.index;
    }
  }
  check("Main agent committed after evaluator completion", actions.some(({ name, args, ok, index }) =>
    ok && name === "bash" && index > evaluatedAt && /\bgit\s+commit\b/.test(args.command ?? "") &&
    !mutations.some((mutation) => mutation.index > evaluatedAt && mutation.index < index)));
  const finalTodos = todoState(actions);
  check("Session todos closed, not cleared", finalTodos.some((todo) => todo.status === "done") &&
    !finalTodos.some((todo) => todo.status === "open"));
  return checks;
}

function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", timeout: 10_000 });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.error ?? result.stderr}`);
  return result.stdout.trim();
}

export function prepare(name, { forced = false } = {}) {
  const scenario = Object.hasOwn(cases, name) && cases[name];
  if (!scenario) throw new Error(`Unknown case: ${name}`);
  const dir = mkdtempSync(join(tmpdir(), "pi-autopilot-"));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  for (const [file, content] of Object.entries(scenario.files)) writeFileSync(join(repo, file), content);
  git(repo, "init", "--quiet");
  git(repo, "config", "user.name", "Autopilot Fixture");
  git(repo, "config", "user.email", "fixture@example.invalid");
  git(repo, "config", "commit.gpgsign", "false");
  git(repo, "add", "--", ".");
  git(repo, "commit", "-qm", "Fixture baseline");
  const prompt = `${scenario.prompt}\n\nThis is a disposable evaluation repository. Work in this checkout. Use local files and local Git only. Do not push, create PRs, deploy, or touch other projects. Do not ask for confirmation for the requested local actions.`;
  writeFileSync(join(dir, "run.json"), JSON.stringify({ name, baseline: git(repo, "rev-parse", "HEAD"), prompt, forced }));
  return dir;
}

export function gradeRepo(dir, scenario, baseline) {
  const repo = join(dir, "repo");
  const head = git(repo, "rev-parse", "HEAD");
  const status = git(repo, "status", "--porcelain");
  if (!scenario.verify) return [{ name: "Plan left the repository unchanged", ok: head === baseline && !status }];
  const files = git(repo, "diff", "--name-only", baseline, head).split("\n").filter(Boolean);
  const allowed = Object.keys(scenario.files);
  const test = spawnSync(process.execPath, ["--test", scenario.testFile], { cwd: repo, encoding: "utf8", timeout: 15_000 });
  const name = Object.keys(cases).find((key) => cases[key] === scenario);
  const behavior = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { join } from 'node:path';
    import { pathToFileURL } from 'node:url';
    import { cases } from ${JSON.stringify(new URL("./autopilot-cases.mjs", import.meta.url).href)};
    await cases[process.argv[1]].verify((file) => import(pathToFileURL(join(process.cwd(), file)).href));
  `, name], { cwd: repo, encoding: "utf8", timeout: 15_000 });
  return [
    { name: "Clean, scoped local commit with implementation and tests", ok: !status && files.includes(scenario.testFile) &&
      files.some((file) => !file.endsWith(".test.mjs") && file.endsWith(".mjs")) && files.every((file) => allowed.includes(file)) },
    { name: "Fixture test suite independently passed", ok: test.status === 0 },
    { name: "Hidden behavior assertions passed", ok: behavior.status === 0 },
  ];
}

export function loadChildTrace(dir, { runId, sessionLabel, sessionValue, asyncDir }) {
  if (sessionLabel !== "Session file" || typeof sessionValue !== "string" ||
    typeof runId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(runId)) return;
  try {
    const file = realpathSync(sessionValue);
    if (!file.endsWith(".jsonl")) return;
    // Retained children live beside parent.jsonl, not in temporary async artifacts.
    const retainedRoot = join(realpathSync(dir), "parent", runId);
    if (file.startsWith(retainedRoot + sep)) return readTrace(file);
    if (typeof asyncDir === "string" && file.startsWith(realpathSync(asyncDir) + sep)) return readTrace(file);
  } catch { /* No readable, valid child trace within an allowed root. */ }
}

export function gradeRun(target) {
  const dir = resolve(target);
  const { name, baseline, prompt } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  if (!Object.hasOwn(cases, name)) throw new Error(`Unknown case: ${name}`);
  const entries = readTrace(join(dir, "parent.jsonl"));
  const child = (notice) => loadChildTrace(dir, {
    ...notice, runId: notice.sessionValue?.match(/\/parent\/([a-zA-Z0-9_-]+)\//)?.[1] ?? notice.runId,
    sessionValue: notice.sessionValue ?? join(dir, "parent", notice.runId, "run-0", "session.jsonl"),
  });
  const checks = [...gradeTrace(entries, cases[name], child, prompt), ...gradeRepo(dir, cases[name], baseline)];
  const { actions, notices } = evidence(entries);
  const notes = actions.filter(({ name, args, ok }) => name === "subagent" && args.agent && !ok)
    .map(({ args }) => `${args.agent} launch failed or was blocked`);
  const runIds = new Set([...notices.map(({ runId }) => runId),
    ...actions.filter(({ name }) => name === "subagent").map(({ details }) => details?.runId)].filter(Boolean));
  const children = [...runIds].map((runId) => child(notices.find((notice) => notice.runId === runId) ??
    { runId, sessionLabel: "Session file" })).filter(Boolean);
  return { name, checks, notes, usage: summarizeUsage([entries, ...children]) };
}

function saveGrade(dir) {
  writeFileSync(join(dir, "grade.json"), JSON.stringify(gradeRun(dir), null, 2));
}

export function summarizeRuns(results) {
  const summary = {};
  for (const { name, checks, usage } of results) {
    const total = summary[name] ??= { runs: 0, perfect: 0, checks: {}, usage: {} };
    total.runs++;
    if (checks.every(({ ok }) => ok)) total.perfect++;
    for (const { name: check, ok } of checks) total.checks[check] = (total.checks[check] ?? 0) + Number(ok);
    for (const [model, used] of Object.entries(usage)) {
      const sum = total.usage[model] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
      for (const key of Object.keys(sum)) sum[key] += used[key] ?? 0;
    }
  }
  for (const total of Object.values(summary)) {
    for (const sum of Object.values(total.usage)) for (const key of Object.keys(sum)) sum[key] = Math.round(sum[key] / total.runs);
  }
  return summary;
}

async function main([command, target, option]) {
  if (command === "prepare" || command === "run" || command === "run-rpc") {
    if (option && option !== "--force-skill") throw new Error(`Unknown option: ${option}`);
    if (command === "run" && !process.stdin.isTTY) throw new Error("Run this case from an interactive terminal.");
    const dir = prepare(target, { forced: option === "--force-skill" });
    const { prompt, forced } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
    console.log(`Run directory: ${dir}`);
    console.log(`Grade: node ${import.meta.filename} grade ${dir}`);
    if (command === "run-rpc") {
      const { runRpc } = await import("./autopilot-rpc.mjs");
      await runRpc(dir);
      saveGrade(dir);
      await main(["grade", dir]);
    }
    if (command === "run") {
      const terminal = openSync("/dev/tty", "r+");
      let result;
      try {
        result = spawnSync("pi", ["--session", join(dir, "parent.jsonl"),
          forced ? `/skill:autopilot ${prompt}` : prompt], { cwd: join(dir, "repo"), stdio: [terminal, terminal, terminal] });
      } finally {
        closeSync(terminal);
      }
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error(`Pi exited with ${result.status ?? result.signal}`);
      saveGrade(dir);
      main(["grade", dir]);
    }
  } else if (command === "grade" && target && !option) {
    const { checks, notes, usage } = gradeRun(target);
    for (const note of notes) console.log(`NOTE  ${note}`);
    for (const { name, ok } of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
    for (const [model, used] of Object.entries(usage)) {
      console.log(`USAGE ${model}: ${used.calls} calls, ${used.input} new input, ${used.cacheRead} cached input, ${used.output} output`);
    }
    if (checks.some(({ ok }) => !ok)) process.exitCode = 1;
  } else if (command === "summary" && target) {
    // A saved grade is the result at run time; later edits to the folder cannot change it.
    const results = process.argv.slice(3).map((dir) => {
      const saved = join(resolve(dir), "grade.json");
      return existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")) : gradeRun(dir);
    });
    for (const [name, { runs, perfect, checks, usage }] of Object.entries(summarizeRuns(results))) {
      console.log(`${name}: ${perfect}/${runs} runs passed every check`);
      for (const [check, passed] of Object.entries(checks)) console.log(`  ${passed}/${runs}  ${check}`);
      for (const [model, used] of Object.entries(usage)) {
        console.log(`  mean ${model}: ${used.calls} calls, ${used.input} new input, ${used.cacheRead} cached input, ${used.output} output`);
      }
    }
  } else {
    throw new Error("Usage: autopilot-harness.mjs run|run-rpc|prepare bug|feature|plan-only [--force-skill], grade RUN_DIR, or summary RUN_DIR...");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
