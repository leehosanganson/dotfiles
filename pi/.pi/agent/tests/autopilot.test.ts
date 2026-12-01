import assert from "node:assert/strict";
import test from "node:test";
import registerAutopilot from "../extensions/autopilot.ts";

function harness() {
  const handlers = new Map<string, any>();
  const commands = new Map<string, any>();
  const receipts: unknown[] = [];
  const messages: any[] = [];
  registerAutopilot({
    appendEntry: (type: string, data: unknown) => receipts.push({ type, data }),
    on: (name: string, handler: unknown) => handlers.set(name, handler),
    registerCommand: (name: string, command: unknown) => commands.set(name, command),
    sendUserMessage: () => {},
    sendMessage: (message: unknown) => messages.push(message),
  } as never);
  const ctx = { sessionManager: { getBranch: () => [] }, ui: { notify: () => {} } };
  return {
    receipts,
    messages,
    result: (event: unknown) => handlers.get("tool_result")?.(event, ctx),
    start: (prompt: string) => handlers.get("before_agent_start")?.({ messageType: "user", prompt }, ctx),
    read: (skill: string, isError = false) => handlers.get("tool_result")?.({
      toolName: "read", input: { path: `/skills/${skill}/SKILL.md` }, isError,
      content: [{ type: "text", text: "guidance" }],
    }, ctx),
    call: (toolName: string, input: unknown) => handlers.get("tool_call")?.({ toolName, input }, ctx),
  };
}

test("nested test calls retain actual output without treating failed commands as passing", async () => {
  const h = harness();
  await h.start('/skill:autopilot Fix');
  await h.result({ toolName: "bash", toolCallId: "outer/1", input: { command: "node --test" },
    content: [{ type: "text", text: "tests 3\nfail 1\nCommand exited with code 1" }], isError: true });
  assert.deepEqual(h.receipts, [{ type: "autopilot-test-result", data: {
    toolCallId: "outer/1", command: "node --test", ok: false,
    output: "tests 3\nfail 1\nCommand exited with code 1",
  } }]);
});

test("normal discovery receives runtime guidance exactly once on activation", async () => {
  const h = harness();
  await h.start("Fix a bug");
  await h.read("autopilot", true);
  assert.equal(h.messages.length, 0);
  await h.read("autopilot");
  await h.read("autopilot");
  assert.equal(h.messages.length, 1);
  assert.match(h.messages[0].content, /code-review/);
  assert.match(h.messages[0].content, /documentation/);
});

test("ordinary requests are unaffected until Autopilot is loaded", async () => {
  const h = harness();
  await h.start("Explain this function");
  assert.equal(await h.call("edit", { path: "app.mjs" }), undefined);
});

test("Autopilot blocks mutation until Plan and Build guidance are loaded", async () => {
  const h = harness();
  await h.start("Implement this feature");
  await h.read("autopilot");
  assert.match((await h.call("edit", { path: "app.mjs" }))?.reason ?? "", /stage-plan/);
  await h.read("stage-plan");
  assert.match((await h.call("write", { path: "app.mjs" }))?.reason ?? "", /stage-build/);
  await h.read("stage-build", true);
  assert.equal((await h.call("write", { path: "app.mjs" }))?.block, true);
  await h.read("stage-build");
  assert.equal(await h.call("edit", { path: "app.mjs" }), undefined);
});

test("Autopilot requires Test before evaluator and Deploy before commit", async () => {
  const h = harness();
  await h.start("Implement a fix");
  for (const skill of ["autopilot", "stage-plan", "stage-build", "delegate"]) await h.read(skill);
  assert.equal((await h.call("subagent", { agent: "evaluator", task: "Review" }))?.block, true);
  await h.read("stage-test");
  assert.equal(await h.call("subagent", { agent: "evaluator", task: "Review" }), undefined);
  assert.equal((await h.call("bash", { command: "git commit -m fix" }))?.block, true);
  await h.read("stage-deploy");
  assert.equal(await h.call("bash", { command: "git commit -m fix" }), undefined);
});

test("a later user request clears prior stage evidence", async () => {
  const h = harness();
  await h.start("First task");
  for (const skill of ["autopilot", "stage-plan", "stage-build"]) await h.read(skill);
  await h.start("Second task");
  await h.read("autopilot");
  assert.equal((await h.call("edit", { path: "app.mjs" }))?.block, true);
});
