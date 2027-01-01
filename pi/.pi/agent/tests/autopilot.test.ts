import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import registerAutopilot from "../extensions/autopilot.ts";

const agentDir = join(import.meta.dirname, "..");
function harness(cwd = agentDir) {
  const pathFor = (skill: string) => join(cwd, "skills", skill, "SKILL.md");
  const history: any[] = [];
  const ctx = { cwd, sessionManager: { buildSessionProjection: () => ({ messages: history }) } };
  const handlers = new Map<string, any>();
  const messages: any[] = [];
  const receipts: unknown[] = [];
  registerAutopilot({
    getCommands: () => ["autopilot", "stage-plan", "stage-build", "stage-test", "stage-deploy", "delegate"].map(skill => ({
      name: `skill:${skill}`, source: "skill", sourceInfo: { path: pathFor(skill) },
    })),
    on: (name: string, handler: unknown) => handlers.set(name, handler),
    sendMessage: (message: unknown) => messages.push(message),
    appendEntry: (type: string, data: unknown) => receipts.push({ type, data }),
  } as never);
  return {
    messages, receipts,
    start: (prompt: string, messageType = "user") => handlers.get("before_agent_start")?.({ messageType, prompt }, ctx),
    history,
    project: (messages = history) => handlers.get("context")?.({ messages }, { cwd }),
    abort: () => handlers.get("agent_before_settle")?.({ outcome: "aborted" }),
    read(skill: string, isError = false, text = readFileSync(pathFor(skill), "utf8"), path = pathFor(skill)) {
      const id = String(history.length);
      const input = { path };
      const result = { toolName: "read", toolCallId: id, isError, content: [{ type: "text", text }] };
      history.push({ role: "assistant", content: [{ type: "toolCall", id, name: "read", arguments: input }] },
        { role: "toolResult", ...result });
      handlers.get("tool_result")?.({ ...result, input }, ctx);
    },
    call: (toolName: string, input: unknown) => handlers.get("tool_call")?.({ toolName, input }, ctx),
    result: (event: unknown, ctx?: unknown) => handlers.get("tool_result")?.(event, ctx),
  };
}

test("ordinary small edits do not activate a lifecycle or require delegation", () => {
  const h = harness();
  assert.equal(h.start("Fix this typo"), undefined);
  assert.equal(h.call("edit", { path: "README.md" }), undefined);
  assert.equal(h.call("write", { path: "note.md" }), undefined);
  assert.equal(h.messages.length, 0);
});

test("only an exact projected custom guide suppresses prompt injection", () => {
  const h = harness();
  const prompt = "/skill:autopilot Fix";
  const guide = h.start(prompt).message;
  h.history.push({ role: "custom", ...guide });
  assert.equal(h.start(prompt), undefined);
  assert.match(h.call("edit", {}).reason, /stage-plan/);
  h.history[0].content += " changed";
  assert.deepEqual(h.start(prompt).message, guide);
  h.history[0] = { role: "custom", ...guide, customType: "other" };
  assert.deepEqual(h.start(prompt).message, guide);
  h.history.length = 0;
  assert.deepEqual(h.start(prompt).message, guide);
});

test("tool activation reuses a projected guide without bypassing gates", () => {
  const h = harness();
  const guide = h.start("/skill:autopilot Fix").message;
  h.history.push({ role: "custom", ...guide });
  h.start("Continue");
  h.read("autopilot");
  assert.match(h.call("edit", {}).reason, /stage-plan/);
  h.start("Publish");
  assert.match(h.call("bash", { command: "git push" }).reason, /missing: \/autopilot/);
  assert.equal(h.messages.length, 0);
  h.history.length = 0;
  h.start("Continue");
  h.read("autopilot");
  assert.deepEqual(h.messages, [guide]);
});

test("loading Autopilot activates stage checks without forcing a contributor", () => {
  const h = harness();
  h.start("Refactor settings");
  h.read("autopilot", true);
  assert.equal(h.messages.length, 0);
  h.read("autopilot");
  h.read("autopilot");
  assert.equal(h.messages.length, 1);
  assert.match(h.call("edit", {})?.reason ?? "", /stage-plan/);
  h.read("stage-plan");
  assert.match(h.call("write", {})?.reason ?? "", /stage-build/);
  h.read("stage-build", true);
  assert.equal(h.call("write", {})?.block, true);
  h.read("stage-build");
  assert.equal(h.call("write", {}), undefined);
  assert.match(h.messages[0].content, /shared Autopilot policy/);
});

test("delivery activates stage checks but read-only commands remain available", () => {
  const h = harness();
  h.start("Publish authorized changes");
  assert.equal(h.call("bash", { command: "git diff --check" }), undefined);
  assert.equal(h.call("bash", { command: "git push" })?.block, true);
  for (const skill of ["autopilot", "stage-plan", "stage-build", "stage-test"]) h.read(skill);
  assert.match(h.call("bash", { command: "git push" })?.reason ?? "", /stage-deploy/);
  h.read("stage-deploy");
  assert.equal(h.call("bash", { command: "git push" }), undefined);
});

test("child and delegated worker sessions do not auto-activate on delivery", () => {
  for (const env of [{ PI_SUBAGENT_CHILD: "1" }, { PI_DELEGATE_DEPTH: "1" }]) {
    Object.assign(process.env, env);
    try {
      const h = harness();
      h.start("Fix the bug and commit locally");
      assert.equal(h.call("bash", { command: "git commit -m fix" }), undefined);
      assert.equal(h.call("edit", { path: "a.mjs" }), undefined);
      h.read("autopilot");
      assert.equal(h.call("bash", { command: "git commit -m fix" })?.block, true, "explicitly loaded Autopilot still applies");
    } finally {
      for (const key of Object.keys(env)) delete process.env[key];
    }
  }
});

test("delegation and review require applicable guidance in an active workflow", () => {
  const h = harness();
  h.start("/skill:autopilot Fix");
  assert.match(h.call("subagent", { agent: "worker" })?.reason ?? "", /stage-plan/);
  h.read("stage-plan");
  assert.match(h.call("subagent", { agent: "worker" })?.reason ?? "", /delegate/);
  h.read("delegate");
  assert.equal(h.call("subagent", { agent: "worker" }), undefined);
  assert.match(h.call("subagent", { agent: "evaluator" })?.reason ?? "", /stage-build/);
  h.read("stage-build");
  assert.match(h.call("subagent", { agent: "evaluator" })?.reason ?? "", /stage-test/);
  h.read("stage-test");
  assert.equal(h.call("subagent", { agent: "evaluator" }), undefined);
});

test("custom continuation retains guidance but a new request needs projected evidence", () => {
  const h = harness();
  h.start("/skill:autopilot Fix");
  h.read("stage-plan");
  h.read("stage-build");
  h.start("completion notice", "custom");
  assert.equal(h.call("edit", {}), undefined);
  h.start("/skill:autopilot Next task");
  assert.match(h.call("edit", {})?.reason ?? "", /stage-plan/);
});

test("projected full reads survive new prompts without carrying activation", () => {
  const h = harness();
  h.start("/skill:autopilot Fix");
  h.read("stage-plan");
  h.read("stage-build");
  h.start("Ordinary request");
  h.project();
  assert.equal(h.call("subagent", { agent: "worker" }), undefined);
  h.start("/skill:autopilot Next");
  h.project();
  assert.equal(h.call("edit", {}), undefined);
  assert.match(h.call("subagent", { agent: "worker" })?.reason, /delegate/);
  h.project(h.history.slice(2));
  assert.match(h.call("edit", {})?.reason, /stage-plan/);
});

test("only matching complete read results in this session count", () => {
  const h = harness();
  h.start("/skill:autopilot Fix");
  h.read("stage-plan", true);
  h.read("stage-plan", false, "---");
  h.read("stage-plan", false, undefined, "/unregistered/stage-plan/SKILL.md");
  h.project();
  assert.match(h.call("edit", {})?.reason, /stage-plan/);
  h.read("stage-plan");
  const child = harness();
  child.start("/skill:autopilot Fix");
  child.project(h.history);
  assert.match(child.call("edit", {})?.reason, /stage-plan/);
  h.abort();
  h.start("/skill:autopilot Next");
  h.project();
  assert.match(h.call("edit", {})?.reason, /stage-plan/);
});

test("nested reads remain usable in the same request but do not carry over", () => {
  const h = harness();
  h.start("/skill:autopilot Fix");
  const path = join(agentDir, "skills/stage-plan/SKILL.md");
  h.result({ toolName: "read", toolCallId: "outer/1", parentToolCallId: "outer", input: { path },
    content: [{ type: "text", text: readFileSync(path, "utf8") }], isError: false }, { cwd: agentDir });
  h.project([{ role: "toolResult", toolName: "codemode", toolCallId: "outer", isError: false, content: [] }]);
  assert.match(h.call("edit", {})?.reason, /stage-build/);
  h.start("/skill:autopilot Next");
  h.project();
  assert.match(h.call("edit", {})?.reason, /stage-plan/);
});

test("registered cwd skills must remain complete and current", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "autopilot-skills-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, "skills", "stage-plan");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "SKILL.md");
  writeFileSync(path, "plan A");
  const h = harness(cwd);
  h.start("/skill:autopilot Fix");
  h.read("stage-plan");
  h.start("/skill:autopilot Next");
  h.project();
  assert.match(h.call("edit", {})?.reason, /stage-build/);
  writeFileSync(path, "plan B");
  assert.match(h.call("edit", {})?.reason, /stage-plan/);
  h.read("stage-plan");
  assert.match(h.call("edit", {})?.reason, /stage-build/);
  rmSync(path);
  assert.match(h.call("edit", {})?.reason, /stage-plan/);
});

test("failed nested test results retain their actual output", () => {
  const h = harness();
  h.start("/skill:autopilot Fix");
  h.result({ toolName: "bash", toolCallId: "outer/1", input: { command: "node --test" },
    content: [{ type: "text", text: "tests 3\nfail 1\nCommand exited with code 1" }], isError: true });
  assert.deepEqual(h.receipts, [{ type: "autopilot-test-result", data: {
    toolCallId: "outer/1", command: "node --test", ok: false,
    output: "tests 3\nfail 1\nCommand exited with code 1",
  } }]);
});

test("test output redirected to a project file is kept in the receipt", (t) => {
  const root = mkdtempSync(join(tmpdir(), "autopilot-receipt-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  writeFileSync(join(root, "outside.txt"), "tests 9\nfail 0\n");
  mkdirSync(cwd);
  writeFileSync(join(cwd, "review.txt"), "diff\ntests 4\nfail 0\n");
  const h = harness();
  h.start("/skill:autopilot Fix");
  const run = (command: string) => h.result({ toolName: "bash", toolCallId: command, input: { command },
    content: [{ type: "text", text: "(no output)" }], isError: false }, { cwd });
  run("set -e; { git diff; node --test; } > review.txt 2>&1");
  run("node --test >> ../outside.txt");
  const outputs = h.receipts.map((receipt: any) => receipt.data.output);
  assert.equal(outputs[0], "(no output)\n--- review.txt ---\ndiff\ntests 4\nfail 0\n");
  assert.equal(outputs[1], "(no output)");
});

test("a grouped test run redirected from a nested call without context is still captured", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "autopilot-receipt-"));
  const previous = process.cwd();
  t.after(() => { process.chdir(previous); rmSync(cwd, { recursive: true, force: true }); });
  process.chdir(cwd);
  writeFileSync(join(cwd, ".cart-review.txt"), "tests 5\nfail 0\n");
  const h = harness();
  h.start("/skill:autopilot Fix");
  const command = "set -eC; { git diff; node --test; git status --short; } > .cart-review.txt";
  h.result({ toolName: "bash", toolCallId: "outer/2", input: { command },
    content: [{ type: "text", text: "(no output)" }], isError: false }, undefined);
  assert.equal((h.receipts[0] as any).data.output, "(no output)\n--- .cart-review.txt ---\ntests 5\nfail 0\n");
});
