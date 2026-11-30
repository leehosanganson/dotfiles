import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideAgentAction, decideInitialTaskRoute } from "../src/action-policy.ts";

describe("agent tool action gate", () => {
  it("routes simple tasks locally, independent work in parallel, and high-risk tasks to planning", () => {
    const route = (choice: string, riskScore: number) => decideInitialTaskRoute({
      route: { type: "choice", choice },
      risk: { type: "score", score: riskScore, confidence: 0.9 },
    });
    assert.equal(route("stay", 0.1), "stay");
    assert.equal(route("parallel", 0.2), "parallel");
    assert.equal(route("stay", 0.9), "planner");
    assert.equal(route("unknown", 0.1), undefined);
  });

  it("allows a low-risk tool call only after a valid explicit decision", () => {
    assert.deepEqual(
      decideAgentAction({
        risk: { type: "score", score: 0.1, confidence: 0.8 },
        action: { type: "choice", choice: "allow", confidence: 0.8 },
      }),
      { kind: "allow" },
    );
  });

  it("sends high-risk calls to planning instead of executing them", () => {
    assert.equal(
      decideAgentAction({
        risk: { type: "score", score: 0.9, confidence: 0.99 },
        action: { type: "choice", choice: "allow", confidence: 0.99 },
      }).kind,
      "planner",
    );
  });

  it("blocks an explicit refusal and malformed or missing decisions", () => {
    assert.equal(
      decideAgentAction({
        risk: { type: "score", score: 0.1, confidence: 0.9 },
        action: { type: "choice", choice: "deny", confidence: 0.9 },
      }).kind,
      "block",
    );
    assert.equal(decideAgentAction(undefined).kind, "block");
    assert.equal(
      decideAgentAction({
        risk: { type: "score", score: 1.1, confidence: 0.9 },
        action: { type: "choice", choice: "allow", confidence: 0.9 },
      }).kind,
      "block",
    );
    assert.equal(
      decideAgentAction({
        risk: { type: "score", score: 0.1, confidence: 1.1 },
        action: { type: "choice", choice: "allow", confidence: 0.9 },
      }).kind,
      "block",
    );
  });
});
