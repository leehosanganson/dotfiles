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
    commands,
    result: (event: unknown) => handlers.get("tool_result")?.(event, ctx),
    start: (prompt: string, messageType = "user") => handlers.get("before_agent_start")?.({ messageType, prompt }, ctx),
    read: (skill: string, isError = false) => handlers.get("tool_result")?.({
      toolName: "read", input: { path: `/skills/${skill}/SKILL.md` }, isError,
      content: [{ type: "text", text: "guidance" }],
    }, ctx),
    call: (toolName: string, input: unknown) => handlers.get("tool_call")?.({ toolName, input }, ctx),
  };
}

async function launch(h: ReturnType<typeof harness>, agent = "explorer", isError = false) {
  await h.call("subagent", { agent, task: "Investigate a bounded slice" });
  await h.result({ toolName: "subagent", input: { agent }, isError,
    details: { mode: "single", runId: "child-1", asyncId: "child-1", results: [] },
    content: [{ type: "text", text: "Async started" }] });
}

async function ready() {
  const h = harness();
  await h.start("/skill:autopilot Fix");
  for (const skill of ["stage-plan", "stage-build", "delegate"]) await h.read(skill);
  return h;
}

test("does not register either autopilot shortcut", () => {
  const h = harness();
  assert.equal(h.commands.has("autopilot"), false);
  assert.equal(h.commands.has("autopilot-local"), false);
});

test("failed launches and evaluator-only launches do not unlock edits", async () => {
  const h = await ready();
  await launch(h, "worker", true);
  assert.equal((await h.call("write", { path: "app.mjs" }))?.block, true);
  await h.read("stage-test");
  await launch(h, "evaluator");
  assert.equal((await h.call("write", { path: "app.mjs" }))?.block, true);
  await launch(h, "worker");
  assert.equal(await h.call("write", { path: "app.mjs" }), undefined);
});

test("management calls and empty workflow receipts do not count as contributors", async () => {
  const h = await ready();
  for (const input of [{ action: "status" }, { workflow: true }]) {
    await h.call("subagent", input);
    await h.result({ toolName: "subagent", input, details: { runId: "workflow", results: [] }, content: [] });
    assert.equal((await h.call("edit", { path: "app.mjs" }))?.block, true);
  }
  const input = { workflow: true };
  await h.call("subagent", input);
  await h.result({ toolName: "subagent", input, content: [], details: {
    workflowChildren: { children: [{ agent: "worker", runId: "child", state: "running" }] },
  } });
  assert.equal(await h.call("edit", { path: "app.mjs" }), undefined);
});

test("review-only and failed workflow children do not unlock nested edits", async () => {
  const h = await ready();
  for (const children of [
    [{ agent: "evaluator", runId: "review", state: "running" }],
    [{ agent: "worker", runId: "failed", state: "failed" }],
    [{ agent: "worker", state: "pending" }],
  ]) {
    const input = { workflow: true };
    await h.call("subagent", input);
    await h.result({ toolName: "subagent", input, content: [], details: { workflowChildren: { children } } });
    assert.equal((await h.call("edit", { path: "app.mjs" }))?.block, true);
  }
});

test("custom continuation preserves contributor evidence", async () => {
  const h = await ready();
  await launch(h);
  await h.start("completion notice", "custom");
  assert.equal(await h.call("edit", { path: "app.mjs" }), undefined);
});

test("foreground success counts but foreground failure does not", async () => {
  const h = await ready();
  for (const exitCode of [1, 0]) {
    const input = { agent: "worker", task: "Bounded task", async: false };
    await h.call("subagent", input);
    await h.result({ toolName: "subagent", input, content: [], details: {
      mode: "single", results: [{ agent: "worker", exitCode }],
    } });
    assert.equal((await h.call("edit", { path: "app.mjs" }))?.block === true, exitCode !== 0);
  }
});

test("runtime guidance and blocked edits do not advertise a removed exception", async () => {
  const h = await ready();
  const result = await h.start("/skill:autopilot Small fix");
  assert.doesNotMatch(result.message.content, /autopilot-local/);
  for (const skill of ["stage-plan", "stage-build"]) await h.read(skill);
  const blocked = await h.call("edit", { path: "app.mjs" });
  assert.equal(blocked?.block, true);
  assert.doesNotMatch(blocked.reason, /autopilot-local/);
});

test("contributor evidence expires with the user request", async () => {
  const h = await ready();
  await launch(h);
  await h.start("/skill:autopilot Next task");
  for (const skill of ["stage-plan", "stage-build"]) await h.read(skill);
  assert.equal((await h.call("edit", { path: "app.mjs" }))?.block, true);
});

test("child sessions do not require recursive delegation", async () => {
  const previous = process.env.PI_SUBAGENT_CHILD;
  process.env.PI_SUBAGENT_CHILD = "1";
  try {
    const h = await ready();
    assert.equal(await h.call("edit", { path: "app.mjs" }), undefined);
  } finally {
    if (previous === undefined) delete process.env.PI_SUBAGENT_CHILD;
    else process.env.PI_SUBAGENT_CHILD = previous;
  }
});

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

test("normal prompts add no routing hint and read-only actions remain unblocked", async () => {
  const h = harness();
  const result = await h.start("Explain this function");
  assert.equal(result, undefined);
  assert.equal(h.messages.length, 0);
  assert.equal(await h.call("read", { path: "app.mjs" }), undefined);
  assert.equal(await h.call("bash", { command: "git status --short" }), undefined);
});

test("normal edit requests automatically activate and require real skill reads and delegation", async () => {
  const h = harness();
  await h.start("Add search to this project");
  assert.match((await h.call("edit", { path: "app.mjs" }))?.reason ?? "", /autopilot/);
  for (const skill of ["stage-plan", "stage-build"]) await h.read(skill);
  assert.match((await h.call("write", { path: "app.mjs" }))?.reason ?? "", /autopilot/);
  await h.read("autopilot", true);
  assert.equal((await h.call("write", { path: "app.mjs" }))?.block, true);
  await h.read("autopilot");
  assert.match((await h.call("write", { path: "app.mjs" }))?.reason ?? "", /contributor/);
  await h.read("delegate");
  await launch(h);
  assert.equal(await h.call("write", { path: "app.mjs" }), undefined);
});

test("normal delivery attempts activate without affecting read-only commands", async () => {
  const h = harness();
  await h.start("Publish the completed change");
  assert.equal(await h.call("bash", { command: "git diff --check" }), undefined);
  assert.match((await h.call("bash", { command: "git push" }))?.reason ?? "", /autopilot/);
});

test("ordinary child edits do not activate the parent workflow gate", async () => {
  const previous = process.env.PI_SUBAGENT_CHILD;
  process.env.PI_SUBAGENT_CHILD = "1";
  try {
    const h = harness();
    assert.equal(await h.start("Implement assigned slice"), undefined);
    assert.equal(await h.call("edit", { path: "app.mjs" }), undefined);
    await h.read("autopilot");
    assert.match((await h.call("edit", { path: "app.mjs" }))?.reason ?? "", /stage-plan/);
  } finally {
    if (previous === undefined) delete process.env.PI_SUBAGENT_CHILD;
    else process.env.PI_SUBAGENT_CHILD = previous;
  }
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
  assert.match((await h.call("edit", { path: "app.mjs" }))?.reason ?? "", /contributor/);
  await launch(h);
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
  assert.match((await h.call("bash", { command: "git commit -m fix" }))?.reason ?? "", /contributor/);
  await launch(h);
  assert.equal(await h.call("bash", { command: "git commit -m fix" }), undefined);
});

test("missing stage guidance gives a recoverable next action without waiving gates", async () => {
  const h = harness();
  await h.start("/skill:autopilot Fix routing");
  const blocked = await h.call("subagent", { agent: "worker", task: "Inspect docs" });
  assert.equal(blocked?.block, true);
  assert.match(blocked.reason, /recoverable prerequisite/i);
  assert.match(blocked.reason, /same turn/i);
  assert.match(blocked.reason, /no contributor was launched/i);
  await h.read("stage-plan");
  assert.match((await h.call("subagent", { agent: "worker", task: "Inspect docs" }))?.reason ?? "", /delegate/);
  await h.read("delegate");
  assert.equal(await h.call("subagent", { agent: "worker", task: "Inspect docs" }), undefined);
  await h.read("stage-build");
  assert.match((await h.call("edit", { path: "app.mjs" }))?.reason ?? "", /contributor/);
  await launch(h, "worker");
  assert.equal(await h.call("edit", { path: "app.mjs" }), undefined);
});

test("a later user request clears prior stage evidence", async () => {
  const h = harness();
  await h.start("First task");
  for (const skill of ["autopilot", "stage-plan", "stage-build"]) await h.read(skill);
  await h.start("Second task");
  await h.read("autopilot");
  assert.equal((await h.call("edit", { path: "app.mjs" }))?.block, true);
});
