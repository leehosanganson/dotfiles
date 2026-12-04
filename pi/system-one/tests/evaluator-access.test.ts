import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import evaluatorAccessExtension from "../src/evaluator-access.ts";

test("task-specific evaluator access permits only approved hidden source and evidence files", () => {
  let handler: any;
  evaluatorAccessExtension({ on: (_event, callback) => { handler = callback; } });
  const cwd = fileURLToPath(new URL("../../../", import.meta.url));
  const check = (toolName: string, path: string) => handler({ toolName, input: { path } }, { cwd });
  for (const path of [
    "pi/.pi/agent/extensions/todo.ts",
    "pi/.pi/agent/extensions/autopilot.ts",
    "pi/.pi/agent/tests/todo.test.ts",
  ]) {
    assert.equal(check("read", path), undefined, path);
    assert.equal(check("write", path)?.block, true, path);
  }
  for (const path of [
    "pi/.pi/agent/models.json", "pi/.pi/agent/settings.json",
    "pi/.pi/agent/auth.json", ".pi/other-review.txt",
    ".env", "auth.json", "sessions/run.jsonl",
  ]) assert.equal(check("read", path)?.block, true, path);
  assert.equal(check("ls", "pi/.pi/agent/extensions")?.block, true);
  assert.equal(check("ls", ".pi")?.block, true);
});
