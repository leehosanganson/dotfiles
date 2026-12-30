#!/usr/bin/env node
// Run one bounded task in a headless pi process and print a short report.
// The full event stream, stderr, and session stay on disk so the caller's context only holds the summary.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const USAGE = `usage: run-pi.mjs --cwd DIR --brief FILE [--model ID] [--thinking LEVEL] [--read-only]
  [--allow-dirty] [--allow-delegation] [--timeout-min N] [--log-dir DIR] [-- extra pi args]
       run-pi.mjs --resume-from LOG_DIR [options]   let pi pick up a run that stopped partway`;

const MAX_ATTEMPTS = 3;
// The service's check also stops ordinary work, and its own client tries again after a block. So pi continues the same
// session, unchanged, this many times. A job that is still blocked after that ends as refused.
const MAX_CONTINUES = 2;
const CONTINUE_WAIT_MS = Number(process.env.PI_DELEGATE_CONTINUE_WAIT_MS ?? 20_000);

const PREAMBLE = [
  "You are a delegated worker started non-interactively by another agent. Nobody can answer questions:",
  "make reasonable assumptions within the brief and state them in your report.",
  "Work as you normally would, including your own skills and subagents. Wait for every subagent to finish and check its work",
  "before your final report, because this process ends with it. The caller does the final review and integration.",
  "Stay inside the brief's scope and this working directory. Do not push, publish, open pull requests, or deploy;",
  "commit locally only if the brief asks.",
  "Finish with a short report: files changed, how you verified the change (commands and their results),",
  "assumptions, and anything left undone.",
].join(" ");

export function parseArgs(argv) {
  const options = { readOnly: false, allowDirty: false, allowDelegation: false, timeoutMin: 30, extra: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (argv[i + 1] === undefined) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === "--") { options.extra = argv.slice(i + 1); break; }
    else if (arg === "--cwd") options.cwd = resolve(value());
    else if (arg === "--brief") options.brief = resolve(value());
    else if (arg === "--resume-from") options.resumeFrom = resolve(value());
    else if (arg === "--model") options.model = value();
    else if (arg === "--thinking") options.thinking = value();
    else if (arg === "--log-dir") options.logDir = resolve(value());
    else if (arg === "--timeout-min") options.timeoutMin = Number(value());
    else if (arg === "--read-only") options.readOnly = true;
    else if (arg === "--allow-dirty") options.allowDirty = true;
    else if (arg === "--allow-delegation") options.allowDelegation = true;
    else throw new Error(`unknown option ${arg}`);
  }
  if (!options.resumeFrom && (!options.cwd || !options.brief)) throw new Error("--cwd and --brief are required");
  if (!(options.timeoutMin > 0)) throw new Error("--timeout-min must be a positive number");
  return options;
}

const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trimEnd() : undefined;
};

// The model service's safety check ends a run with this message and gives no reason. It is not an outage.
export const isRefusal = (tally) => tally.stopReason === "error" && /\brequest blocked\b/i.test(tally.errorMessage ?? "");

const NEXT = {
  completed: "run the acceptance check yourself before you accept the work",
  "not-started": "fix the cause named above and call again, or do the task another way; pi did no work",
  refused: "the model service kept refusing this task after pi continued it; do not resend or reword it for pi. Give the same brief to one of your own subagents, do it yourself, or drop it",
  timeout: "look at what was done, then let pi pick it up",
  stopped: "the caller stopped the run; look at what was done, then let pi pick it up or discard it",
  temporary: "a passing service fault; look at what was done, then let pi pick it up",
  quota: "pi's model has no quota left; use your own subagent, or wait for the reset",
  access: "pi's login or key was not accepted, so another call will fail too; use your own subagent and report the login problem",
  "cut-off": "pi stopped before it finished; look at what was done, then let pi pick it up",
  failed: "read the error and stderr.log; send a corrected brief once, or use your own subagent",
};
const EXIT = { completed: 0, failed: 1, "not-started": 2, refused: 3, timeout: 124, stopped: 130 };

// Names why a run failed, so the caller can choose without reading the logs.
function failureReason(tally, exitCode, error) {
  if (/insufficient_quota|usage_limit|quota/i.test(error)) return "quota";
  if (/\b(?:401|403)\b|unauthori[sz]ed|forbidden|invalid.{0,3}api.{0,3}key/i.test(error)) return "access";
  if (/overloaded|server_error|rate.?limit|too many requests|\b(?:429|50[0234])\b|connection error|other side closed|fetch failed|ECONN|ETIMEDOUT/i.test(error)) return "temporary";
  if (tally.stopReason === "error" || tally.stopReason === "aborted") return "model-error";
  if (exitCode !== 0) return "pi-exit";
  return Object.keys(tally.usage).length ? "cut-off" : "no-answer";
}

// A refused run already had its continues, so it is not resumed again. Quota and access faults need a fix first.
const canResume = (status, reason) => ["timeout", "stopped"].includes(status) || ["temporary", "cut-off"].includes(reason);

// Loads the earlier run's result.json, or returns the reason pi may not pick it up.
function loadPrevious(from, logDir) {
  let previous;
  try { previous = JSON.parse(readFileSync(join(from, "result.json"), "utf8")); } catch { return { problem: `no readable result.json in ${from}` }; }
  if (!previous.cwd || !previous.brief) return { problem: `the run in ${from} did not record its checkout and brief` };
  if (previous.status === "refused") return { problem: "the model service refused that run, so pi may not pick it up; use your own subagent" };
  if (!canResume(previous.status, previous.reason)) return { problem: `that run ended as ${previous.reason ?? previous.status}, so there is nothing for pi to pick up as is` };
  if ((previous.attempt ?? 1) >= MAX_ATTEMPTS) return { problem: `pi already had ${MAX_ATTEMPTS} attempts at this task; use your own subagent` };
  if (logDir === from) return { problem: "a resumed run needs a different --log-dir" };
  return { previous };
}

// Tells the new pi what the stopped run left in the checkout.
function resumeNote(previous, cwd) {
  const base = previous.firstHead ?? previous.headBefore;
  const block = (text) => `\n\`\`\`\n${text || "(none)"}\n\`\`\`\n`;
  return ["# Pick up unfinished work", "",
    `An earlier worker started this same brief in this checkout and stopped before the end (${previous.reason ?? previous.status}).`,
    "First look at what is already done: read the commits and changes below and compare them with the brief.",
    "Keep work that is correct, do not redo it, fix what is half done, and finish the rest. Then verify the whole brief, not only your part.",
    "", "Commits so far:", block(base && git(cwd, "log", "--oneline", `${base}..HEAD`)),
    "Uncommitted changes:", block(git(cwd, "status", "--porcelain")),
    "The earlier worker's last words (a claim to check, not a fact):", block((previous.finalText ?? "").slice(-3000))].join("\n");
}

// Every ending goes through here: one last line and, when there is a log folder, result.json.
function finish({ status, reason, logDir, ...details }) {
  const exitCode = EXIT[status];
  let next = NEXT[reason] ?? NEXT[status];
  if (logDir && canResume(status, reason)) {
    next += (details.attempt ?? 1) < MAX_ATTEMPTS ? `: run-pi.mjs --resume-from ${logDir}` :
      `. pi has had ${MAX_ATTEMPTS} attempts, so finish the rest with your own subagent instead`;
  }
  if (logDir) {
    try { writeFileSync(join(logDir, "result.json"), `${JSON.stringify({ status, reason, exitCode, next, logDir, ...details }, null, 2)}\n`); }
    catch (error) { console.error(`run-pi: could not save result.json: ${error.message}`); }
  }
  console.log(`outcome: ${status} (exit ${exitCode})${reason ? `, reason: ${reason}` : ""}\nnext (the caller decides): ${next}`);
  return exitCode;
}

function notStarted(message, logDir) {
  console.error(`run-pi: ${message}`);
  return finish({ status: "not-started", logDir, error: message.split("\n")[0] });
}

// Sums assistant usage per model and keeps the last answer and stop reason from pi's JSON event stream.
export function createTally() {
  const tally = { usage: {}, tools: {}, finalText: "", stopReason: undefined, errorMessage: undefined, blocks: [], continues: 0, badLines: 0 };
  tally.add = (line) => {
    if (!line.trim()) return;
    let event;
    try { event = JSON.parse(line); } catch { /* counted below */ }
    if (!event || typeof event !== "object") { tally.badLines++; return; }
    if (event.type === "tool_execution_start") {
      const name = event.toolName ?? event.tool?.name ?? "unknown";
      tally.tools[name] = (tally.tools[name] ?? 0) + 1;
    }
    const message = event.type === "message_end" && event.message;
    if (message?.role !== "assistant") return;
    const key = `${message.provider ?? "?"}/${message.model ?? "?"}`;
    const used = message.usage ?? {};
    const total = tally.usage[key] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
    total.calls++;
    total.input += (used.input ?? 0) + (used.cacheWrite ?? 0);
    total.cacheRead += used.cacheRead ?? 0;
    total.output += used.output ?? 0;
    const text = (Array.isArray(message.content) ? message.content : []).filter((part) => part.type === "text").map((part) => part.text).join("\n").trim();
    if (text) tally.finalText = text;
    tally.stopReason = message.stopReason;
    tally.errorMessage = message.errorMessage;
    tally.responseId = message.responseId;
    if (isRefusal(tally)) tally.blocks.push(message.responseId ?? "unknown");
  };
  return tally;
}

// pi's event stream leaves out what its subagents used; each one saves its own totals next to the session.
export function subagentUsage(sessions) {
  const dir = join(sessions, "subagent-artifacts");
  const usage = {};
  for (const name of existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith("_meta.json")) : []) {
    let meta;
    try { meta = JSON.parse(readFileSync(join(dir, name), "utf8")); } catch { continue; }
    const total = usage[`${meta.agent ?? "?"} on ${meta.model ?? "?"}`] ??= { calls: 0, input: 0, cacheRead: 0, output: 0 };
    total.calls += meta.usage?.turns ?? 0;
    total.input += (meta.usage?.input ?? 0) + (meta.usage?.cacheWrite ?? 0);
    total.cacheRead += meta.usage?.cacheRead ?? 0;
    total.output += meta.usage?.output ?? 0;
  }
  return usage;
}

export function formatReport({ status, exitCode, seconds, tally, error, gitBefore, gitAfter, logDir, subagents = {} }) {
  const lines = [`pi-delegate: ${status} (pi exit ${exitCode ?? "none"}) after ${seconds}s`];
  const describe = (usage) => Object.entries(usage).map(([model, u]) =>
    `${model} ${u.calls} calls, ${u.input} new input, ${u.cacheRead} cached input, ${u.output} output`);
  lines.push(`models: ${describe(tally.usage).join("; ") || "no assistant messages"}`);
  if (Object.keys(subagents).length) lines.push(`subagents: ${describe(subagents).join("; ")}`);
  lines.push(`tools: ${Object.entries(tally.tools).map(([name, count]) => `${name} ${count}`).join(", ") || "none"}`);
  if (error) lines.push(`error: ${error}`);
  if (tally.blocks.length) {
    lines.push(`blocks: the model service stopped ${tally.blocks.length} request(s); pi continued the session ${tally.continues} time(s)`);
    for (const id of tally.blocks) lines.push(`response id: ${id}`);
  }
  if (tally.badLines) lines.push(`warning: ${tally.badLines} unparsable event line(s)`);
  if (gitBefore) {
    const commits = gitAfter.head && gitAfter.head !== gitBefore.head ?
      git(gitAfter.cwd, "log", "--oneline", `${gitBefore.head}..${gitAfter.head}`) : "";
    lines.push(`git: ${commits ? `new commits:\n${commits.split("\n").map((c) => `  ${c}`).join("\n")}` : "no new commits"}`);
    lines.push(`git: ${gitAfter.status ? `uncommitted changes:\n${gitAfter.status.split("\n").map((s) => `  ${s}`).join("\n")}` : "working tree clean"}`);
  }
  lines.push(`logs: ${logDir} (events.jsonl, stderr.log, sessions/)`);
  lines.push("--- final answer (a claim to verify, not evidence) ---", tally.finalText || "(none)");
  return lines.join("\n");
}

async function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); } catch (error) { return notStarted(`${error.message}\n${USAGE}`); }
  let previous;
  if (options.resumeFrom) {
    const loaded = loadPrevious(options.resumeFrom, options.logDir);
    if (loaded.problem) return notStarted(loaded.problem);
    previous = loaded.previous;
    options.cwd ??= previous.cwd;
    options.brief ??= previous.brief;
    options.model ??= previous.model;
    options.thinking ??= previous.thinking;
    options.readOnly ||= previous.readOnly;
    options.allowDirty = true; // the partial work is the point of a resume
  }
  const depth = Number(process.env.PI_DELEGATE_DEPTH ?? 0);
  if (depth >= 1 && !options.allowDelegation) {
    return notStarted("refusing nested delegation (PI_DELEGATE_DEPTH is set); pass --allow-delegation to override");
  }
  if (!existsSync(options.cwd) || !statSync(options.cwd).isDirectory()) return notStarted(`no directory ${options.cwd}`);
  if (!existsSync(options.brief)) return notStarted(`no brief ${options.brief}`);
  const head = git(options.cwd, "rev-parse", "HEAD");
  const gitBefore = head === undefined ? undefined : { head, status: git(options.cwd, "status", "--porcelain") };
  if (gitBefore?.status && !options.readOnly && !options.allowDirty) {
    return notStarted("the working tree has uncommitted changes, so pi's changes could not be told apart;" +
      " commit or stash them, use a separate worktree, or pass --allow-dirty");
  }
  const logDir = options.logDir ?? mkdtempSync(join(tmpdir(), "pi-delegate-"));
  mkdirSync(join(logDir, "sessions"), { recursive: true });
  const note = previous && join(logDir, "resume.md");
  if (note) writeFileSync(note, resumeNote(previous, options.cwd));
  const flags = ["-p", "--mode", "json", "--session-dir", join(logDir, "sessions"), "--append-system-prompt", PREAMBLE,
    ...(options.model ? ["--model", options.model] : []), ...(options.thinking ? ["--thinking", options.thinking] : []),
    ...(options.readOnly ? ["--tools", "read,grep,find,ls"] : []),
    ...options.extra];
  const firstArgs = [...flags, `@${options.brief}`, ...(note ? [`@${note}`] : []),
    note ? "Pick up the task in the attached brief; the second file says what is already done." : "Carry out the task in the attached brief."];
  // Spawning by name finds the binary on PATH, never a shell function or alias that wraps it.
  const bin = process.env.PI_BIN ?? "pi";
  const started = Date.now();
  const tally = createTally();
  const events = createWriteStream(join(logDir, "events.jsonl"));
  const stderr = createWriteStream(join(logDir, "stderr.log"));
  let child;
  const signalGroup = (signal) => { if (child?.pid) try { process.kill(-child.pid, signal); } catch {} };
  let ended; // "timeout" or "stopped" when this script ended the run
  let wake; // cuts the wait before a continue short
  const end = (cause) => {
    if (ended) return;
    ended = cause;
    wake?.();
    signalGroup("SIGTERM");
    setTimeout(() => signalGroup("SIGKILL"), 10_000).unref();
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => end("stopped"));
  const timer = setTimeout(() => end("timeout"), options.timeoutMin * 60_000); // covers the continues too

  const runPi = async (args) => {
    // pi runs in its own process group so a stop also reaches the commands it started.
    const current = child = spawn(bin, args, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"], detached: true,
      env: { ...process.env, PI_DELEGATE_DEPTH: String(depth + 1) } });
    let buffer = "";
    current.stdout.setEncoding("utf8");
    current.stdout.on("data", (chunk) => {
      events.write(chunk);
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) { tally.add(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); }
    });
    current.stderr.on("data", (chunk) => stderr.write(chunk));
    const result = await new Promise((done) => {
      current.on("error", (error) => done({ exitCode: undefined, spawnError: error }));
      current.on("close", (code) => done({ exitCode: code }));
      // A command pi left running holds the output pipes open, so "close" may never come: allow a short drain, then stop it.
      current.on("exit", (code) => {
        setTimeout(() => {
          if (child !== current) return;
          signalGroup("SIGTERM");
          setTimeout(() => {
            if (child !== current) return;
            signalGroup("SIGKILL"); current.stdout.destroy(); current.stderr.destroy(); done({ exitCode: code });
          }, 2_000);
        }, 3_000).unref();
      });
    });
    signalGroup("SIGTERM"); // background commands pi left behind, such as queued tests
    child = undefined;
    tally.add(buffer);
    return result;
  };

  let { exitCode, spawnError } = await runPi(firstArgs);
  while (!ended && !spawnError && isRefusal(tally) && tally.continues < MAX_CONTINUES) {
    const session = readdirSync(join(logDir, "sessions")).filter((name) => name.endsWith(".jsonl")).sort().at(-1);
    if (!session) break;
    let pause;
    await new Promise((done) => { wake = done; pause = setTimeout(done, CONTINUE_WAIT_MS); });
    clearTimeout(pause);
    if (ended) break;
    tally.continues++;
    tally.stopReason = tally.errorMessage = tally.responseId = undefined;
    ({ exitCode, spawnError } = await runPi([...flags, "--session", join(logDir, "sessions", session), "Continue the task from where you stopped."]));
  }
  clearTimeout(timer);
  await Promise.all([new Promise((r) => events.end(r)), new Promise((r) => stderr.end(r))]);
  if (spawnError) return notStarted(`could not start ${bin}: ${spawnError.message} (set PI_BIN to the pi binary)`, logDir);
  const status = ended ?? (isRefusal(tally) ? "refused" : exitCode === 0 && tally.stopReason === "stop" ? "completed" : "failed");
  // pi can fail before its first event; its last stderr lines are then the only explanation.
  const error = tally.errorMessage ?? (status === "failed" ? readFileSync(join(logDir, "stderr.log"), "utf8").trim().slice(-400) : "");
  const gitAfter = gitBefore && { cwd: options.cwd, head: git(options.cwd, "rev-parse", "HEAD"), status: git(options.cwd, "status", "--porcelain") };
  const changed = gitBefore && (gitAfter.head !== gitBefore.head || gitAfter.status !== gitBefore.status);
  const seconds = Math.round((Date.now() - started) / 1000);
  const subagents = subagentUsage(join(logDir, "sessions"));
  console.log(formatReport({ status, exitCode, seconds, tally, error, gitBefore, gitAfter, logDir, subagents }));
  return finish({ status, reason: status === "failed" ? failureReason(tally, exitCode, error) : undefined, logDir, error: error || undefined,
    responseId: tally.responseId, piExitCode: exitCode, seconds, changed, attempt: (previous?.attempt ?? 0) + 1,
    cwd: options.cwd, brief: options.brief, model: options.model, thinking: options.thinking, readOnly: options.readOnly,
    firstHead: previous?.firstHead ?? gitBefore?.head, headBefore: gitBefore?.head, headAfter: gitAfter?.head,
    blocks: tally.blocks, continues: tally.continues, usage: tally.usage, subagents, finalText: tally.finalText });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("run-pi.mjs")) {
  try { process.exitCode = await main(); } catch (error) {
    console.error(error);
    process.exitCode = finish({ status: "failed", reason: "script-error", error: String(error) });
  }
}
