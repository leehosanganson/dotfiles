import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { proposeCorrection } from "../src/correction-worktree.ts";

const path = "ai/.config/ai/skills/plan/SKILL.md";
const edit = {
  path,
  before: "Check the plan.",
  after: "Check the plan before editing.",
};

test("only an exact, scoped proposal creates an isolated uncommitted diff", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "correction-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "dotfiles");
  mkdirSync(join(root, path, ".."), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  git("init", "-q");
  writeFileSync(join(root, path), edit.before);
  writeFileSync(join(root, "private"), "private content");
  git("add", ".");
  git(
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "base",
  );
  writeFileSync(join(root, path), "live changes");
  const controller = new AbortController();
  const run = (proposal: unknown) =>
    proposeCorrection(
      root,
      "No, use /plan first",
      controller.signal,
      async (prompt) => {
        assert.match(prompt, /Check the plan/);
        assert.doesNotMatch(prompt, /private content|live changes/);
        return JSON.stringify(proposal);
      },
    );
  for (const invalid of [
    null,
    { ...edit, path: "../private" },
    { ...edit, before: "missing" },
  ]) {
    assert.equal(await run(invalid), undefined);
  }
  assert.equal(git("worktree", "list").trim().split("\n").length, 1);
  const result = await run({
    ...edit,
    summary: "Check the plan\nbefore editing.",
  });
  assert.ok(result);
  assert.equal(result.path, path);
  assert.equal(result.summary, "Check the plan before editing.");
  const { tree } = result;
  assert.equal(readFileSync(join(tree, path), "utf8"), edit.after);
  assert.equal(readFileSync(join(root, path), "utf8"), "live changes");
  assert.equal(git("-C", tree, "diff", "--name-only").trim(), path);
  assert.equal(git("-C", tree, "rev-parse", "HEAD"), git("rev-parse", "HEAD"));
  assert.equal(await run(edit), undefined);
});
