import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// Pi adapter for the shared supervisor-check playbook: wakes named runs on an
// interval while this session stays open, and stops when a tick asks it to.
const STATUS_KEY = "run-supervisor";
const DEFAULT_MINUTES = 30;
const MIN_MINUTES = 5;
export const STOP_MARKER = "SUPERVISOR: STOP";

export function tickPrompt(runs: string[]): string {
  return [
    "Scheduled supervisor check. Load the Autopilot router and follow Playbook: supervisor-check for exactly these runs:",
    ...runs.map((run) => `- ${run}`),
    `Take at most one authorized step per run and stop at every gate. If the playbook says to stop the schedule, end your reply with the line ${STOP_MARKER}.`,
  ].join("\n");
}

export function parseStart(
  args: string[],
): { minutes: number; runs: string[] } | string {
  let minutes = DEFAULT_MINUTES;
  const runs = [...args];
  if (runs.length && /^\d+$/.test(runs[0])) minutes = Number(runs.shift());
  if (minutes < MIN_MINUTES)
    return `The interval must be at least ${MIN_MINUTES} minutes.`;
  if (!runs.length) return "Name at least one plan file or trail to supervise.";
  return { minutes, runs };
}

function lastText(message: any): string {
  const content = message?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content)
    ? content
        .filter((part: any) => part?.type === "text")
        .map((part: any) => part.text)
        .join("\n")
    : "";
}

export default function (pi: ExtensionAPI) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let context: ExtensionContext | undefined;
  let runs: string[] = [];
  let minutes = DEFAULT_MINUTES;
  let ticking = false;

  const updateStatus = (ctx = context) =>
    ctx?.ui.setStatus(
      STATUS_KEY,
      timer ? `Supervisor: ${runs.length} run(s) every ${minutes}m` : undefined,
    );

  function stop(ctx = context) {
    if (timer) clearInterval(timer);
    timer = undefined;
    ticking = false;
    updateStatus(ctx);
  }

  function tick() {
    const ctx = context;
    if (!timer || !ctx || !ctx.isIdle() || ticking) return;
    ticking = true;
    try {
      pi.sendUserMessage(tickPrompt(runs));
    } catch (error) {
      ticking = false;
      ctx.ui.notify(
        `Supervisor could not start a check: ${String(error)}`,
        "error",
      );
    }
  }

  pi.on("session_start", (_event, ctx) => {
    context = ctx;
  });

  pi.on("agent_before_settle", (event: any, ctx) => {
    if (!ticking || event?.outcome !== "completed") return;
    const text = lastText(event?.context?.contextMessages?.at(-1));
    if (text.split("\n").some((line) => line.trim() === STOP_MARKER)) {
      stop(ctx);
      ctx.ui.notify(
        "Supervisor stopped: the last check reported the covered runs are finished, paused, or stuck.",
        "info",
      );
    }
  });

  pi.on("agent_settled", () => {
    ticking = false;
  });

  pi.on("session_shutdown", () => {
    stop();
    context = undefined;
  });

  pi.registerCommand("supervise", {
    description:
      "Start, stop, or check the supervisor that wakes named runs: /supervise start [minutes] <plan-or-trail>...",
    handler: async (args, ctx) => {
      context = ctx;
      const [action = "status", ...rest] = args
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (action === "start") {
        if (timer)
          return ctx.ui.notify(
            "The supervisor is already running. Stop it first to change its runs.",
            "info",
          );
        const parsed = parseStart(rest);
        if (typeof parsed === "string") return ctx.ui.notify(parsed, "warning");
        const missing = parsed.runs.filter(
          (run) => !existsSync(resolve(ctx.cwd, run)),
        );
        if (missing.length)
          return ctx.ui.notify(`Not found: ${missing.join(", ")}`, "error");
        ({ runs, minutes } = parsed);
        timer = setInterval(tick, minutes * 60 * 1000);
        updateStatus(ctx);
        ctx.ui.notify(
          `Supervisor started for ${runs.join(", ")}. Checking now and every ${minutes} minutes while this session stays open.`,
          "info",
        );
        tick();
        return;
      }
      if (action === "stop") {
        stop(ctx);
        return ctx.ui.notify(
          "Supervisor stopped. A check already in progress will finish.",
          "info",
        );
      }
      if (action === "status") {
        return ctx.ui.notify(
          timer
            ? `Supervisor running every ${minutes} minutes for ${runs.join(", ")}.`
            : "Supervisor is stopped.",
          "info",
        );
      }
      ctx.ui.notify(
        "Usage: /supervise start [minutes] <plan-or-trail>... | stop | status",
        "warning",
      );
    },
  });
}
