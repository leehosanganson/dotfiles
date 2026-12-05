import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  let active = false;
  const loaded = new Set<string>();
  const child = process.env.PI_SUBAGENT_CHILD === "1";
  let contributorStarted = false;
  let recovery: { skill: string; tool: string } | undefined;
  const recoveredSkills = new Set<string>();

  const runtimeGuide = () => ({ customType: "autopilot-runtime-guide", display: false, content:
    `Autopilot requires a successful non-evaluator contributor launch before direct edits or delivery. Delegate a useful bounded exploration, implementation, test, or documentation slice early; a final evaluator alone does not count. Do not self-waive for coordination cost or use shell edits to evade this gate. This gate records launch, not completion: integrate contributor results and verify them before finishing. For Autopilot work, load each applicable stage skill at stage entry in separate calls, not all stages in one batch. Use native todos. On follow-up or compaction, list existing todos and resume only the specific open IDs still authorized and in scope; do not toggle them closed and open to retrack them. A verified slice is not completion of a broader request: take the next authorized step while work remains. Treat a wait budget as a checkpoint: inspect the actual failure before declaring a blocker. Do not poll background work that wakes this session, bypass a failed launch or review, or repeat identical retries. A missing-stage-guidance block is a recoverable prerequisite, not a contributor failure: read the named skill, establish its applicable exit evidence, and continue the authorized action in the same turn. Do not end the task merely because guidance was missing. An actual contributor launch or runtime failure still requires stopping that failed path and reporting the concrete error; do not silently replace it with direct work. Keep dependent source fixes and tests with the lead, then launch the evaluator only after integration and passing tests; do not prelaunch a reviewer that waits on supervisor tools. Read-only evaluators have read/ls, not command or supervisor tools: supply the full diff and actual test logs in their brief and require them to read ${join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills", "code-review", "SKILL.md")} and relevant files. Require workers to load guidance using the read tool with exact absolute skill paths in their brief, not shell cat commands mixed with other commands: a documentation worker must read ${join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills", "documentation", "SKILL.md")}; a test worker must read ${join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills", "tdd", "SKILL.md")} before edits. A resumed evaluator must also load code-review. Do not claim completion while required review is pending, failed, or incomplete. These reminders do not authorize publishing, merging, or deployment.`
  });

  pi.on("before_agent_start", (event) => {
    if (event.messageType !== "user") return;
    loaded.clear();
    contributorStarted = false;
    recovery = undefined;
    recoveredSkills.clear();
    active = /<skill name="autopilot"|^\/skill:autopilot\b/.test(event.prompt);
    if (active) loaded.add("autopilot");
    if (active) return { message: runtimeGuide() };
  });

  pi.on("ui_prompt_start", () => { recovery = undefined; });

  pi.on("agent_before_settle", (event) => {
    if (event.outcome !== "completed") {
      recovery = undefined;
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

  pi.on("tool_result", (event) => {
    const text = event.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
    const guidanceBlock = text.startsWith("Autopilot stage entry missing:");
    if ((event.isError && !guidanceBlock) ||
        (event.toolName === "todo" && event.input.action === "pause" && !event.isError) ||
        (recovery?.tool === event.toolName && !event.isError && !guidanceBlock)) recovery = undefined;
    // A valid launch can precede activation on an ordinary follow-up request.
    if (event.toolName === "subagent" && !event.isError) {
      const details = event.details as {
        mode?: string; asyncId?: string;
        results?: { agent?: string; exitCode?: number }[];
        workflowChildren?: { children?: { agent?: string; runId?: string; state?: string }[] };
      } | undefined;
      const contributor = (agent: unknown) => typeof agent === "string" && agent.length > 0 && agent !== "evaluator";
      const launching = !event.input.action && (event.input.agent || event.input.workflow);
      if (launching && (
        (contributor(event.input.agent) && details?.mode === "single" && details.asyncId) ||
        details?.results?.some((result) => contributor(result.agent) && result.exitCode === 0) ||
        details?.workflowChildren?.children?.some((result) => contributor(result.agent) && result.runId &&
          ["running", "completed", "detached"].includes(result.state ?? ""))
      )) contributorStarted = true;
    }
    if (active && event.toolName === "bash") {
      const output = event.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
      if (/\bnode\s+--test\b/.test(String(event.input.command ?? ""))) pi.appendEntry("autopilot-test-result", {
        toolCallId: event.toolCallId, command: event.input.command,
        ok: !event.isError && !/Command exited with code [1-9]/.test(output), output,
      });
    }
    if (event.toolName !== "read" || event.isError || typeof event.input.path !== "string") return;
    const skill = event.input.path.match(/(?:^|\/)([a-z-]+)\/SKILL\.md$/)?.[1];
    if (!skill) return;
    loaded.add(skill);
    if (skill === "autopilot" && !active) {
      active = true;
      pi.sendMessage(runtimeGuide());
    }
  });

  pi.on("tool_call", (event) => {
    const mutation = event.toolName === "edit" || event.toolName === "write";
    const delivery = event.toolName === "bash" &&
      /\bgit\s+(?:commit|push)\b|\bgh\s+pr\s+create\b/.test(String(event.input.command ?? ""));
    if (!active && !child && (mutation || delivery)) {
      active = true;
      pi.sendMessage(runtimeGuide());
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
    const missing = required.find((skill) => !loaded.has(skill));
    if (missing) {
      recovery = { skill: missing, tool: event.toolName };
      return { block: true, reason: `Autopilot stage entry missing: /${missing}. This is a recoverable prerequisite, not a contributor failure. Read ${join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills", missing, "SKILL.md")} with the read tool, establish the applicable stage evidence, then continue the authorized action in the same turn. Load any further missing guidance separately. This blocked action did not run; no contributor was launched by it. Do not end the task merely because guidance was missing. Reading alone does not prove completion or waive contributor, review, or approval gates.` };
    }
    if (!child && !contributorStarted &&
        (event.toolName === "edit" || event.toolName === "write" || required.includes("stage-deploy"))) {
      recovery = undefined;
      return { block: true, reason: "Autopilot delegation required: launch a useful bounded non-evaluator contributor first. Failed launches, management calls, and evaluator-only review do not count. Keep dependent fixes and integration tests with the lead. Do not bypass via shell edits." };
    }
  });

}
