import { test } from "node:test";
import assert from "node:assert/strict";
import adapter, { parseClaudeStream, role } from "./claude.eval-adapter.mts";

test("Claude stream-json gives the session, roles, skills, usage, and cost", () => {
  const events = [
    { type: "system", subtype: "init", session_id: "s1" },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "autopilot" } }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Agent", input: { subagent_type: "Explore" } },
      { type: "tool_use", name: "Agent", input: { subagent_type: "worker" } }, { type: "tool_use", name: "Task", input: {} }] } },
    { type: "assistant", parent_tool_use_id: "x", message: { content: [{ type: "tool_use", name: "Read", input: {} }] } },
    { type: "result", subtype: "success", is_error: false, result: "Fixed.", total_cost_usd: 0.42, duration_ms: 61_400, num_turns: 9,
      modelUsage: { "claude-x": { inputTokens: 10, cacheCreationInputTokens: 5, cacheReadInputTokens: 100, outputTokens: 7, costUSD: 0.4 } } },
  ];
  const out = parseClaudeStream(`${events.map((e) => JSON.stringify(e)).join("\n")}\nnot json\n`);
  assert.equal(out.sessionId, "s1");
  assert.equal(out.status, "done");
  assert.equal(out.error, undefined);
  assert.equal(out.finalText, "Fixed.");
  assert.deepEqual(out.subagents, ["explorer", "worker", "worker"]);
  assert.deepEqual(out.skills, ["autopilot"]);
  assert.deepEqual(out.tools, { Skill: 1, Agent: 2, Task: 1, Read: 1 });
  assert.equal(out.costUsd, 0.42);
  assert.equal(out.durationS, 61);
  assert.equal(out.turns, 9);
  assert.deepEqual(out.usage["claude-x"], { input: 15, cacheRead: 100, output: 7, costUsd: 0.4 });
});

test("a missing or failed result event is an error", () => {
  assert.equal(parseClaudeStream("").status, "error");
  const budget = parseClaudeStream(JSON.stringify({ type: "result", subtype: "error_max_budget_usd", is_error: true }));
  assert.equal(budget.status, "error");
  assert.equal(budget.error, "error_max_budget_usd");
});

test("built-in subagent types map to shared roles", () => {
  assert.equal(role("general-purpose"), "worker");
  assert.equal(role("Plan"), "planner");
  assert.equal(role("evaluator"), "evaluator");
  assert.equal(role(), "worker");
});

test("the adapter strips the calling session's variables and names its Langfuse config", () => {
  assert.equal(adapter.name, "claude");
  assert.ok(adapter.sessionVars?.includes("CLAUDECODE"));
  assert.match(adapter.langfuseConfig ?? "", /langfuse\.json$/);
});
