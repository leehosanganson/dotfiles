// Claude Code runtime adapter for the shared evaluation harness (ai/.config/ai/evaluation). Runs one prompt with
// `claude -p` and reads the stream-json events for subagent launches, skills, usage, and cost.
import { homedir } from "node:os";
import { join } from "node:path";
import { binaryVersion, count, launch } from "../../../ai/.config/ai/evaluation/lib/process.ts";
import type { Adapter, Role, RunResult } from "../../../ai/.config/ai/evaluation/lib/types.ts";

// Built-in subagent types mapped to the shared roles; custom agents already use role names.
const ROLE: Record<string, Role> = { explore: "explorer", "general-purpose": "worker", claude: "worker", plan: "planner" };
export const role = (name = "general-purpose"): Role => ROLE[name.toLowerCase()] ?? name.toLowerCase();

interface ToolUse {
  type: string;
  name?: string;
  input?: { subagent_type?: string; skill?: string };
}
interface StreamEvent {
  type?: string;
  subtype?: string;
  session_id?: string;
  message?: { content?: ToolUse[] };
  result?: string;
  is_error?: boolean;
  total_cost_usd?: number;
  duration_ms?: number;
  num_turns?: number;
  modelUsage?: Record<string, {
    inputTokens?: number;
    cacheCreationInputTokens?: number;
    cacheReadInputTokens?: number;
    outputTokens?: number;
    costUSD?: number;
  }>;
}

export function parseClaudeStream(stream: string): RunResult {
  const out: RunResult = { finalText: "", subagents: [], skills: [], tools: {}, usage: {}, costUsd: 0, durationS: 0,
    status: "error", error: "no result event" };
  for (const line of stream.split("\n")) {
    let event: StreamEvent;
    try {
      event = JSON.parse(line) as StreamEvent;
    } catch {
      continue;
    }
    if (event.type === "system" && event.subtype === "init" && event.session_id) out.sessionId ??= event.session_id;
    for (const part of event.type === "assistant" ? event.message?.content ?? [] : []) {
      if (part.type !== "tool_use" || !part.name) continue;
      count(out.tools, part.name);
      if (part.name === "Agent" || part.name === "Task") out.subagents.push(role(part.input?.subagent_type));
      if (part.name === "Skill" && part.input?.skill) out.skills.push(part.input.skill);
    }
    if (event.type === "result") {
      out.finalText = event.result ?? "";
      out.costUsd = event.total_cost_usd ?? 0;
      out.durationS = Math.round((event.duration_ms ?? 0) / 1000);
      if (event.num_turns !== undefined) out.turns = event.num_turns;
      const failed = event.is_error || event.subtype !== "success";
      out.status = failed ? "error" : "done";
      if (failed) out.error = event.subtype ?? "error result";
      else delete out.error;
      for (const [model, used] of Object.entries(event.modelUsage ?? {})) {
        out.usage[model] = {
          input: (used.inputTokens ?? 0) + (used.cacheCreationInputTokens ?? 0),
          cacheRead: used.cacheReadInputTokens ?? 0, output: used.outputTokens ?? 0,
          ...(used.costUSD !== undefined && { costUsd: used.costUSD }),
        };
      }
    }
  }
  return out;
}

const TOOLS = "Read,Edit,Write,Glob,Grep,Agent,Task,Skill,TodoWrite,Bash(node:*),Bash(npm:*),Bash(git:*),Bash(ls:*),Bash(cat:*)";
const bin = () => process.env.CLAUDE_BIN ?? "claude";

const adapter: Adapter = {
  name: "claude",
  version: () => binaryVersion(bin()),
  // Variables that attach a child to the calling Claude Code session, such as when Claude Code coordinates a run.
  sessionVars: ["CLAUDE_CODE_MESSAGING_SOCKET", "CLAUDE_CODE_MESSAGING_TOKEN", "CLAUDE_CODE_BRIDGE_SESSION_ID",
    "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_CHILD_SESSION", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_PID", "CLAUDE_EFFORT", "CLAUDECODE"],
  langfuseConfig: join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "langfuse.json"),
  async run({ repo, logDir, prompt, timeoutMs, budgetUsd, tags }) {
    const args = ["-p", prompt, "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits",
      "--allowedTools", TOOLS, "--max-budget-usd", String(budgetUsd)];
    const env = { ...process.env, CC_LANGFUSE_TRACE_TAGS: ["devwork", ...tags].join(",") };
    const out = await launch(bin(), args, { cwd: repo, env, logDir, timeoutMs });
    const parsed = parseClaudeStream(out.stdout);
    if (out.timedOut) return { ...parsed, status: "timeout", error: `timed out after ${out.seconds}s`, durationS: out.seconds };
    if (out.error) return { ...parsed, status: "error", error: out.error.message };
    return { ...parsed, durationS: parsed.durationS || out.seconds };
  },
};

export default adapter;
