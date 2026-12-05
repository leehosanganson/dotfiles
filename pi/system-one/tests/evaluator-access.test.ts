import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import evaluatorAccessExtension from "../src/evaluator-access.ts";

test("configured skills root permits references but not private files or siblings", () => {
  const root = mkdtempSync(join(tmpdir(), "pi-evaluator-skills-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  try {
    const agent = join(root, "agent");
    const references = join(agent, "skills", "example", "references");
    const project = join(root, "project");
    mkdirSync(references, { recursive: true });
    mkdirSync(project);
    writeFileSync(join(references, "guide.md"), "Safe reference");
    writeFileSync(join(references, "auth.json"), "{}");
    writeFileSync(join(agent, "settings.json"), "{}");
    process.env.PI_CODING_AGENT_DIR = agent;
    let handler: any;
    evaluatorAccessExtension({ on: (_event, callback) => { handler = callback; } });
    const check = (path: string) => handler({ toolName: "read", input: { path } }, { cwd: project });
    assert.equal(check(join(references, "guide.md")), undefined);
    assert.equal(check(join(references, "auth.json"))?.block, true);
    assert.equal(check(join(agent, "settings.json"))?.block, true);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test("global evaluator access has no task-specific source or project grants", () => {
  let handler: any;
  evaluatorAccessExtension({ on: (_event, callback) => { handler = callback; } });
  const cwd = fileURLToPath(new URL("../../../", import.meta.url));
  const check = (toolName: string, path: string) => handler({ toolName, input: { path } }, { cwd });
  assert.equal(check("read", "pi/README.md"), undefined);
  for (const path of [
    "pi/.pi/agent/extensions/todo.ts", "pi/.pi/agent/extensions/autopilot.ts",
    "pi/.pi/agent/tests/todo.test.ts", "pi/.pi/agent/settings.json",
    "pi/.pi/agent/auth.json", ".pi/long-tasks-review.txt",
    ".env", "auth.json", "sessions/run.jsonl",
    "/home/ansonlee/repo/homelab.worktrees/cilium-steady-state/README.md",
  ]) assert.equal(check("read", path)?.block, true, path);
  assert.equal(check("write", "pi/README.md")?.block, true);
  assert.equal(check("ls", ".pi")?.block, true);
});
