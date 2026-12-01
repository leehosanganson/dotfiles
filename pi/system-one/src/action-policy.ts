export const ACTION_RISK_THRESHOLD = 0.7;

export type InitialTaskRoute = "stay" | "delegate" | "parallel" | "planner";

export function decideInitialTaskRoute(answers: {
  route?: { type?: unknown; choice?: unknown };
  risk?: { type?: unknown; score?: unknown; confidence?: unknown };
}): InitialTaskRoute | undefined {
  const risk = answers.risk;
  if (
    risk?.type !== "score" ||
    typeof risk.score !== "number" ||
    !Number.isFinite(risk.score) ||
    risk.score < 0 ||
    risk.score > 1 ||
    typeof risk.confidence !== "number" ||
    !Number.isFinite(risk.confidence) ||
    risk.confidence < 0 ||
    risk.confidence > 1
  ) return undefined;
  const route = answers.route;
  if (
    route?.type !== "choice" ||
    typeof route.choice !== "string" ||
    !["stay", "delegate", "parallel", "planner"].includes(route.choice)
  ) return undefined;
  if (risk.score >= ACTION_RISK_THRESHOLD) return "planner";
  return route.choice as InitialTaskRoute;
}

export interface AgentActionAnswers {
  risk?: { type?: unknown; score?: unknown; confidence?: unknown };
  action?: { type?: unknown; choice?: unknown; confidence?: unknown };
}

export type AgentActionDecision =
  | { kind: "allow" }
  | { kind: "deny"; source: "model verdict" | "risk threshold"; reason: string }
  | { kind: "block"; reason: string };

export function decideAgentAction(
  answers?: AgentActionAnswers,
): AgentActionDecision {
  if (!answers) {
    return {
      kind: "block",
      reason: "System One returned missing or invalid risk data. The tool call was blocked.",
    };
  }
  const risk = answers.risk;
  if (
    risk?.type !== "score" ||
    typeof risk.score !== "number" ||
    !Number.isFinite(risk.score) ||
    risk.score < 0 ||
    risk.score > 1 ||
    typeof risk.confidence !== "number" ||
    !Number.isFinite(risk.confidence) ||
    risk.confidence < 0 ||
    risk.confidence > 1
  ) {
    return {
      kind: "block",
      reason: "System One returned missing or invalid risk data. The tool call was blocked.",
    };
  }

  const action = answers.action;
  if (
    action?.type !== "choice" ||
    (action.choice !== "allow" && action.choice !== "deny") ||
    typeof action.confidence !== "number" ||
    !Number.isFinite(action.confidence) ||
    action.confidence < 0 ||
    action.confidence > 1
  ) {
    return {
      kind: "block",
      reason: "System One returned a missing or invalid action decision. The tool call was blocked.",
    };
  }

  if (action.choice === "deny") {
    return { kind: "deny", source: "model verdict", reason: "System One denied this tool call." };
  }
  if (risk.score >= ACTION_RISK_THRESHOLD) {
    return { kind: "deny", source: "risk threshold", reason: "System One denied this tool call because its risk score reached the planning threshold." };
  }
  return { kind: "allow" };
}
