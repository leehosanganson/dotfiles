// pi runtime adapter for the shared evaluation harness (ai/.config/ai/evaluation). Runs one prompt over RPC in a
// prepared checkout, then reads the saved sessions for subagent launches, skills, and usage.
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { binaryVersion, count } from "../../ai/.config/ai/evaluation/lib/process.ts";
import { priceUsage, type Price } from "../../ai/.config/ai/evaluation/lib/usage.ts";
import type { Adapter, Role, RunResult, Status, Usage } from "../../ai/.config/ai/evaluation/lib/types.ts";
import { summarizeUsage as summarizeUsageJs } from "./autopilot-harness.mjs";
import { runRpc } from "./autopilot-rpc.mjs";

interface Part {
  type: string;
  text?: string;
  name?: string;
  arguments?: Record<string, unknown>;
}
interface Entry {
  type?: string;
  id?: string;
  message?: {
    role?: string;
    content?: string | Part[];
    stopReason?: string;
    errorMessage?: string;
    nestedCalls?: { calls?: Part[] };
  };
}
interface SubagentArgs {
  agent?: string;
  tasks?: SubagentArgs[];
  chain?: SubagentArgs[];
}

export type PiRun = Pick<RunResult, "sessionId" | "finalText" | "subagents" | "skills" | "tools" | "usage" | "stopReason" | "stopError">;

function readJsonl(path: string): Entry[] {
  return readFileSync(path, "utf8").split("\n").flatMap((line) => {
    try {
      return [JSON.parse(line) as Entry];
    } catch {
      return [];
    }
  });
}

function jsonlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? jsonlFiles(join(dir, entry.name)) : entry.name.endsWith(".jsonl") ? [join(dir, entry.name)] : []);
}

const text = (content: string | Part[] | undefined) => typeof content === "string" ? content :
  (content ?? []).filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n");

// pi agent names are already roles; only the case is normalized.
const role = (name: string): Role => name.toLowerCase();

// Reads a finished pi run: the parent session plus every child session saved under parent/, each counted once.
// The shared pi helper is plain JavaScript; this gives its result the harness type.
export const summarizeUsage = summarizeUsageJs as (traces: Entry[][]) => Usage;

export function readPiRun(runDir: string, summarize: (traces: Entry[][]) => Usage): PiRun {
  const parentPath = join(runDir, "parent.jsonl");
  const parent = existsSync(parentPath) ? readJsonl(parentPath) : [];
  const seen = new Set<string>();
  const traces = [parent, ...jsonlFiles(join(runDir, "parent")).map(readJsonl)].filter((entries) => {
    const key = entries.find((entry) => entry.type === "session")?.id ?? JSON.stringify(entries[0]);
    if (!entries.length || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const out: PiRun = { finalText: "", subagents: [], skills: [], tools: {}, usage: {} };
  const sessionId = parent.find((entry) => entry.type === "session")?.id;
  if (sessionId) out.sessionId = sessionId;
  for (const { message } of parent) {
    if (!message) continue;
    // Tools such as codemode run several calls inside one; their results list those nested calls.
    const calls = message.role === "assistant" && Array.isArray(message.content)
      ? message.content.filter((part) => part.type === "toolCall")
      : message.role === "toolResult" ? (message.nestedCalls?.calls ?? []).filter((call) => call.arguments) : [];
    if (message.role === "assistant") {
      const said = text(message.content).trim();
      if (said) out.finalText = said;
      // The last assistant message decides how the run stopped; an earlier error that pi retried does not count.
      out.stopReason = message.stopReason;
      out.stopError = message.errorMessage;
    }
    for (const call of calls) {
      count(out.tools, call.name ?? "unknown");
      const args = call.arguments ?? {};
      if (call.name === "subagent") {
        const launch = args as SubagentArgs;
        for (const task of [launch, ...(launch.tasks ?? []), ...(launch.chain ?? [])]) if (task.agent) out.subagents.push(role(task.agent));
      }
      const skill = `${args.path ?? ""}`.match(/(?:^|\/)skills\/([a-z0-9-]+)\/SKILL\.md$/)?.[1];
      if (call.name === "read" && skill) out.skills.push(skill);
    }
  }
  out.usage = summarize(traces);
  return out;
}

const agentDir = () => process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");

const adapter: Adapter = {
  name: "pi",
  version: () => binaryVersion("pi"),
  // A pi worker started by delegate-to-pi; a run under it would count as a nested delegation.
  sessionVars: ["PI_DELEGATE_DEPTH"],
  langfuseConfig: join(agentDir(), "langfuse.json"),
  async run({ repo, logDir, prompt, timeoutMs }) {
    const prices = JSON.parse(readFileSync(join(import.meta.dirname, "autopilot-prices.json"), "utf8")) as Record<string, Price>;
    // runRpc wants run.json, repo/, and parent.jsonl in one folder; repo/ links to the project-named checkout.
    const runDir = join(logDir, "pi");
    mkdirSync(runDir, { recursive: true });
    symlinkSync(repo, join(runDir, "repo"));
    writeFileSync(join(runDir, "run.json"), JSON.stringify({ prompt, forced: false }));
    const started = Date.now();
    let status: Status = "done";
    let error: string | undefined;
    try {
      await runRpc(runDir, { timeoutMs });
    } catch (failure) {
      status = (failure as { timeout?: boolean }).timeout ? "timeout" : "error";
      error = (failure as Error).message;
    }
    const run = readPiRun(runDir, summarizeUsage);
    // pi can settle cleanly after its model gateway failed; that run did not finish the task.
    if (status === "done" && (run.stopReason === "error" || run.stopReason === "aborted")) {
      status = "error";
      error = `model stopped with ${run.stopReason}: ${run.stopError ?? "no message"}`;
    }
    return { ...run, ...priceUsage(run.usage, prices), status, ...(error && { error }), durationS: Math.round((Date.now() - started) / 1000) };
  },
};

export default adapter;
