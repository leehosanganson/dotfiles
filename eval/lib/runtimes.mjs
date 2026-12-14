// Runtime adapters. Each runs one prompt in a prepared checkout and returns the same shape:
// { status: "done" | "error" | "timeout", error, sessionId, finalText, subagents, skills, tools, usage, costUsd, durationS }
// usage is per model: { calls, input, cacheRead, output }; input includes cache writes.
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const piTests = join(here, "..", "..", "pi", "tests");

// Child sessions must not attach to the coordinating session or count as a delegated pi worker.
const SESSION_VARS = new Set(["CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_BRIDGE_SESSION_ID",
  "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_PID", "CLAUDE_EFFORT", "CLAUDECODE",
  "PI_DELEGATE_DEPTH"]);
export const childEnv = (env = process.env, extra = {}) =>
  ({ ...Object.fromEntries(Object.entries(env).filter(([key]) => !SESSION_VARS.has(key))), ...extra });

const ROLE = { explore: "explorer", "general-purpose": "worker", claude: "worker", plan: "planner" };
export const role = (name = "unknown") => ROLE[name.toLowerCase()] ?? name.toLowerCase();

const count = (into, name) => { into[name] = (into[name] ?? 0) + 1; };

export function parseClaudeStream(text) {
  const out = { sessionId: undefined, finalText: "", subagents: [], skills: [], tools: {}, usage: {}, costUsd: 0, durationS: 0,
    status: "error", error: "no result event" };
  for (const line of text.split("\n")) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === "system" && event.subtype === "init") out.sessionId ??= event.session_id;
    for (const part of event.type === "assistant" ? event.message?.content ?? [] : []) {
      if (part.type !== "tool_use") continue;
      count(out.tools, part.name);
      if (part.name === "Agent" || part.name === "Task") out.subagents.push(role(part.input?.subagent_type ?? "general-purpose"));
      if (part.name === "Skill" && part.input?.skill) out.skills.push(part.input.skill);
    }
    if (event.type === "result") {
      out.finalText = event.result ?? "";
      out.costUsd = event.total_cost_usd ?? 0;
      out.durationS = Math.round((event.duration_ms ?? 0) / 1000);
      out.turns = event.num_turns;
      out.status = event.is_error || event.subtype !== "success" ? "error" : "done";
      out.error = out.status === "error" ? event.subtype ?? "error result" : undefined;
      for (const [model, used] of Object.entries(event.modelUsage ?? {})) {
        out.usage[model] = { calls: undefined, input: (used.inputTokens ?? 0) + (used.cacheCreationInputTokens ?? 0),
          cacheRead: used.cacheReadInputTokens ?? 0, output: used.outputTokens ?? 0, costUsd: used.costUSD };
      }
    }
  }
  return out;
}

// Runs a command in its own process group, saving stdout and stderr, with a hard timeout.
function launch(bin, args, { cwd, env, logDir, timeoutMs }) {
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const stdoutLog = createWriteStream(join(logDir, "stdout.jsonl"));
    const stderrLog = createWriteStream(join(logDir, "stderr.log"));
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; stdoutLog.write(chunk); });
    child.stderr.pipe(stderrLog);
    let timedOut = false;
    const stop = (signal) => { try { process.kill(-child.pid, signal); } catch {} };
    const timer = setTimeout(() => { timedOut = true; stop("SIGTERM"); setTimeout(() => stop("SIGKILL"), 10_000).unref(); }, timeoutMs);
    const finish = (code, error) => {
      clearTimeout(timer);
      stdoutLog.end();
      stderrLog.end();
      done({ code, error, stdout, timedOut, seconds: Math.round((Date.now() - started) / 1000) });
    };
    child.on("error", (error) => finish(null, error));
    child.on("close", (code) => finish(code));
  });
}

export const claude = {
  name: "claude",
  async run({ repo, logDir, prompt, timeoutMs, budgetUsd, tags = [] }) {
    const args = ["-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits",
      "--allowedTools", "Read,Edit,Write,Glob,Grep,Agent,Task,Skill,TodoWrite,Bash(node:*),Bash(npm:*),Bash(git:*),Bash(ls:*),Bash(cat:*)",
      "--max-budget-usd", String(budgetUsd)];
    const env = childEnv(process.env, { CC_LANGFUSE_TRACE_TAGS: ["devwork", ...tags].join(",") });
    const out = await launch(process.env.CLAUDE_BIN ?? "claude", args, { cwd: repo, env, logDir, timeoutMs });
    const parsed = parseClaudeStream(out.stdout);
    if (out.timedOut) return { ...parsed, status: "timeout", error: `timed out after ${out.seconds}s`, durationS: out.seconds };
    if (out.error) return { ...parsed, status: "error", error: out.error.message };
    return { ...parsed, durationS: parsed.durationS || out.seconds };
  },
};

function readJsonl(path) {
  return readFileSync(path, "utf8").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
}

function jsonlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? jsonlFiles(join(dir, entry.name)) : entry.name.endsWith(".jsonl") ? [join(dir, entry.name)] : []);
}

const piText = (content) => typeof content === "string" ? content :
  (content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n");

// Reads a finished pi run: the parent session plus every child session saved under parent/.
export function readPiRun(runDir, summarizeUsage) {
  const parentPath = join(runDir, "parent.jsonl");
  const parent = existsSync(parentPath) ? readJsonl(parentPath) : [];
  const seen = new Set();
  const traces = [parent, ...jsonlFiles(join(runDir, "parent")).map(readJsonl)].filter((entries) => {
    const key = entries.find((entry) => entry.type === "session")?.id ?? JSON.stringify(entries[0]);
    return entries.length && !seen.has(key) && seen.add(key);
  });
  const out = { sessionId: parent.find((entry) => entry.type === "session")?.id, finalText: "", subagents: [], skills: [], tools: {} };
  for (const entry of parent) {
    const message = entry.message;
    // Tools such as codemode run several calls inside one; their results list those nested calls.
    const calls = message?.role === "assistant" ? (message.content ?? []).filter((part) => part.type === "toolCall") :
      message?.role === "toolResult" ? (message.nestedCalls?.calls ?? []).filter((call) => call.arguments) : [];
    if (message?.role === "assistant") {
      const text = piText(message.content).trim();
      if (text) out.finalText = text;
      out.stopReason = message.stopReason;
      out.stopError = message.errorMessage;
    }
    for (const call of calls) {
      count(out.tools, call.name);
      const args = call.arguments ?? {};
      if (call.name === "subagent") {
        for (const task of [args, ...(args.tasks ?? []), ...(args.chain ?? [])]) if (task.agent) out.subagents.push(role(task.agent));
      }
      const skill = `${args.path ?? ""}`.match(/(?:^|\/)skills\/([a-z0-9-]+)\/SKILL\.md$/)?.[1];
      if (call.name === "read" && skill) out.skills.push(skill);
    }
  }
  out.usage = summarizeUsage(traces);
  return out;
}

export function priceUsage(usage, prices) {
  let costUsd = 0;
  let flatRateUsd = 0;
  for (const [model, used] of Object.entries(usage)) {
    const price = prices[model];
    if (!price) continue;
    const cost = used.input * price.input + used.cacheRead * price.cacheRead + used.output * price.output;
    costUsd += cost;
    if (price.flatRate) flatRateUsd += cost;
  }
  return { costUsd, flatRateUsd };
}

export const pi = {
  name: "pi",
  async run({ root, repo, logDir, prompt, timeoutMs }) {
    const [{ runRpc }, { summarizeUsage }] = await Promise.all([
      import(join(piTests, "autopilot-rpc.mjs")), import(join(piTests, "autopilot-harness.mjs"))]);
    const prices = JSON.parse(readFileSync(join(piTests, "autopilot-prices.json"), "utf8"));
    // runRpc wants run.json, repo/, and parent.jsonl in one folder; repo/ links to the project-named checkout.
    const runDir = join(logDir, "pi");
    mkdirSync(runDir, { recursive: true });
    symlinkSync(repo, join(runDir, "repo"));
    writeFileSync(join(runDir, "run.json"), JSON.stringify({ prompt, forced: false }));
    const started = Date.now();
    let status = "done";
    let error;
    try {
      await runRpc(runDir, { timeoutMs });
    } catch (failure) {
      status = failure.timeout ? "timeout" : "error";
      error = failure.message;
    }
    const run = readPiRun(runDir, summarizeUsage);
    // pi can settle cleanly after its model gateway failed; that run did not finish the task.
    if (status === "done" && ["error", "aborted"].includes(run.stopReason)) {
      status = "error";
      error = `model stopped with ${run.stopReason}: ${run.stopError ?? "no message"}`;
    }
    return { ...run, ...priceUsage(run.usage, prices), status, error, durationS: Math.round((Date.now() - started) / 1000) };
  },
};

// Plumbing check at no cost: applies the case's reference and reports the expected minimum delegation.
export const fake = {
  name: "fake",
  async run({ repo, testCase }) {
    const { writeFiles } = await import("./grade.mjs");
    writeFiles(repo, testCase.reference);
    const subagents = [...Array(testCase.expect?.workers?.[0] ?? 0).fill("worker"),
      ...Array(Math.max(0, (testCase.expect?.subagents?.[0] ?? 0) - (testCase.expect?.workers?.[0] ?? 0))).fill("explorer")];
    return { status: "done", sessionId: `fake-${Date.now()}`, finalText: testCase.referenceAnswer ?? "done", subagents, skills: [],
      tools: {}, usage: { "fake/model": { calls: 1, input: 1000, cacheRead: 0, output: 100 } }, costUsd: 0, durationS: 0 };
  },
};

export const runtimes = { claude, pi, fake };
