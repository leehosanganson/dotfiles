import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  let active = false;
  const loaded = new Set<string>();

  const runtimeGuide = () => ({ customType: "autopilot-runtime-guide", display: false, content:
    `For Autopilot work, load each applicable stage skill at stage entry in separate calls, not all stages in one batch. Use native todos. On follow-up or compaction, list existing todos and resume only the specific open IDs still authorized and in scope; do not toggle them closed and open to retrack them. A verified slice is not completion of a broader request: take the next authorized step while work remains. Treat a wait budget as a checkpoint: inspect the actual failure before declaring a blocker. Do not poll background work that wakes this session, bypass a failed launch or review, or repeat identical retries. Keep dependent source fixes and tests with the lead, then launch the evaluator only after integration and passing tests; do not prelaunch a reviewer that waits on supervisor tools. Read-only evaluators have read/ls, not command or supervisor tools: supply the full diff and actual test logs in their brief and require them to read ${join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills", "code-review", "SKILL.md")} and relevant files. Require workers to load guidance using the read tool with exact absolute skill paths in their brief, not shell cat commands mixed with other commands: a documentation worker must read ${join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills", "documentation", "SKILL.md")}; a test worker must read ${join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills", "tdd", "SKILL.md")} before edits. A resumed evaluator must also load code-review. Do not claim completion while required review is pending, failed, or incomplete. These reminders do not authorize publishing, merging, or deployment.`
  });

  pi.on("before_agent_start", (event) => {
    if (event.messageType !== "user") return;
    loaded.clear();
    active = /<skill name="autopilot"|^\/skill:autopilot\b/.test(event.prompt);
    if (active) loaded.add("autopilot");
    if (!active) return;
    return { message: runtimeGuide() };
  });

  pi.on("tool_result", (event) => {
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
    if (!active) return;
    let required: string[] = [];
    if (event.toolName === "edit" || event.toolName === "write") required = ["stage-plan", "stage-build"];
    if (event.toolName === "subagent" && (event.input.agent || event.input.workflow)) {
      required = ["stage-plan", "delegate"];
      if (event.input.agent === "evaluator") required.push("stage-build", "stage-test");
    }
    if (event.toolName === "bash" && /\bgit\s+(?:commit|push)\b|\bgh\s+pr\s+create\b/.test(String(event.input.command ?? ""))) {
      required = ["stage-plan", "stage-build", "stage-test", "stage-deploy"];
    }
    const missing = required.find((skill) => !loaded.has(skill));
    if (missing) return { block: true, reason: `Autopilot stage entry missing: load /${missing} and follow its exit criteria before this action. Reading guidance alone does not prove completion. Preserve approval boundaries.` };
  });

  pi.registerCommand("autopilot", {
    description: "Route and execute a task through the shared workflow (usage: /autopilot <task>)",
    handler: async (args, ctx) => {
      const task = args.trim();
      if (!task) {
        ctx.ui.notify("Usage: /autopilot <task>", "warning");
        return;
      }

      const prompt = `/skill:autopilot Task: ${task}`;
      pi.sendUserMessage(prompt, {
        expandPromptTemplates: true,
        ...(ctx.isIdle() ? {} : { deliverAs: "followUp" as const }),
      });
    },
  });
}
