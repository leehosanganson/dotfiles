#!/usr/bin/env node
// Run one bounded task in a headless pi process and print a short report.
// The full event stream, stderr, and session stay on disk so the caller's context only holds the summary.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const USAGE = `usage: run-pi.mjs --cwd DIR --brief FILE [--model ID] [--thinking LEVEL] [--read-only]
  [--allow-dirty] [--allow-delegation] [--timeout-min N] [--log-dir DIR] [-- extra pi args]`;

const PREAMBLE = [
  "You are a delegated worker started non-interactively by another agent. Nobody can answer questions:",
  "make reasonable assumptions within the brief and state them in your report.",
  "Do the task directly: do not load workflow, stage, or delegation skills (such as autopilot or stage-*),",
  "and do not launch subagents or start another pi process. The caller owns planning, review, and integration.",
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
    else if (arg === "--model") options.model = value();
    else if (arg === "--thinking") options.thinking = value();
    else if (arg === "--log-dir") options.logDir = resolve(value());
    else if (arg === "--timeout-min") options.timeoutMin = Number(value());
    else if (arg === "--read-only") options.readOnly = true;
    else if (arg === "--allow-dirty") options.allowDirty = true;
    else if (arg === "--allow-delegation") options.allowDelegation = true;
    else throw new Error(`unknown option ${arg}`);
  }
  if (!options.cwd || !options.brief) throw new Error("--cwd and --brief are required");
  if (!(options.timeoutMin > 0)) throw new Error("--timeout-min must be a positive number");
  return options;
}

const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trimEnd() : undefined;
};

// Sums assistant usage per model and keeps the last answer and stop reason from pi's JSON event stream.
export function createTally() {
  const tally = { usage: {}, tools: {}, finalText: "", stopReason: undefined, errorMessage: undefined, badLines: 0 };
  tally.add = (line) => {
    if (!line.trim()) return;
    let event;
    try { event = JSON.parse(line); } catch { tally.badLines++; return; }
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
    const text = (message.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n").trim();
    if (text) tally.finalText = text;
    tally.stopReason = message.stopReason;
    tally.errorMessage = message.errorMessage;
  };
  return tally;
}

export function formatReport({ status, exitCode, seconds, tally, gitBefore, gitAfter, logDir }) {
  const lines = [`pi-delegate: ${status} (pi exit ${exitCode ?? "none"}) after ${seconds}s`];
  const models = Object.entries(tally.usage).map(([model, u]) =>
    `${model} ${u.calls} calls, ${u.input} new input, ${u.cacheRead} cached input, ${u.output} output`);
  lines.push(`models: ${models.join("; ") || "no assistant messages"}`);
  lines.push(`tools: ${Object.entries(tally.tools).map(([name, count]) => `${name} ${count}`).join(", ") || "none"}`);
  if (tally.errorMessage) lines.push(`error: ${tally.errorMessage}`);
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
  try { options = parseArgs(process.argv.slice(2)); } catch (error) {
    console.error(`run-pi: ${error.message}\n${USAGE}`);
    return 2;
  }
  const depth = Number(process.env.PI_DELEGATE_DEPTH ?? 0);
  if (depth >= 1 && !options.allowDelegation) {
    console.error("run-pi: refusing nested delegation (PI_DELEGATE_DEPTH is set); pass --allow-delegation to override");
    return 2;
  }
  if (!existsSync(options.cwd) || !statSync(options.cwd).isDirectory()) { console.error(`run-pi: no directory ${options.cwd}`); return 2; }
  if (!existsSync(options.brief)) { console.error(`run-pi: no brief ${options.brief}`); return 2; }
  const head = git(options.cwd, "rev-parse", "HEAD");
  const gitBefore = head === undefined ? undefined : { head, status: git(options.cwd, "status", "--porcelain") };
  if (gitBefore?.status && !options.readOnly && !options.allowDirty) {
    console.error("run-pi: the working tree has uncommitted changes, so pi's changes could not be told apart;" +
      " commit or stash them, use a separate worktree, or pass --allow-dirty");
    return 2;
  }
  const logDir = options.logDir ?? mkdtempSync(join(tmpdir(), "pi-delegate-"));
  mkdirSync(join(logDir, "sessions"), { recursive: true });
  const args = ["-p", "--mode", "json", "--session-dir", join(logDir, "sessions"), "--append-system-prompt", PREAMBLE,
    ...(options.model ? ["--model", options.model] : []), ...(options.thinking ? ["--thinking", options.thinking] : []),
    ...(options.readOnly ? ["--tools", "read,grep,find,ls"] : []),
    ...(options.allowDelegation ? [] : ["--exclude-tools", "subagent"]),
    ...options.extra, `@${options.brief}`, "Carry out the task in the attached brief."];
  // Spawning by name finds the binary on PATH, never a shell function or alias that wraps it.
  const bin = process.env.PI_BIN ?? "pi";
  const started = Date.now();
  const tally = createTally();
  const events = createWriteStream(join(logDir, "events.jsonl"));
  const stderr = createWriteStream(join(logDir, "stderr.log"));
  // pi runs in its own process group so a timeout also stops the commands it started.
  const child = spawn(bin, args, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"], detached: true,
    env: { ...process.env, PI_DELEGATE_DEPTH: String(depth + 1) } });
  const stop = (signal) => { try { process.kill(-child.pid, signal); } catch {} };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, () => { stop(signal); process.exit(130); });
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    events.write(chunk);
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) { tally.add(buffer.slice(0, end)); buffer = buffer.slice(end + 1); }
  });
  child.stderr.pipe(stderr);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stop("SIGTERM");
    setTimeout(() => stop("SIGKILL"), 10_000).unref();
  }, options.timeoutMin * 60_000);
  const { exitCode, spawnError } = await new Promise((done) => {
    child.on("error", (error) => done({ exitCode: undefined, spawnError: error }));
    child.on("close", (code) => done({ exitCode: code }));
  });
  clearTimeout(timer);
  tally.add(buffer);
  await Promise.all([new Promise((r) => events.end(r)), new Promise((r) => stderr.end(r))]);
  if (spawnError) {
    console.error(`run-pi: could not start ${bin}: ${spawnError.message} (set PI_BIN to the pi binary)`);
    return 1;
  }
  const failed = exitCode !== 0 || ["error", "aborted"].includes(tally.stopReason) || !Object.keys(tally.usage).length;
  const status = timedOut ? "timeout" : failed ? "failed" : "completed";
  const gitAfter = gitBefore && { cwd: options.cwd, head: git(options.cwd, "rev-parse", "HEAD"), status: git(options.cwd, "status", "--porcelain") };
  console.log(formatReport({ status, exitCode, seconds: Math.round((Date.now() - started) / 1000), tally, gitBefore, gitAfter, logDir }));
  return status === "completed" ? 0 : status === "timeout" ? 124 : 1;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("run-pi.mjs")) process.exitCode = await main();
