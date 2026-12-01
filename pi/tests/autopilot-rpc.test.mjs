import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingRuns } from "./autopilot-rpc.mjs";

test("RPC stays open for async workflows and closes only after matching completion", () => {
  const entries = [{ message: { role: "toolResult", toolName: "subagent", details: { asyncId: "workflow-1" } } }];
  assert.deepEqual([...pendingRuns(entries)], ["workflow-1"]);
  entries.push({ customType: "subagent-incremental-child-notify", details: { outcome: "completed" } });
  assert.equal(pendingRuns(entries).size, 1);
  entries.push({ customType: "subagent-notify", details: { runs: [{ runId: "other", status: "completed" }] } });
  assert.equal(pendingRuns(entries).size, 1);
  entries.push({ customType: "subagent-notify", details: { runs: [{ runId: "workflow-1", status: "completed" }] } });
  assert.equal(pendingRuns(entries).size, 0);
});

test("failed launches do not keep an RPC run alive", () => {
  assert.equal(pendingRuns([{ message: { role: "toolResult", toolName: "subagent", isError: true,
    details: { asyncId: "not-started" } } }]).size, 0);
});
