import { lstatSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, isAbsolute } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

// A test run redirected to a file shows no counts in its tool output, so keep the
// file's contents with the receipt. Only small regular files inside the project are read.
function redirectedOutput(command: string, cwd: string) {
  const parts: string[] = [];
  for (const [, target] of command.matchAll(/(?:^|[^\d<>&])(?:1|&)?>>?\s*(?![&>])([^\s;&|<>()]+)/g)) {
    const path = resolve(cwd, target);
    const inside = relative(cwd, path);
    if (target === "/dev/null" || !inside || inside.startsWith("..") || isAbsolute(inside)) continue;
    try {
      const stat = lstatSync(path);
      if (stat.isFile() && stat.size <= 256 * 1024) parts.push(`--- ${target} ---\n${readFileSync(path, "utf8")}`);
    } catch {}
  }
  return parts;
}

function currentSkill(path: string, text: string) {
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size <= 50 * 1024 && !!text.trim() && readFileSync(path, "utf8") === text;
  } catch {
    return false;
  }
}

export default function (pi: ExtensionAPI) {
  let active = false;
  let invoked = false;
  const installed = join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills");
  const skillPath = (skill: string) => pi.getCommands().find(command =>
    command.source === "skill" && command.name === `skill:${skill}`)?.sourceInfo.path ?? join(installed, skill, "SKILL.md");
  const reads = new Map<string, { id: string; parent?: string; path: string; text: string }>();
  const loaded = new Set<string>();
  // Pi subagents and workers started by the delegate-to-pi skill are children: delivery alone does not activate checks.
  const child = process.env.PI_SUBAGENT_CHILD === "1" || Number(process.env.PI_DELEGATE_DEPTH ?? 0) > 0;
  let recovery: { skill: string; tool: string } | undefined;
  const recoveredSkills = new Set<string>();

  const runtimeGuide = { customType: "autopilot-runtime-guide", display: false, content:
    `Follow the shared Autopilot policy for task scope, delegation, review, and publication. Pi checks loaded stage guidance after workflow activation; it does not decide task size or require a contributor for every edit. Keep small tasks lightweight and delegate only useful bounded work. Automatic activation and loading guidance do not authorize publishing. Load applicable stage skills at stage entry, use native todos, and integrate contributor results before completion. Supply reviewers with the full diff, actual test logs, and complete safe contents of any relevant files their read-only access blocks. Do not widen access to private configuration or unrelated projects for a review. Reviewers must read ${join(installed, "code-review", "SKILL.md")}. Preserve user decisions, approval gates, and safe cancellation. Missing stage guidance is recoverable: read the named skill and continue the authorized action. An actual contributor failure is not a guidance failure; report it rather than bypassing it. Native-wake background work needs no polling.`
  };
  const hasRuntimeGuide = (ctx: ExtensionContext) => ctx?.sessionManager?.buildSessionProjection?.().messages.some(message =>
    message.role === "custom" && message.customType === runtimeGuide.customType && message.content === runtimeGuide.content);

  pi.on("before_agent_start", (event, ctx) => {
    if (event.messageType !== "user") return;
    loaded.clear();
    for (const [skill, read] of reads) if (read.parent) reads.delete(skill);
    recovery = undefined;
    recoveredSkills.clear();
    active = /<skill name="autopilot"|^\/skill:autopilot\b/.test(event.prompt);
    invoked = active;
    if (active && !hasRuntimeGuide(ctx)) return { message: runtimeGuide };
  });

  pi.on("context", (event) => {
    loaded.clear();
    for (const [skill, read] of reads) {
      const visible = event.messages.some(message => {
        if (message.role !== "toolResult" || message.isError) return false;
        if (read.parent) return message.toolCallId === read.parent;
        return message.toolName === "read" && message.toolCallId === read.id && message.content.length === 1 &&
          message.content[0].type === "text" && message.content[0].text === read.text;
      });
      if (visible) loaded.add(skill);
    }
  });

  function forgetReads() {
    reads.clear();
    loaded.clear();
    recovery = undefined;
  }
  pi.on("session_start", forgetReads);
  pi.on("session_tree", forgetReads);
  pi.on("agent_settled", (event) => { if (event.aborted) forgetReads(); });
  pi.on("ui_prompt_start", () => { recovery = undefined; });

  pi.on("agent_before_settle", (event) => {
    if (event.outcome !== "completed") {
      forgetReads();
      return;
    }
    if (!recovery || event.continue || event.context.pendingMessages.length) return;
    const last = event.context.contextMessages.at(-1);
    if (last?.role !== "assistant" || last.stopReason !== "stop") return;
    const { skill, tool } = recovery;
    recovery = undefined;
    if (recoveredSkills.has(skill)) return;
    recoveredSkills.add(skill);
    return { continue: true, entries: [{
      type: "custom_message" as const, customType: "autopilot-recovery", display: false,
      content: `The ${tool} action did not run because /${skill} guidance was missing. ` +
        "This is a recoverable prerequisite, not a request for user approval. " +
        `Read /${skill} if not already loaded, reconcile the existing stage evidence, and retry the next authorized action. ` +
        "Do not merely describe the next step or end after reading. Keep all contributor, review, and approval gates; " +
        "do not retry an actual failed contributor path, poll native-wake work, or broaden authorization. " +
        "If a real blocker or user decision now prevents progress, record it with todo pause and report the exact reason.",
    }] };
  });

  pi.on("tool_result", (event, ctx) => {
    const text = event.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
    const guidanceBlock = text.startsWith("Autopilot stage entry missing:");
    if ((event.isError && !guidanceBlock) ||
        (event.toolName === "todo" && event.input.action === "pause" && !event.isError) ||
        (recovery?.tool === event.toolName && !event.isError && !guidanceBlock)) recovery = undefined;
    if (active && event.toolName === "bash") {
      const output = event.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
      if (/\bnode\s+--test\b/.test(String(event.input.command ?? ""))) pi.appendEntry("autopilot-test-result", {
        toolCallId: event.toolCallId, command: event.input.command,
        ok: !event.isError && !/Command exited with code [1-9]/.test(output),
        output: [output, ...redirectedOutput(String(event.input.command), ctx?.cwd ?? process.cwd())].join("\n"),
      });
    }
    if (event.toolName !== "read" || event.isError || typeof event.input.path !== "string") return;
    const skill = event.input.path.match(/(?:^|\/)([a-z-]+)\/SKILL\.md$/)?.[1];
    if (!skill || !["autopilot", "stage-plan", "stage-build", "stage-test", "stage-deploy", "delegate"].includes(skill)) return;
    const path = resolve(ctx?.cwd ?? process.cwd(), event.input.path.replace(/^@/, "").replace(/^~\//, `${homedir()}/`));
    if (path !== skillPath(skill) || event.content.length !== 1 || !currentSkill(path, text)) return;
    reads.set(skill, { id: event.toolCallId, parent: event.parentToolCallId, path, text });
    loaded.add(skill);
    if (skill === "autopilot" && !active) {
      active = true;
      if (!hasRuntimeGuide(ctx)) pi.sendMessage(runtimeGuide);
    }
  });

  pi.on("tool_call", (event, ctx) => {
    const mutation = event.toolName === "edit" || event.toolName === "write";
    const delivery = event.toolName === "bash" &&
      /\bgit\s+(?:commit|push)\b|\bgh\s+pr\s+create\b/.test(String(event.input.command ?? ""));
    if (!active && !child && delivery) {
      active = true;
      if (!hasRuntimeGuide(ctx)) pi.sendMessage(runtimeGuide);
    }
    if (!active) return;
    let required: string[] = [];
    if (mutation) required = ["autopilot", "stage-plan", "stage-build"];
    if (event.toolName === "subagent" && (event.input.agent || event.input.workflow)) {
      required = ["stage-plan", "delegate"];
      if (event.input.agent === "evaluator") required.push("stage-build", "stage-test");
    }
    if (delivery) {
      required = ["autopilot", "stage-plan", "stage-build", "stage-test", "stage-deploy"];
    }
    const missing = required.find((skill) => {
      if (skill === "autopilot" && invoked) return false;
      const read = reads.get(skill);
      return !loaded.has(skill) || !read || read.path !== skillPath(skill) || !currentSkill(read.path, read.text);
    });
    if (missing) {
      recovery = { skill: missing, tool: event.toolName };
      return { block: true, reason: `Autopilot stage entry missing: /${missing}. This is a recoverable prerequisite, not a contributor failure. Read ${skillPath(missing)} with the read tool, establish the applicable stage evidence, then continue the authorized action in the same turn. Load any further missing guidance separately. This blocked action did not run; no contributor was launched by it. Do not end the task merely because guidance was missing. Reading alone does not prove completion or waive contributor, review, or approval gates.` };
    }
  });

}
