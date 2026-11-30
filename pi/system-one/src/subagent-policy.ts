export const WORKER_MODEL_PRIORITY = [
  "litellm/chatgpt/gpt-6.2-sol",
  "litellm/chatgpt/gpt-6-luna",
  "litellm/chatgpt/gpt-6.2-astra",
  "litellm/openrouter/gpt-6-luna",
  "litellm/openrouter/deepseek-v4-flash",
  "litellm/unsloth/qwen-3.8",
] as const;

export const PLANNER_MODEL_PRIORITY = [
  "litellm/chatgpt/gpt-6.2-sol",
  "litellm/chatgpt/gpt-6.2-astra",
  "litellm/chatgpt/gpt-6-luna",
  "litellm/openrouter/gpt-6-luna",
  "litellm/openrouter/deepseek-v4-flash",
  "litellm/unsloth/qwen-3.8",
] as const;

export const PLANNER_MODEL = PLANNER_MODEL_PRIORITY[0];
export const RISK_THRESHOLD = 0.7;

function validActionAnswer(
  answer: SubagentPolicyAnswers["action"],
): answer is { type: "choice"; choice: "allow" | "planner" | "deny"; confidence: number } {
  return answer?.type === "choice" &&
    (answer.choice === "allow" || answer.choice === "planner" || answer.choice === "deny") &&
    typeof answer.confidence === "number" &&
    Number.isFinite(answer.confidence) &&
    answer.confidence >= 0 &&
    answer.confidence <= 1;
}

function thinkingForModel(
  model: string,
  riskScore: number,
): "low" | "medium" | undefined {
  if (model.endsWith("/gpt-6-luna")) return "medium";
  if (model.endsWith("/gpt-6.2-sol") || model.endsWith("/gpt-6.2-astra"))
    return riskScore < 0.4 ? "low" : "medium";
  return undefined;
}

function highestHealthyModel<T extends string>(
  priority: readonly T[],
  healthyModels?: ReadonlySet<string>,
): T | undefined {
  if (!healthyModels) return undefined;
  return priority.find((model) => healthyModels.has(model));
}

export type SubagentPolicyAnswers = {
  risk?: { type?: unknown; score?: unknown; confidence?: unknown };
  action?: { type?: unknown; choice?: unknown; confidence?: unknown };
};

export type SubagentPolicyResult =
  | { kind: "pass" }
  | { kind: "pending" }
  | { kind: "block"; reason: string }
  | {
      kind: "worker";
      model: (typeof WORKER_MODEL_PRIORITY)[number];
      thinking?: "low" | "medium";
    }
  | {
      kind: "planner";
      model: (typeof PLANNER_MODEL_PRIORITY)[number];
      thinking?: "low" | "medium";
      task: string;
    };

export function decideSubagentPolicy(
  input: Record<string, unknown>,
  answers?: SubagentPolicyAnswers,
  approvedPlan = false,
  healthyModels?: ReadonlySet<string>,
): SubagentPolicyResult {
  const safeControlActions = new Set([
    "list",
    "status",
    "doctor",
    "models",
    "guide",
    "children.list",
    "stop",
  ]);
  if (typeof input.action === "string") {
    if (!safeControlActions.has(input.action))
      return { kind: "block", reason: "Jev routing blocks this subagent management action." };
    if (!answers) return { kind: "pending" };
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
      risk.confidence > 1 ||
      risk.score >= RISK_THRESHOLD ||
      !validActionAnswer(answers.action)
    ) return { kind: "block", reason: "Jev returned invalid or high-risk management guidance. The request was blocked." };
    return safeControlActions.has(input.action) && answers.action.choice === "allow"
      ? { kind: "pass" }
      : { kind: "block", reason: "Jev routing blocks this subagent management action." };
  }

  const hasComposite =
    input.workflow !== undefined ||
    input.args !== undefined ||
    (Array.isArray(input.tasks) && input.tasks.length > 0) ||
    (Array.isArray(input.chain) && input.chain.length > 0);
  if (hasComposite) {
    return {
      kind: "block",
      reason:
        "Jev routing currently approves one child at a time. Use separate single-agent background calls; each will be scored and routed independently.",
    };
  }

  if (typeof input.agent !== "string" || input.agent.trim() === "")
    return { kind: "block", reason: "Jev routing requires an explicit agent name." };
  if (typeof input.task !== "string" || input.task.trim() === "") {
    return {
      kind: "block",
      reason:
        "Jev routing requires an explicit non-empty task before a child can start.",
    };
  }

  if (!answers) return { kind: "pending" };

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
      reason:
        "Jev returned missing or invalid risk data. No child was started. Please clarify the task or choose the route yourself.",
    };
  }

  if (!validActionAnswer(answers.action)) {
    return { kind: "block", reason: "Jev returned an invalid action decision. No child was started." };
  }
  if (answers.action.choice === "deny") {
    return { kind: "block", reason: "Jev denied this child launch." };
  }

  if ((risk.score >= RISK_THRESHOLD && !approvedPlan) || answers.action.choice === "planner") {
    const model = highestHealthyModel(PLANNER_MODEL_PRIORITY, healthyModels);
    if (!model)
      return { kind: "block", reason: "No approved planner model is currently healthy. No child was started." };
    return {
      kind: "planner",
      model,
      thinking: thinkingForModel(model, risk.score),
      task: [
        "Planning-only handoff. Do not edit files, run commands, or start other agents.",
        "Analyze the task and return a concrete plan, key risks, assumptions, and verification steps for the parent to review.",
        "Task:",
        input.task,
      ].join("\n\n"),
    };
  }

  if (answers.action.choice !== "allow") {
    return { kind: "block", reason: "Jev did not authorize this child launch." };
  }
  const model = highestHealthyModel(WORKER_MODEL_PRIORITY, healthyModels);
  if (!model)
    return { kind: "block", reason: "No approved worker model is currently healthy. No child was started." };
  return { kind: "worker", model, thinking: thinkingForModel(model, risk.score) };
}

export async function routeSubagentCall(
  input: Record<string, unknown>,
  judge: (
    input: Record<string, unknown>,
    healthyModels: ReadonlySet<string> | undefined,
  ) => Promise<SubagentPolicyAnswers>,
  getHealthyModels?: () => Promise<ReadonlySet<string>>,
): Promise<{ block: true; reason: string } | undefined> {
  const initial = decideSubagentPolicy(input);
  if (initial.kind !== "pending") return applySubagentPolicy(input, initial);

  const healthyModels = await getHealthyModels?.();
  const answers = await judge(input, healthyModels);
  const approvedPlan = input.label === "plan reviewed";
  return applySubagentPolicy(
    input,
    decideSubagentPolicy(input, answers, approvedPlan, healthyModels),
  );
}

export function applySubagentPolicy(
  input: Record<string, unknown>,
  result: SubagentPolicyResult,
): { block: true; reason: string } | undefined {
  if (result.kind === "pass" || result.kind === "pending") return undefined;
  if (result.kind === "block") return { block: true, reason: result.reason };

  input.model = result.thinking ? `${result.model}:${result.thinking}` : result.model;
  input.async = true;
  const options =
    input.options &&
    typeof input.options === "object" &&
    !Array.isArray(input.options)
      ? (input.options as Record<string, unknown>)
      : {};
  input.options = { ...options, agentScope: "user", context: "fresh" };
  if (result.kind === "planner") {
    input.agent = "planner";
    input.task = result.task;
  }
  return undefined;
}
