import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const provider = "litellm";
const fallback = "openrouter/gpt-6-luna";
const marker = "quota-fallback-openrouter";
const primaries = ["chatgpt/gpt-6-luna"];
const limit = /\b(?:429|too many requests|rate[ _-]?limit(?:ed|[ _-]exceeded)?|insufficient_quota|quota (?:exceeded|exhausted)|out of quota|monthly usage limit reached)\b/i;

export default function (pi: ExtensionAPI) {
  if (typeof pi.registerVirtualModel !== "function") return;
  let usedTool = false;
  pi.on("session_start", () => { usedTool = false; });
  pi.on("tool_execution_start", () => { usedTool = true; });

  const canSwitch = (ctx: ExtensionContext) => !usedTool &&
    !ctx.sessionManager.getEntries().some((entry) =>
      entry.type === "message" && entry.message.role === "toolResult");
  const data = (ctx: ExtensionContext) => ({ sessionId: ctx.sessionManager.getSessionId() });
  // The fallback is billed outside the ChatGPT subscription and lasts for the session, so say so once per session,
  // including a resumed one, and on stderr when no UI will show it.
  let announced = false;
  pi.on("session_start", () => { announced = false; });
  const announce = (ctx: ExtensionContext) => {
    if (announced) return;
    announced = true;
    const text = `ChatGPT quota exhausted; paid ${provider}/${fallback} serves the rest of this session; start a new session to return to ChatGPT`;
    if (ctx.hasUI) ctx.ui.notify(text, "warning");
    else process.stderr.write(`quota-fallback: ${text}\n`);
  };
  const switched = (ctx: ExtensionContext) => ctx.sessionManager.getEntries().some((entry) =>
    entry.type === "custom" && entry.customType === marker &&
    (entry.data as { sessionId?: string } | undefined)?.sessionId === ctx.sessionManager.getSessionId());

  for (const primary of primaries) {
    const luna = primary.endsWith("/gpt-6-luna");
    pi.registerVirtualModel({
      provider, id: `quota/${primary}`, name: `${primary} (quota fallback)`,
      input: ["text"], thinkingLevels: luna ? ["medium"] : ["low", "medium"],
      route(request, ctx) {
        const { failed, reason, thinkingLevel } = request;
        let id = primary;
        if (switched(ctx)) {
          announce(ctx);
          id = fallback;
        }
        if (reason === "retry" && failed) {
          if (failed.model.provider !== provider ||
              (failed.model.id !== primary && failed.model.id !== fallback)) {
            return { model: failed.model, thinkingLevel: failed.thinkingLevel ?? thinkingLevel };
          }
          id = failed.model.id;
          if (id === primary &&
              failed.message.stopReason === "error" && limit.test(failed.message.errorMessage ?? "") &&
              canSwitch(ctx) && ctx.modelRegistry.find(provider, fallback)) {
            pi.appendEntry(marker, data(ctx));
            announce(ctx);
            id = fallback;
          }
        }
        const model = ctx.modelRegistry.find(provider, id);
        if (!model) throw new Error(`Quota fallback model is unavailable: ${provider}/${id}`);
        return { model, thinkingLevel: id === fallback || luna || thinkingLevel !== "low" ? "medium" : "low" };
      },
    });
  }

  // Pi deliberately does not auto-retry hard quota errors. Omit only the failed
  // response from model context and continue from the original prompt.
  pi.on("agent_before_settle", (event, ctx) => {
    if (event.outcome !== "error" || ctx.model?.provider !== provider ||
        !primaries.some((id) => ctx.model?.id === `quota/${id}`) || switched(ctx) ||
        !canSwitch(ctx) || event.context.pendingMessages.length || !ctx.modelRegistry.find(provider, fallback)) return;
    const entry = event.context.contextEntries.findLast((entry) => entry.messages.length)?.sourceEntry;
    if (entry?.type !== "message") return;
    const message = entry.message;
    if (message.role !== "assistant" || message.stopReason !== "error" || message.provider !== provider ||
        !primaries.includes(message.model) || !limit.test(message.errorMessage ?? "")) return;
    announce(ctx);
    return { continue: true, entries: [
      { type: "context_edit", targetId: entry.id, replacement: null },
      { type: "custom", customType: marker, data: data(ctx) },
    ] };
  });
}
