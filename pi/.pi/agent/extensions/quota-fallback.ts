import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const provider = "litellm";
const fallback = "openrouter/gpt-6-luna";
const marker = "quota-fallback-openrouter";
const primaries = ["chatgpt/gpt-6-luna"];
const usageType = "quota-fallback-usage";
const limit = /\b(?:insufficient_quota|quota (?:exceeded|exhausted)|out of quota|usage[ _-]limit(?: has been)?[ _-]reached)\b/i;

export default function (pi: ExtensionAPI) {
  if (typeof pi.registerVirtualModel !== "function") return;
  // A paid request costs at most about $0.03 at OpenRouter's Luna list price (a full 200k-token context and a
  // 16k-token answer), so the default bounds a session at about $6; cached, shorter turns cost far less.
  // A new session starts a new count, so this does not bound spend across sessions.
  // PI_QUOTA_FALLBACK_MAX_REQUESTS changes the cap; 0 turns the fallback off.
  const configured = process.env.PI_QUOTA_FALLBACK_MAX_REQUESTS?.trim();
  const maxPaid = configured && /^\d+$/.test(configured) ? Number(configured) : 200;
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
  // Every paid response, including failed ones, is recorded with its usage, so the spend is visible in the session
  // and the cap survives a resume.
  const paidRequests = (ctx: ExtensionContext) => ctx.sessionManager.getEntries().filter((entry) =>
    entry.type === "custom" && entry.customType === usageType &&
    (entry.data as { sessionId?: string } | undefined)?.sessionId === ctx.sessionManager.getSessionId()).length;
  pi.on("message_end", (event, ctx) => {
    const message = event.message as { role?: string; provider?: string; model?: string; usage?: unknown };
    if (message.role !== "assistant" || message.provider !== provider || message.model !== fallback || !switched(ctx)) return;
    pi.appendEntry(usageType, { ...data(ctx), model: `${provider}/${fallback}`, usage: message.usage });
  });
  const paid = (ctx: ExtensionContext) => {
    const used = paidRequests(ctx);
    if (used < maxPaid) return fallback;
    const text = `paid ${provider}/${fallback} stopped: this session used ${used} of its ${maxPaid} paid requests ` +
      "(PI_QUOTA_FALLBACK_MAX_REQUESTS); wait for the ChatGPT quota to reset and start a new session";
    if (ctx.hasUI) ctx.ui.notify(text, "error");
    else process.stderr.write(`quota-fallback: ${text}\n`);
    throw new Error(`Quota fallback ${text}`);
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
          id = paid(ctx);
        }
        if (reason === "retry" && failed) {
          if (failed.model.provider !== provider ||
              (failed.model.id !== primary && failed.model.id !== fallback)) {
            return { model: failed.model, thinkingLevel: failed.thinkingLevel ?? thinkingLevel };
          }
          id = failed.model.id;
          if (id === primary &&
              failed.message.stopReason === "error" && limit.test(failed.message.errorMessage ?? "") &&
              maxPaid > 0 && canSwitch(ctx) && ctx.modelRegistry.find(provider, fallback)) {
            pi.appendEntry(marker, data(ctx));
            announce(ctx);
            id = paid(ctx);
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
        !canSwitch(ctx) || event.context.pendingMessages.length || !ctx.modelRegistry.find(provider, fallback) ||
        maxPaid === 0) return;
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
