import { spawn } from "node:child_process";
import { createWriteStream, readFileSync } from "node:fs";
import { join } from "node:path";

// pi may be mid-append when an event arrives; a half-written last line is not a harness error.
function completeEntries(text) {
  const lines = text.trim().split("\n");
  return lines.flatMap((line, index) => {
    try {
      return [JSON.parse(line)];
    } catch (error) {
      if (index === lines.length - 1) return [];
      throw error;
    }
  });
}

export function pendingRuns(entries) {
  const pending = new Set();
  for (const entry of entries) {
    const message = entry.message;
    if (message?.role === "toolResult" && message.toolName === "subagent" && !message.isError && message.details?.asyncId) {
      pending.add(message.details.asyncId);
    }
    if (entry.customType === "subagent-notify") for (const run of entry.details?.runs ?? []) pending.delete(run.runId);
  }
  return pending;
}

// RPC settling is not final while the subagent extension owns background work.
export async function runRpc(dir, { timeoutMs = 600_000 } = {}) {
  const { prompt, forced } = JSON.parse(readFileSync(join(dir, "run.json"), "utf8"));
  const events = createWriteStream(join(dir, "events.jsonl"));
  const errors = createWriteStream(join(dir, "stderr.log"));
  const child = spawn("pi", ["--mode", "rpc", "--session", join(dir, "parent.jsonl")], {
    cwd: join(dir, "repo"), stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr.pipe(errors);
  // If the harness exits early (for example on a signal), do not leave pi running on its own.
  const stopChild = () => child.kill("SIGTERM");
  process.once("exit", stopChild);
  let buffer = "";
  let failure;
  const deadline = setTimeout(() => {
    failure = Object.assign(new Error(`timed out after ${timeoutMs}ms`), { timeout: true });
    child.kill("SIGTERM");
  }, timeoutMs);
  child.stdout.on("data", (data) => {
    events.write(data);
    buffer += data.toString();
    let end;
    while ((end = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try {
        const event = JSON.parse(line);
        if (event.type === "response" && event.success === false) {
          failure = Object.assign(new Error(event.error ?? "RPC command failed"), { harness: true });
          child.stdin.end();
        }
        if (event.type === "agent_settled" && pendingRuns(completeEntries(readFileSync(join(dir, "parent.jsonl"), "utf8"))).size === 0) child.stdin.end();
      } catch (error) {
        failure = Object.assign(error, { harness: true });
        child.stdin.end();
      }
    }
  });
  child.stdin.on("error", (error) => { failure ??= error; });
  child.stdin.write(JSON.stringify({ id: "fixture", type: "prompt", message: forced ? `/skill:autopilot ${prompt}` : prompt }) + "\n");
  try {
    const code = await new Promise((resolve, reject) => {
      // pi failed to start (for example, not on PATH): the harness's fault, not the agent's.
      child.once("error", (error) => reject(Object.assign(error, { harness: true })));
      child.once("close", resolve);
    });
    if (failure) throw failure;
    if (code !== 0) throw new Error(`Pi exited with ${code}`);
  } finally {
    clearTimeout(deadline);
    process.off("exit", stopChild);
    events.end();
    errors.end();
  }
}
