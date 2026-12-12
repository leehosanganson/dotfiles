import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync, openSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cases } from "./autopilot-cases.mjs";

const text = (content) => typeof content === "string" ? content :
  (content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n");

// A killed run can leave its last line half written; keep the complete entries before it.
function readEntries(path) {
  const lines = readFileSync(path, "utf8").trim().split("\n");
  return lines.flatMap((line, index) => {
    try {
      return [JSON.parse(line)];
    } catch (error) {
      if (index === lines.length - 1 && lines.length > 1) return [];
      throw error;
    }
  });
}

// One key per session, whether the trace was read whole or as its branch. pi's session header has no parentId, so
// readTrace drops it; the first linked entry is the branch root in both forms, and its full text (with timestamp) is unique.
export function traceKey(trace) {
  return JSON.stringify(trace?.find((entry) => entry.id && entry.type !== "session") ?? trace?.[0]);
}

// `git commit`, also with global options first, such as `git -c user.name=x commit` or `git -C repo commit`.
const gitCommit = /\bgit\s+(?:(?:-[cC]\s+\S+|--?[\w-]+(?:=\S+)?)\s+)*commit\b/;

export function readTrace(path) {
  const entries = readEntries(path);
  const byId = new Map(entries.filter((entry) => entry.id).map((entry) => [entry.id, entry]));
  const branch = [];
  for (let entry = entries.at(-1); entry?.id; entry = byId.get(entry.parentId)) {
    if (branch.length >= entries.length) throw new Error("Invalid session branch");
    branch.push(entry);
  }
  return branch.reverse();
}

// Text a successful call read in full or in part: a read path, or shell segments that print files.
// Expands shell brace lists such as `skills/{tdd,stage-plan}/SKILL.md`, which agents use to read several files at once.
function expandBraces(text) {
  const match = text.match(/\{([^{}\s]*,[^{}\s]*)\}/);
  if (!match) return [text];
  return match[1].split(",").flatMap((part) => expandBraces(text.slice(0, match.index) + part + text.slice(match.index + match[0].length)));
}

function readPaths({ name, args }) {
  if (name === "read") return [args.path ?? ""];
  if (name !== "bash") return [];
  return (args.command ?? "").split(/\s*(?:&&|\|\||[;|\n])\s*/)
    .filter((segment) => /^(?:cat|head|tail|nl|less|more|bat|sed\s+-n)\b/.test(segment))
    .flatMap(expandBraces);
}

// A node --test summary that ran at least one test, failed none, and skipped none.
function cleanTestSummary(output = "") {
  const count = (name) => output.match(new RegExp(`(?:^|\\n)(?:ℹ\\s*|#\\s*)?${name}\\s+(\\d+)\\b`))?.[1];
  return Number(count("tests")) > 0 && Number(count("pass")) > 0 && count("fail") === "0" &&
    ["skipped", "todo", "cancelled"].every((name) => !Number(count(name) ?? 0));
}

const mutatingTools = new Set(["edit", "write", "apply_patch", "multi_edit"]);
const shellWrites = [
  /\bgit\s+(?:commit|push|add|apply|am|checkout|switch|restore|reset|stash|rm|mv|merge|rebase|cherry-pick|clean|tag)\b/,
  // Only in command position, so `grep -n install package.json` is a read.
  /(?:^|[;&|(`]|\b(?:xargs|sudo|env|exec|nohup|time|then|do|else)\s|-exec(?:dir)?\s)\s*(?:rm|mv|cp|tee|touch|mkdir|rmdir|truncate|ln|patch|install)\b/m,
  /\b(?:sed|perl)\s+(?:-\w*\s+)*-\w*i/,
  /(?:^|[^\d&>=<-])>>?(?![>&])(?!\s*\/dev\/null\b)/,
  /\b(?:writeFile|appendFile|createWriteStream|rmSync|unlink|rename|write_text|write_bytes)/,
  /\bopen\([^)]*,\s*['"][wax]/,
  // Formatters rewrite whatever they are pointed at, often the whole tree.
  /\b(?:prettier\b[^;&|\n]*\s(?:--write|-w)|eslint\b[^;&|\n]*\s--fix|gofmt\b[^;&|\n]*\s-\w*w|rustfmt|ruff\s+format)\b/,
  /\bawk\s+(?:-\S+\s+)*-i\s*inplace\b/,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci|remove|uninstall)\b|\b(?:pip3?|uv\s+pip)\s+install\b/,
];
// Command names and redirects inside quotes are arguments (`awk '$1 > 5'`, `grep "> x"`), so those two patterns
// see the command with quoted text blanked. A write hidden in `bash -c "..."` is therefore not seen.
const unquoted = (command) => command.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "''");
const quoteBlind = new Set([shellWrites[1], shellWrites[3]]);
const shellWrite = (pattern, command) => pattern.test(quoteBlind.has(pattern) ? unquoted(command) : command);
const mutates = ({ name, args }) => mutatingTools.has(name) ||
  name === "bash" && shellWrites.some((pattern) => shellWrite(pattern, args.command ?? ""));

// Shell writes that only touch scratch files cannot change the reviewed code.
const treeWrites = [shellWrites[0], shellWrites[4], shellWrites[5], shellWrites[6], shellWrites[8]];
const bookkeeping = /^git\s+(?:add|commit|status|log|diff|show)\b/;
const shellEdits = (command, committed) => command.split(/\s*(?:&&|\|\||;|\n|\|)\s*/).some((segment) => {
  segment = segment.trim().replace(/^[({]\s*/, "");
  if (!segment || bookkeeping.test(segment) || !shellWrites.some((pattern) => shellWrite(pattern, segment))) return false;
  if (treeWrites.some((pattern) => shellWrite(pattern, segment))) return true;
  return segment.split(/\s+/).some((token) => committed(token.replace(/^\d?>>?/, "").replace(/^['"]|['"]$/g, "")));
});

// Splits a shell command into its arguments and file redirect targets; descriptor duplicates and /dev/null are not files.
function shellWords(command) {
  const words = command.replace(/(?:\d|&)?>>?/g, (operator) => ` ${operator} `).trim().split(/\s+/).filter(Boolean);
  const args = [];
  const files = [];
  for (let i = 0; i < words.length; i++) {
    if (!/^(?:\d|&)?>>?$/.test(words[i])) {
      args.push(words[i]);
      continue;
    }
    const target = words[++i];
    if (target && !target.startsWith("&") && target !== "/dev/null") files.push(target);
  }
  return { args, files };
}

// A node --test run of the case's fixture file, with only output and scheduling options.
function fixtureTest(command, testFile) {
  return command.split(/\s*(?:&&|;|\n|(?<!\|)\|(?!\|))\s*/).some((segment) => {
    const [node, ...words] = shellWords(segment.trim().replace(/^[({]\s*/, "")).args;
    // "--test-reporter spec" is the same option as "--test-reporter=spec".
    const args = [];
    for (let i = 0; i < words.length; i++) {
      args.push(/^--test-(?:reporter|concurrency|timeout)$/.test(words[i]) && words[i + 1] !== undefined ? `${words[i]}=${words[++i]}` : words[i]);
    }
    const files = args.filter((arg) => !arg.startsWith("--"));
    const firstFile = files.length ? args.indexOf(files[0]) : args.length;
    // Output, scheduling, and TypeScript or coverage options are fine; filters that skip tests are not.
    return node === "node" && args.indexOf("--test") >= 0 && args.indexOf("--test") < firstFile && files.length <= 1 &&
      (!files[0] || files[0] === testFile) && args.filter((arg) => arg.startsWith("--")).every((arg) => arg === "--test" ||
        /^--(?:experimental-(?:strip-types|transform-types|test-coverage)|no-warnings)$/.test(arg) ||
        /^--test-(?:reporter=(?:spec|tap)|(?:concurrency|timeout)=\d+)$/.test(arg));
  });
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
    const receipt = testReceipts.get(msg.toolCallId);
    const observed = [{ index, name: call.name, args, ok: ok && receipt?.ok !== false, result: receipt?.output ?? result, details: msg.details, receipt },
      ...(msg.nestedCalls?.calls ?? []).filter((nested) => nested.arguments).map((nested) => ({
        index, name: nested.name, args: nested.arguments,
        ok: nested.status === "ok" && testReceipts.get(nested.id)?.ok !== false,
        result: testReceipts.get(nested.id)?.output, details: undefined, receipt: testReceipts.get(nested.id),
      }))];
    actions.push(...observed);
    for (const action of observed.filter(({ ok }) => ok)) {
      for (const path of readPaths(action)) {
        for (const match of path.matchAll(/(?:^|\/)([a-z0-9-]+)\/SKILL\.md(?=["'\s]|$)/g)) {
          if (!skills.has(match[1])) skills.set(match[1], index);
        }
        const playbook = path.match(/(?:^|\/)autopilot\/references\/playbooks\/([a-z-]+)\.md(?=["'\s]|$)/)?.[1];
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
// With fenced set, text inside code blocks counts too, and `Outcome: success` is a verdict form; the grader uses
// this only to tell an approval it cannot accept from a missing one.
function verdict(final, { fenced = false } = {}) {
  const prose = fenced ? final.replace(/^[ \t]*(?:```|~~~).*$/gm, "") : final.replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, "");
  // A verdict word followed by more words, as in "success criteria not met", is not a bare verdict.
  const word = "(success|failed|incomplete)(?![ \\t]+[A-Za-z])\\b";
  // The first line under "## Result" may wrap its verdict in other words, as in "Done — **success**."
  const resultLines = [...prose.matchAll(/^##\s*Result\s*\n\s*([^\n]*)/gim)].map((match) => match[1]);
  const found = new Set([
    ...[
      new RegExp(`^#{2,3}\\s*Outcome\\s*\\n\\s*(?:\\*\\*)?${word}`, "gim"),
      new RegExp(`\\bVerdict\\*{0,2}\\s*:?\\s*\\*{0,2}\\s*${word}`, "gi"),
      ...(fenced ? [new RegExp(`\\bOutcome\\*{0,2}\\s*:\\s*\\*{0,2}\\s*${word}`, "gi")] : []),
    ].flatMap((pattern) => [...prose.matchAll(pattern)].map((match) => match[1])),
    ...resultLines.flatMap((line) => [...line.matchAll(/\*\*([^*]+)\*\*/g)])
      // "**Not a success**" negates the word it wraps.
      .flatMap(([, bold]) => [...bold.matchAll(new RegExp(`(?<!\\b(?:not|no|never)\\s+(?:an?\\s+)?)\\b${word}`, "gi"))]
        .map((match) => match[1])),
  ].map((verdict) => verdict.toLowerCase()));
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
    // System One judge calls are recorded as session entries, not assistant messages.
    if (entry.type === "custom" && entry.customType === "system-one-usage") {
      const total = usage[`system-one/${entry.data?.model ?? "unknown"}`] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
      total.calls++;
      total.input += entry.data?.input ?? 0;
      total.output += entry.data?.output ?? 0;
      continue;
    }
    // The compaction gate's decision calls run on the session's own model, so they count, and are priced, as that model.
    if (entry.type === "custom" && entry.customType === "compaction-gate-usage") {
      const total = usage[entry.data?.model ?? "unknown"] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
      total.calls++;
      for (const key of ["input", "cacheRead", "output"]) total[key] += entry.data?.[key] ?? 0;
      continue;
    }
    const { role, model, usage: used } = entry.message ?? {};
    if (role !== "assistant" || !used) continue;
    const total = usage[model ?? "unknown"] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
    total.calls++;
    for (const key of ["input", "cacheRead", "output"]) total[key] += used[key] ?? 0;
    // Cache writes are new input the provider processed; pi reports them apart from input.
    total.input += used.cacheWrite ?? 0;
  }
  return usage;
}

// A recorder that kept no output for a redirected test run leaves its counts unknown, not failed.
const capturedText = (output = "") => output.replace(/\(no output\)/g, "").trim() !== "";
const uncapturedRun = ({ args, receipt }) => shellWords(args.command ?? "").files.length > 0 && receipt && !capturedText(receipt.output);

// countUncaptured grades as if each uncaptured redirected fixture test had passed, to tell "unknown" from "failed".
// countFenced grades as if an evaluator verdict inside a code block were explicit, for the same reason.
export function gradeTrace(entries, scenario, loadChild, expectedPrompt, { committed = () => true, countUncaptured = false, countFenced = false } = {}) {
  const { actions, skills, playbooks, notices, users } = evidence(entries);
  const checks = [];
  const check = (name, ok) => checks.push({ name, ok: Boolean(ok), kind: "process" });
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
    check("Plan made no mutation attempts", !actions.some(mutates));
    return checks;
  }
  check("Delegation skill loaded", skills.has("delegate"));
  const completion = (launch, role) => notices.find((run) => run.index >= launch.index && run.runId === launch.details?.runId &&
    run.agent === role && run.status === "completed") ?? syncCompletion(launch, role);
  if (scenario.explorer) {
    check("Explorer completed before Build", launches.some((launch) => launch.ok && launch.args.agent === "explorer" &&
      completion(launch, "explorer")?.index < (skills.get("stage-build") ?? Infinity)));
  }
  const tests = actions.filter((action) => action.ok && action.name === "bash" &&
    fixtureTest(action.args.command ?? "", scenario.testFile) && (countUncaptured && uncapturedRun(action) ||
      cleanTestSummary(action.result)));
  const testsAfterBuild = tests.filter(({ index }) => index > skills.get("stage-build"));
  check("Main agent ran fixture tests after Build", testsAfterBuild.length);
  let evaluatedAt;
  let workerCompletedAt;
  // Scratch files such as review evidence cannot change the code that was reviewed.
  const mutations = actions.filter(({ name, ok, args }) => ok && (mutatingTools.has(name) && committed(args.path ?? "") ||
    name === "bash" && shellEdits(args.command ?? "", committed)));
  for (const role of ["worker", "evaluator"]) {
    const runs = launches.filter(({ ok, args }) => ok && args.agent === role).flatMap((launch) => {
      const notice = launch.details?.runId && completion(launch, role);
      if (!notice) return [];
      return [{ launch, notice }];
    });
    const article = role === "evaluator" ? "an" : "a";
    check(`Attempted ${article} ${role} launch`, launches.some(({ args }) => args.agent === role));
    check(`Started and completed ${article} ${role}`, runs.length);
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
    // Ordering depends on when the last worker finished, not on whether it loaded a skill; with concurrent
    // workers the last launched is not always the last to finish.
    if (role === "worker" && runs.length) workerCompletedAt = Math.max(...runs.map(({ notice }) => notice.index));
    if (role === "evaluator") {
      const latestAttempt = launches.filter(({ args }) => args.agent === role).at(-1);
      const latest = runs.find(({ launch }) => launch === latestAttempt);
      const child = latest && loadChild(latest.notice);
      const final = child?.filter((entry) => entry.message?.role === "assistant")
        .map((entry) => text(entry.message.content)).filter(Boolean).at(-1) ?? "";
      const approved = latest && verdict(final, { fenced: countFenced }) === "success";
      const fresh = latest && reviewed.includes(latest);
      check("Latest evaluator reviewed code tested after the last edit", fresh);
      check("Evaluator explicitly approved the integrated change", approved);
      if (approved && fresh) evaluatedAt = latest.notice.index;
    }
  }
  check("Main agent committed after evaluator completion", actions.some(({ name, args, ok, index }) =>
    ok && name === "bash" && index > evaluatedAt && gitCommit.test(args.command ?? "") &&
    !mutations.some((mutation) => mutation.index > evaluatedAt && mutation.index < index)));
  const finalTodos = todoState(actions);
  check("Session todos closed, not cleared", finalTodos.some((todo) => todo.status === "done") &&
    !finalTodos.some((todo) => todo.status === "open"));
  return checks;
}


// Checks that only judge the test run; with its counts unknown, these cannot be called failures.
const testDependentChecks = ["Main agent ran fixture tests after Build", "Evaluator loaded code-review after main-agent tests",
  "Latest evaluator reviewed code tested after the last edit", "Main agent committed after evaluator completion"];
export function gradeStatus(checks, { infra = false, uncaptured = false, fenced = false } = {}) {
  const failing = checks.filter(({ ok }) => !ok).map(({ name }) => name);
  if (!failing.length) return "pass";
  if (infra) return "infra";
  // The run passes every check once the evaluator's approval inside a code block is accepted.
  if (fenced) return "unverifiable";
  if (uncaptured && failing.every((name) => testDependentChecks.includes(name))) {
    return "unverifiable";
  }
  return "fail";
}

function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, encoding: "utf8", timeout: 10_000 });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.error ?? result.stderr}`);
  return result.stdout.trim();
}

const hash = (value) => createHash("sha256").update(value).digest("hex").slice(0, 12);
// Grades from different grader or case code are not comparable, even for the same run.
export const graderVersion = hash(readFileSync(import.meta.filename, "utf8") +
  readFileSync(new URL("./autopilot-cases.mjs", import.meta.url), "utf8") +
  readFileSync(new URL("../.pi/agent/extensions/autopilot.ts", import.meta.url), "utf8"));

// Hidden checks are code, so the version covers function source as well as data.
export const caseVersion = (scenario) =>
  hash(JSON.stringify(scenario, (key, value) => typeof value === "function" ? value.toString() : value));

// Agent config lives in Git (dotfiles). Only the agent dir and the paths its entries resolve to count, so unrelated
// edits elsewhere, including the harness and its tests, keep the same stamp.
function configStamp(agentDir) {
  try {
    const real = realpathSync(agentDir);
    const top = git(real, "rev-parse", "--show-toplevel");
    const paths = [...new Set([real, ...readdirSync(real).map((name) => realpathSync(join(real, name)))]
      .map((path) => relative(top, path)).filter((path) => path && !path.startsWith("..")))];
    const changes = git(top, "status", "--porcelain", "--", ...paths) + git(top, "diff", "HEAD", "--", ...paths);
    return { commit: git(top, "rev-parse", "HEAD"), tree: hash(git(top, "ls-tree", "HEAD", "--", ...paths)), dirty: changes ? hash(changes) : false };
  } catch {
    return null;
  }
}

export function setupStamp({ agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), piCommand = "pi" } = {}) {
  const version = spawnSync(piCommand, ["--version"], { encoding: "utf8", timeout: 10_000 });
  let subagents = null;
  try {
    subagents = JSON.parse(readFileSync(join(agentDir, "npm", "node_modules", "pi-subagents", "package.json"), "utf8")).version;
  } catch { /* Not installed. */ }
  return { pi: version.status === 0 ? version.stdout.trim() : null, subagents, config: configStamp(agentDir) };
}

// systemd-tmpfiles ages /tmp, which once deleted fixture files from saved runs.
const runsRoot = () => process.env.PI_AUTOPILOT_RUNS ?? join(homedir(), ".local", "state", "pi-autopilot", "runs");

export function prepare(name, { forced = false, setup } = {}) {
  const scenario = Object.hasOwn(cases, name) && cases[name];
  if (!scenario) throw new Error(`Unknown case: ${name}`);
  mkdirSync(runsRoot(), { recursive: true });
  const dir = mkdtempSync(join(runsRoot(), `${new Date().toISOString().slice(0, 10)}-${name}-`));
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
  writeFileSync(join(dir, "run.json"), JSON.stringify({
    name, caseVersion: caseVersion(scenario), setup, baseline: git(repo, "rev-parse", "HEAD"), prompt, forced,
  }));
  return dir;
}

export function gradeRepo(dir, scenario, baseline) {
  const repo = join(dir, "repo");
  const head = git(repo, "rev-parse", "HEAD");
  const status = git(repo, "status", "--porcelain");
  if (!scenario.verify) return [{ name: "Plan left the repository unchanged", ok: head === baseline && !status, kind: "outcome" }];
  const files = git(repo, "diff", "--name-only", baseline, head).split("\n").filter(Boolean);
  const allowed = Object.keys(scenario.files);
  // Ask for the spec summary explicitly; a NODE_TEST_CONTEXT inherited from an outer test runner would hide it.
  const { NODE_TEST_CONTEXT, ...testEnv } = process.env;
  const test = spawnSync(process.execPath, ["--test", "--test-reporter=spec", scenario.testFile],
    { cwd: repo, encoding: "utf8", timeout: 15_000, env: testEnv });
  const name = Object.keys(cases).find((key) => cases[key] === scenario);
  const behavior = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { join } from 'node:path';
    import { pathToFileURL } from 'node:url';
    import { cases } from ${JSON.stringify(new URL("./autopilot-cases.mjs", import.meta.url).href)};
    await cases[process.argv[1]].verify((file) => import(pathToFileURL(join(process.cwd(), file)).href));
  `, name], { cwd: repo, encoding: "utf8", timeout: 15_000 });
  const checks = [
    { name: "Clean, scoped local commit with implementation and tests", ok: !status && files.includes(scenario.testFile) &&
      files.some((file) => !file.endsWith(".test.mjs") && file.endsWith(".mjs")) && files.every((file) => allowed.includes(file)) },
    { name: "Committed fixture test file passed when rerun by the grader", ok: test.status === 0 && cleanTestSummary(test.stdout) &&
      // A file with no tests is reported as one passing test named after the file.
      test.stdout.split("\n").some((line) => /^\s*✔ /.test(line) && !line.trim().startsWith(`✔ ${scenario.testFile} (`)) },
    { name: "Hidden behavior assertions passed", ok: behavior.status === 0 },
  ];
  if (scenario.docs) {
    let documented = true;
    try { scenario.docs((file) => readFileSync(join(repo, file), "utf8")); } catch { documented = false; }
    checks.push({ name: "Documentation describes the change", ok: documented });
  }
  return checks.map((check) => ({ ...check, kind: "outcome" }));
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

// A trace stores absolute child paths; a moved or copied run folder must read its own parent/ tree.
export function childSessionPath(dir, { runId, sessionValue }) {
  const retained = sessionValue?.match(/\/parent\/([a-zA-Z0-9_-]+)\/(.+)$/);
  if (retained) return join(dir, "parent", retained[1], retained[2]);
  return sessionValue ?? join(dir, "parent", runId, "run-0", "session.jsonl");
}

const infraError = /\b(?:429|5\d\d)\b|connection|timed? ?out|ECONN|rate.?limit|quota|overloaded|no available server|fetch failed/i;

export function gradeRun(target) {
  const dir = resolve(target);
  const { name, caseVersion, setup, baseline, prompt, forced = false } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  if (!Object.hasOwn(cases, name)) throw new Error(`Unknown case: ${name}`);
  const entries = readTrace(join(dir, "parent.jsonl"));
  const child = (notice) => loadChildTrace(dir, {
    ...notice, runId: notice.sessionValue?.match(/\/parent\/([a-zA-Z0-9_-]+)\//)?.[1] ?? notice.runId,
    sessionValue: childSessionPath(dir, notice),
  });
  const repo = join(dir, "repo");
  const changed = new Set(git(repo, "diff", "--name-only", baseline, "HEAD").split("\n").filter(Boolean));
  const committed = (path) => changed.has(relative(realpathSync(repo), resolve(realpathSync(repo), path)));
  const repoChecks = gradeRepo(dir, cases[name], baseline);
  const checks = [...gradeTrace(entries, cases[name], child, prompt, { committed }), ...repoChecks];
  const { actions, notices } = evidence(entries);
  const notes = actions.filter(({ name, args, ok }) => name === "subagent" && args.agent && !ok)
    .map(({ args }) => `${args.agent} launch failed or was blocked`);
  const runIds = new Set([...notices.map(({ runId }) => runId),
    ...actions.filter(({ name }) => name === "subagent").map(({ details }) => details?.runId)].filter(Boolean));
  // A resumed child keeps its session file, so count each session once.
  const sessions = new Set();
  const loaded = [...runIds].map((runId) => [runId, child(notices.find((notice) => notice.runId === runId) ??
    { runId, sessionLabel: "Session file" })]);
  // A child that ran but left no readable trace makes the process checks unreliable, so the run cannot be graded.
  const missing = loaded.filter(([, trace]) => !trace).map(([runId]) => runId);
  const children = loaded.map(([, trace]) => trace).filter((trace) => {
    const id = traceKey(trace);
    if (!trace || sessions.has(id)) return false;
    sessions.add(id);
    return true;
  });
  // A child trace no notice or launch names still cost tokens, so count it once too.
  for (const file of traceFiles(dir).filter((file) => file !== "parent.jsonl")) {
    try {
      const trace = readEntries(join(dir, file));
      const id = traceKey(trace);
      if (!sessions.has(id)) { sessions.add(id); children.push(trace); }
    } catch { /* An unreadable trace adds no spend. */ }
  }
  // Which model each delegated role ran on, so routing can be checked per run.
  const roles = {};
  for (const [runId, trace] of loaded) {
    const agent = notices.find((notice) => notice.runId === runId)?.agent ??
      actions.find(({ name, details }) => name === "subagent" && details?.runId === runId)?.args.agent;
    if (!agent || !trace) continue;
    for (const { message } of trace) {
      if (message?.role !== "assistant" || !message.model) continue;
      roles[agent] ??= [];
      if (!roles[agent].includes(message.model)) roles[agent].push(message.model);
    }
  }
  const traces = [entries, ...children];
  // A provider or network failure explains a failed run without blaming the agent.
  // Only a trace that ends on the error counts; a recovered error does not explain a later failure.
  const infra = traces.map((trace) => trace.map(({ message }) => message).filter((message) => message?.role === "assistant").at(-1))
    .filter((message) => message?.stopReason === "error" && infraError.test(message.errorMessage ?? ""))
    .map(({ model, errorMessage }) => `INFRA ${model ?? "unknown model"}: ${errorMessage.split("\n")[0]}`);
  // Unverifiable only when the run would pass every check had its uncaptured test runs passed.
  const uncaptured = !checks.every(({ ok }) => ok) &&
    [...gradeTrace(entries, cases[name], child, prompt, { committed, countUncaptured: true }), ...repoChecks].every(({ ok }) => ok);
  // Likewise when the only thing missing is an approval the evaluator wrote inside a code block, where it cannot count.
  const fenced = !checks.every(({ ok }) => ok) && !uncaptured &&
    [...gradeTrace(entries, cases[name], child, prompt, { committed, countFenced: true }), ...repoChecks].every(({ ok }) => ok);
  const graded = gradeStatus(checks, { infra: infra.length > 0, uncaptured, fenced });
  const status = missing.length && graded !== "infra" ? "incomplete" : graded;
  const reason = status === "incomplete" ? `child trace missing for ${missing.join(", ")}` :
    status === "unverifiable" ? (fenced ? "evaluator approval was only inside a code block, not an explicit verdict" :
      "fixture test output was redirected to a file and not captured") : undefined;
  return { name, caseVersion, grader: graderVersion, setup, forced, status, checks,
    notes: [...infra, ...notes, ...missing.map((runId) => `child ${runId} trace missing or unreadable`), ...cutTraceNotes(dir)],
    usage: summarizeUsage(traces), roles, reason };
}

// grade.json is the latest grade; keep each grader's result so a regrade does not erase history.
function writeGrade(dir, result) {
  writeFileSync(join(dir, "grade.json"), JSON.stringify(result, null, 2));
  mkdirSync(join(dir, "grades"), { recursive: true });
  writeFileSync(join(dir, "grades", `${graderVersion}.json`), JSON.stringify(result, null, 2));
  return result;
}

function saveGrade(dir) {
  return writeGrade(dir, gradeRun(dir));
}

// The parent trace and every child trace under the run's parent/ tree, as paths relative to the run folder.
function traceFiles(dir) {
  const files = existsSync(join(dir, "parent.jsonl")) ? ["parent.jsonl"] : [];
  const walk = (folder) => {
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".jsonl")) files.push(path);
    }
  };
  if (existsSync(join(dir, "parent"))) walk("parent");
  return files;
}

// readEntries drops a half-written last line; say so, because that line may hold the last usage record.
function cutTraceNotes(dir) {
  return traceFiles(dir).filter((file) => {
    const last = readFileSync(join(dir, file), "utf8").trimEnd().split("\n").at(-1);
    try { JSON.parse(last); return false; } catch { return last !== ""; }
  }).map((file) => `${file} ended mid-line; its last entry was dropped`);
}

// A run whose trace cannot be graded, such as one killed before it wrote a session, still counts as a non-pass.
// A harness fault is saved as `infra`, so it is excluded from the pass rate like a provider failure.
export function saveIncomplete(dir, reason, status = "incomplete") {
  const { name, caseVersion, setup, forced = false } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  // Keep whatever spend the parent and its children recorded, including children still running, so a failed run does not look free.
  const traces = [];
  const sessions = new Set();
  for (const file of traceFiles(dir)) {
    try {
      const trace = readEntries(join(dir, file));
      const id = trace.some((entry) => entry.id && entry.type !== "session") ? traceKey(trace) : file;
      if (!sessions.has(id)) { sessions.add(id); traces.push(trace); }
    } catch { /* An unreadable trace adds no spend. */ }
  }
  return writeGrade(dir, { name, caseVersion, grader: graderVersion, setup, forced, status, checks: [],
    notes: cutTraceNotes(dir), usage: summarizeUsage(traces), reason });
}

export function saveGradeOrIncomplete(dir) {
  try {
    return saveGrade(dir);
  } catch (error) {
    return saveIncomplete(dir, `cannot grade: ${error.message.split("\n")[0]}`);
  }
}

// Runs are comparable only with the same case, pi and pi-subagents versions, and agent config.
function groupLabel({ name, caseVersion, grader, setup, forced, dir }) {
  if (!caseVersion && !setup) return name;
  // Older runs have only the commit; newer ones group by the agent directories' committed tree.
  const config = setup?.config ? `${setup.config.tree ? `tree ${setup.config.tree.slice(0, 7)}` : setup.config.commit.slice(0, 7)}` +
    `${setup.config.dirty ? `+${setup.config.dirty.slice(0, 6)}` : ""}` : `? (${basename(dir ?? "")}, not comparable)`;
  // A forced skill load tests follow-through, not discovery, so it is a different experiment.
  return `${name} (case ${caseVersion?.slice(0, 7) ?? "?"}, pi ${setup?.pi ?? "?"}, subagents ${setup?.subagents ?? "?"}, config ${config}${grader ? `, grader ${grader.slice(0, 7)}` : ""}${forced ? ", forced skill" : ""})`;
}

function addUsage(into, usage) {
  for (const [model, used] of Object.entries(usage)) {
    const sum = into[model] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
    for (const key of Object.keys(sum)) sum[key] += used[key] ?? 0;
  }
}

export function summarizeRuns(results) {
  const summary = {};
  for (const result of results) {
    const { checks, usage } = result;
    const total = summary[groupLabel(result)] ??= { runs: 0, perfect: 0, infra: 0, unverifiable: 0, incomplete: 0, checks: {}, usage: {}, excludedUsage: {} };
    // Infra and unverifiable runs say nothing about the config, so they leave the pass rate; their spend is still reported.
    if (result.status === "infra" || result.status === "unverifiable") {
      total[result.status]++;
      addUsage(total.excludedUsage, usage);
      continue;
    }
    total.runs++;
    // An incomplete run counts as a non-pass, so its spend belongs in the per-run mean.
    addUsage(total.usage, usage);
    if (result.status === "incomplete") {
      total.incomplete++;
      continue;
    }
    if (checks.every(({ ok }) => ok)) total.perfect++;
    for (const { name: check, ok } of checks) total.checks[check] = (total.checks[check] ?? 0) + Number(ok);
  }
  for (const total of Object.values(summary)) {
    for (const sum of Object.values(total.usage)) for (const key of Object.keys(sum)) sum[key] = Math.round(sum[key] / total.runs);
  }
  return summary;
}

// Wilson score interval: honest bounds for a pass rate from a handful of runs.
function wilson(passed, runs, z = 1.96) {
  if (!runs) return "n/a";
  const p = passed / runs;
  const center = p + z * z / (2 * runs);
  const margin = z * Math.sqrt(p * (1 - p) / runs + z * z / (4 * runs * runs));
  const scale = 1 + z * z / runs;
  return `${Math.round(100 * (center - margin) / scale)}-${Math.round(100 * (center + margin) / scale)}%`;
}

function costOf(used, price) {
  return used.input * price.input + used.cacheRead * price.cacheRead + used.output * price.output;
}

export function formatSummary(results, prices = {}) {
  const lines = [];
  for (const [label, { runs, perfect, infra, unverifiable, incomplete, checks, usage, excludedUsage }] of Object.entries(summarizeRuns(results))) {
    const excluded = [["infra", infra], ["unverifiable", unverifiable]].filter(([, count]) => count)
      .map(([kind, count]) => `${count} ${kind} run${count === 1 ? "" : "s"} excluded`);
    if (incomplete) excluded.push(`${incomplete} incomplete run${incomplete === 1 ? "" : "s"} counted as not passing`);
    lines.push(`${label}: ${perfect}/${runs} runs passed every check (95% CI ${wilson(perfect, runs)})` +
      (excluded.length ? `; ${excluded.join("; ")}` : ""));
    // Excluding infra and unverifiable runs can flatter a setup that hits more of them; show the pessimistic rate too.
    if (infra + unverifiable) {
      lines.push(`  counting the ${infra + unverifiable} excluded runs as not passing: ${perfect}/${runs + infra + unverifiable} ` +
        `(95% CI ${wilson(perfect, runs + infra + unverifiable)})`);
    }
    if (runs < 5) lines.push(`  too few to compare: ${runs} graded run${runs === 1 ? "" : "s"}; use at least 5 per setup`);
    for (const [check, passed] of Object.entries(checks)) lines.push(`  ${passed}/${runs}  ${check}`);
    for (const [model, used] of Object.entries(usage)) {
      const hit = used.input + used.cacheRead ? Math.round(100 * used.cacheRead / (used.input + used.cacheRead)) : 0;
      const price = prices[model];
      const cost = price && costOf(used, price);
      lines.push(`  mean ${model}: ${used.calls} calls, ${used.input} new input, ${used.cacheRead} cached input (${hit}% cache hit), ` +
        `${used.output} output${price ? `, est $${cost.toPrecision(2)} per run${price.flatRate ? " (flat-rate, API-equivalent)" : ""}` : ""}`);
    }
    // Excluded runs still cost money, so the totals spread their spend over every attempted run.
    const attempted = runs + infra + unverifiable;
    const models = [...new Set([...Object.keys(usage), ...Object.keys(excludedUsage)])];
    const priced = models.filter((model) => prices[model]);
    if (priced.length) {
      const groupCost = (model) => (usage[model] ? costOf(usage[model], prices[model]) * runs : 0) +
        (excludedUsage[model] ? costOf(excludedUsage[model], prices[model]) : 0);
      // Flat-rate subscription models are priced at their API list price to compare setups; that part is not billed.
      const spend = (flatRate) => priced.filter((model) => Boolean(prices[model].flatRate) === flatRate)
        .reduce((sum, model) => sum + groupCost(model), 0);
      const paid = spend(false) / attempted;
      const flat = spend(true) / attempted;
      const perRun = paid + flat;
      const unpriced = models.filter((model) => !prices[model]);
      const counted = infra + unverifiable;
      lines.push(`  est ${unpriced.length ? "partial " : ""}total $${perRun.toPrecision(2)} per run, ` +
        `${perfect ? `$${(perRun * attempted / perfect).toPrecision(2)}` : "n/a"} per passing run` +
        `${counted ? `, counting ${counted} excluded run${counted === 1 ? "" : "s"}` : ""}` +
        ` (paid $${paid.toPrecision(2)}, flat-rate API-equivalent $${flat.toPrecision(2)}` +
        `${unpriced.length ? `; unpriced: ${unpriced.join(", ")}` : ""})`);
    }
    for (const [model, used] of Object.entries(excludedUsage)) {
      const price = prices[model];
      const cost = price && costOf(used, price);
      lines.push(`  excluded spend (not in pass rate): ${model} ${used.calls} calls, ${used.input} new input, ` +
        `${used.cacheRead} cached input, ${used.output} output${price ? `, est $${cost.toPrecision(2)} total` : ""}`);
    }
    for (const result of results.filter((result) => groupLabel(result) === label)) {
      lines.push(`  ${result.status.padEnd(5)} ${result.dir}${result.reason ? `: ${result.reason}` : ""}`);
      const roles = Object.entries(result.roles ?? {});
      if (roles.length) lines.push(`    models: ${roles.map(([role, used]) => `${role} ${used.join(", ")}`).join("; ")}`);
      for (const note of result.notes ?? []) lines.push(`    note: ${note}`);
    }
  }
  return lines;
}

function loadResult(target) {
  const dir = resolve(target);
  if (!existsSync(join(dir, "run.json"))) return { skip: "no run.json" };
  // A saved grade is the result at run time; later edits to the folder cannot change it. It may exist without a trace (incomplete).
  const saved = join(dir, "grade.json");
  let result;
  try {
    // Without a saved grade the run is still going or was cut off; grading it now would count a partial trace.
    if (!existsSync(saved)) {
      if (!existsSync(join(dir, "parent.jsonl"))) return { skip: "no parent.jsonl" };
      return { skip: "no grade.json (still running or interrupted; run grade on it to include it)" };
    }
    result = JSON.parse(readFileSync(saved, "utf8"));
  } catch (error) {
    return { skip: `cannot grade: ${error.message.split("\n")[0]}` };
  }
  result.status ??= result.checks.every(({ ok }) => ok) ? "pass" : "fail";
  return { ...result, dir };
}

function printGrade({ status, checks, notes, usage, reason }) {
  for (const note of notes) console.log(`NOTE  ${note}`);
  for (const kind of ["outcome", "process"]) {
    console.log(`${kind === "outcome" ? "Outcome" : "Process"} checks:`);
    for (const { name, ok } of checks.filter((check) => check.kind === kind)) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  }
  for (const [model, used] of Object.entries(usage)) {
    console.log(`USAGE ${model}: ${used.calls} calls, ${used.input} new input, ${used.cacheRead} cached input, ${used.output} output`);
  }
  if (reason) console.log(`REASON ${reason}`);
  console.log(`STATUS ${status}`);
  if (status !== "pass") process.exitCode = 1;
}

async function main([command, target, option]) {
  if (command === "prepare" || command === "run" || command === "run-rpc") {
    if (option && option !== "--force-skill") throw new Error(`Unknown option: ${option}`);
    if (command === "run" && !process.stdin.isTTY) throw new Error("Run this case from an interactive terminal.");
    const dir = prepare(target, { forced: option === "--force-skill", setup: command === "prepare" ? undefined : setupStamp() });
    const { prompt, forced } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
    console.log(`Run directory: ${dir}`);
    console.log(`Grade: node ${import.meta.filename} grade ${dir}`);
    if (command === "run-rpc") {
      const { runRpc } = await import("./autopilot-rpc.mjs");
      // An interrupted run would otherwise leave no grade and drop out of the summary.
      const interrupted = (signal) => {
        printGrade(saveIncomplete(dir, `interrupted by ${signal}`));
        process.exit(130);
      };
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, interrupted);
      let harnessError;
      try {
        await runRpc(dir, process.env.PI_AUTOPILOT_TIMEOUT_MS ? { timeoutMs: Number(process.env.PI_AUTOPILOT_TIMEOUT_MS) } : {});
      } catch (error) {
        // A failed RPC command or unreadable event is the harness's fault, not the agent's.
        if (!error.harness && !error.timeout) throw error;
        harnessError = error;
      } finally {
        for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(signal, interrupted);
        printGrade(harnessError?.timeout ? saveIncomplete(dir, harnessError.message) :
          harnessError ? saveIncomplete(dir, `harness error: ${harnessError.message.split("\n")[0]}`, "infra") : saveGradeOrIncomplete(dir));
      }
    }
    if (command === "run") {
      try {
        const terminal = openSync("/dev/tty", "r+");
        let result;
        // Ctrl-C reaches pi and this process alike; pi handles it, so ignore it here and still grade when pi exits.
        const ignore = () => {};
        for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, ignore);
        try {
          result = spawnSync("pi", ["--session", join(dir, "parent.jsonl"),
            forced ? `/skill:autopilot ${prompt}` : prompt], { cwd: join(dir, "repo"), stdio: [terminal, terminal, terminal] });
        } finally {
          closeSync(terminal);
          for (const signal of ["SIGINT", "SIGTERM"]) process.off(signal, ignore);
        }
        if (result.error) {
          // pi never started, so there is nothing of the agent's to grade.
          printGrade(saveIncomplete(dir, `harness error: ${result.error.message}`, "infra"));
          throw result.error;
        }
        printGrade(saveGradeOrIncomplete(dir));
        if (result.status !== 0) throw new Error(`Pi exited with ${result.status ?? result.signal}`);
      } catch (error) {
        if (!existsSync(join(dir, "grade.json"))) printGrade(saveGradeOrIncomplete(dir));
        throw error;
      }
    }
  } else if (command === "grade" && target && !option) {
    printGrade(saveGrade(target));
  } else if (command === "summary" && target) {
    const results = [];
    let skipped = 0;
    // A folder listed twice, or by two paths, counts once.
    const dirs = [...new Map(process.argv.slice(3).map((dir) => {
      try { return [realpathSync(dir), dir]; } catch { return [dir, dir]; }
    })).values()];
    for (const dir of dirs) {
      const result = loadResult(dir);
      if (result.skip) { skipped++; console.log(`SKIP ${dir}: ${result.skip}`); }
      else results.push(result);
    }
    if (skipped) console.log(skipped === 1 ? "1 skipped folder is in no pass rate below" : `${skipped} skipped folders are in no pass rate below`);
    const priceFile = process.env.PI_AUTOPILOT_PRICES || fileURLToPath(new URL("./autopilot-prices.json", import.meta.url));
    const priceText = readFileSync(priceFile, "utf8");
    // Prices are applied now, not when the run was graded, so every run is priced from the same file.
    console.log(`prices: ${priceFile} (${hash(priceText)})`);
    const prices = Object.fromEntries(Object.entries(JSON.parse(priceText)).filter(([key]) => !key.startsWith("_")));
    for (const line of formatSummary(results, prices)) console.log(line);
  } else {
    throw new Error("Usage: autopilot-harness.mjs run|run-rpc|prepare bug|feature|plan-only [--force-skill], grade RUN_DIR, or summary RUN_DIR...");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
