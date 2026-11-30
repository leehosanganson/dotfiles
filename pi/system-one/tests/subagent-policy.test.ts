import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PLANNER_MODEL,
  PLANNER_MODEL_PRIORITY,
  RISK_THRESHOLD,
  WORKER_MODEL_PRIORITY,
  decideSubagentPolicy,
  routeSubagentCall,
} from "../src/subagent-policy.ts";

const lowRiskAnswers = {
  risk: { type: "score", score: 0.2, confidence: 0.9 },
  action: { type: "choice", choice: "allow", confidence: 0.9 },
};
const healthyModels = new Set([...WORKER_MODEL_PRIORITY, ...PLANNER_MODEL_PRIORITY]);
const launch = (): Record<string, unknown> => ({ agent: "worker", task: "Read and summarize a small file." });

describe("Jev subagent routing policy", () => {
  it("prioritizes ChatGPT models before OpenRouter fallbacks", () => {
    assert.deepEqual(WORKER_MODEL_PRIORITY.slice(0, 3), [
      "litellm/chatgpt/gpt-6.2-sol",
      "litellm/chatgpt/gpt-6-luna",
      "litellm/chatgpt/gpt-6.2-astra",
    ]);
    assert.deepEqual(PLANNER_MODEL_PRIORITY, [
      "litellm/chatgpt/gpt-6.2-sol",
      "litellm/chatgpt/gpt-6.2-astra",
      "litellm/chatgpt/gpt-6-luna",
      "litellm/openrouter/gpt-6-luna",
      "litellm/openrouter/deepseek-v4-flash",
      "litellm/unsloth/qwen-3.8",
    ]);
  });

  it("limits Sol and Astra to low or medium thinking and keeps Luna at medium", () => {
    const route = (score: number, model: string) => decideSubagentPolicy(
      launch(),
      { ...lowRiskAnswers, risk: { type: "score", score, confidence: 0.9 } },
      false,
      new Set([model]),
    );

    assert.deepEqual(route(0.2, "litellm/chatgpt/gpt-6.2-sol"), {
      kind: "worker", model: "litellm/chatgpt/gpt-6.2-sol", thinking: "low",
    });
    assert.deepEqual(route(0.5, "litellm/chatgpt/gpt-6.2-sol"), {
      kind: "worker", model: "litellm/chatgpt/gpt-6.2-sol", thinking: "medium",
    });
    assert.deepEqual(route(0.2, "litellm/chatgpt/gpt-6.2-astra"), {
      kind: "worker", model: "litellm/chatgpt/gpt-6.2-astra", thinking: "low",
    });
    assert.deepEqual(route(0.5, "litellm/chatgpt/gpt-6.2-astra"), {
      kind: "worker", model: "litellm/chatgpt/gpt-6.2-astra", thinking: "medium",
    });
    assert.deepEqual(route(0.2, "litellm/chatgpt/gpt-6-luna"), {
      kind: "worker", model: "litellm/chatgpt/gpt-6-luna", thinking: "medium",
    });
    assert.deepEqual(route(0.2, "litellm/openrouter/gpt-6-luna"), {
      kind: "worker", model: "litellm/openrouter/gpt-6-luna", thinking: "medium",
    });
  });

  it("routes a low-risk child to the highest-priority healthy model in the background", async () => {
    const input = launch();
    let calls = 0;
    const block = await routeSubagentCall(input, async (received) => {
      calls++;
      assert.equal(received.task, input.task);
      return lowRiskAnswers;
    }, async () => healthyModels);

    assert.equal(block, undefined);
    assert.equal(calls, 1);
    assert.equal(input.model, `${WORKER_MODEL_PRIORITY[0]}:low`);
    assert.equal(input.async, true);
    assert.equal((input.options as Record<string, unknown>).agentScope, "user");
    assert.equal((input.options as Record<string, unknown>).context, "fresh");
  });

  it("routes high-risk work to the first healthy planner model despite low confidence", () => {
    const result = decideSubagentPolicy(
      launch(),
      { ...lowRiskAnswers, risk: { type: "score", score: RISK_THRESHOLD, confidence: 0.01 } },
      false,
      healthyModels,
    );
    assert.equal(result.kind, "planner");
    if (result.kind !== "planner") return;
    assert.equal(result.model, PLANNER_MODEL);
    assert.equal(result.thinking, "medium");
    assert.equal(result.model, "litellm/chatgpt/gpt-6.2-sol");
    const fallback = decideSubagentPolicy(
      launch(),
      { ...lowRiskAnswers, risk: { type: "score", score: RISK_THRESHOLD, confidence: 0.95 } },
      false,
      new Set([...healthyModels].filter((model) => model !== "litellm/chatgpt/gpt-6.2-sol")),
    );
    assert.equal(fallback.kind, "planner");
    if (fallback.kind === "planner") assert.equal(fallback.model, "litellm/chatgpt/gpt-6.2-astra");
    assert.match(result.task, /Planning-only handoff/);
    assert.match(result.task, /Do not edit files/);
    assert.match(result.task, /Read and summarize a small file/);
  });

  it("allows the parent to continue after marking the plan reviewed", async () => {
    const input: Record<string, unknown> = { ...launch(), label: "plan reviewed" };
    const block = await routeSubagentCall(input, async () => ({
      ...lowRiskAnswers,
      risk: { type: "score", score: 0.9, confidence: 0.9 },
    }), async () => healthyModels);
    assert.equal(block, undefined);
    assert.equal(input.agent, "worker");
    assert.equal(input.model, `${WORKER_MODEL_PRIORITY[0]}:medium`);
  });

  it("blocks when no healthy worker or planner model is reported", () => {
    const worker = decideSubagentPolicy(launch(), lowRiskAnswers, false, new Set());
    assert.equal(worker.kind, "block");
    const planner = decideSubagentPolicy(
      launch(),
      { ...lowRiskAnswers, risk: { type: "score", score: 0.9, confidence: 0.9 } },
      false,
      new Set(),
    );
    assert.equal(planner.kind, "block");
  });

  it("blocks malformed risk or action decisions and does not require a confidence threshold", () => {
    const lowConfidence = decideSubagentPolicy(
      launch(),
      { ...lowRiskAnswers, risk: { type: "score", score: 0.1, confidence: 0.01 } },
      false,
      healthyModels,
    );
    assert.equal(lowConfidence.kind, "worker");

    const malformedRisk = decideSubagentPolicy(
      launch(),
      { ...lowRiskAnswers, risk: { type: "score", score: Number.NaN, confidence: 0.9 } },
      false,
      healthyModels,
    );
    assert.equal(malformedRisk.kind, "block");
    const denied = decideSubagentPolicy(
      launch(),
      { ...lowRiskAnswers, action: { type: "choice", choice: "deny", confidence: 0.9 } },
      false,
      healthyModels,
    );
    assert.equal(denied.kind, "block");
  });

  it("blocks package actions that could launch or modify worker execution", () => {
    assert.equal(decideSubagentPolicy({ action: "resume", id: "run-1" }).kind, "block");
  });

  it("blocks composite launches so each child must be separately judged", async () => {
    const input = { tasks: [{ agent: "worker", task: "Do work" }] };
    let judged = false;
    const block = await routeSubagentCall(input, async () => {
      judged = true;
      return lowRiskAnswers;
    }, async () => healthyModels);
    assert.equal(judged, false);
    assert.equal(block?.block, true);
    assert.match(block?.reason ?? "", /one child at a time/);
  });

  it("routes package status actions through the decision model", async () => {
    const input = { action: "status" };
    let judged = false;
    const block = await routeSubagentCall(input, async () => {
      judged = true;
      return lowRiskAnswers;
    });
    assert.equal(judged, true);
    assert.equal(block, undefined);
  });
});
