import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkStack } from "../scripts/check-stack.mjs";

const skill = (name, body = "") => `---\nname: ${name}\ndescription: Does ${name}.\n---\n\n${body}\n`;

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), "stack-"));
  const all = {
    "skills/autopilot/SKILL.md": skill("autopilot", "- Playbook: `fix` ([playbook](references/playbooks/fix.md))"),
    "skills/autopilot/references/playbooks/fix.md": "# Fix\n",
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test("a consistent tree passes", () => {
  const root = tree({ "skills/plan/SKILL.md": skill("plan", "Use `/autopilot`, `Playbook: fix`, and `/tmp`.") });
  assert.deepEqual(checkStack(root), []);
});

test("unknown skill and playbook references are reported", () => {
  const root = tree({ "skills/plan/SKILL.md": skill("plan", "Use `/nope` and `Playbook: research`.") });
  assert.deepEqual(checkStack(root), [
    "skills/plan/SKILL.md: unknown skill /nope",
    "skills/plan/SKILL.md: unknown playbook research",
  ]);
});

test("frontmatter name must match its directory and a description must exist", () => {
  const root = tree({ "skills/plan/SKILL.md": "---\nname: planner\n---\n\nBody.\n" });
  assert.deepEqual(checkStack(root), [
    'skills/plan/SKILL.md: frontmatter name "planner" does not match directory "plan"',
    "skills/plan/SKILL.md: missing description",
  ]);
});

test("a folded multi-line description counts as present", () => {
  const root = tree({ "skills/plan/SKILL.md": "---\nname: plan\ndescription: >-\n  Plans work.\n---\n\nBody.\n" });
  assert.deepEqual(checkStack(root), []);
});

test("a playbook file missing from the router is reported", () => {
  const root = tree({ "skills/autopilot/references/playbooks/orphan.md": "# Orphan\n" });
  assert.deepEqual(checkStack(root), ['skills/autopilot/SKILL.md: playbook "orphan" is not listed in the router']);
});

test("broken relative links are reported and anchors and URLs are ignored", () => {
  const root = tree({ "skills/plan/SKILL.md": skill("plan", "[a](missing.md) [b](#x) [c](https://example.com) [d](../autopilot/SKILL.md#y)") });
  assert.deepEqual(checkStack(root), ["skills/plan/SKILL.md: broken link missing.md"]);
});

test("vendor terms are reported in skills and agent bodies but not agent frontmatter or legal files", () => {
  const root = tree({
    "skills/plan/SKILL.md": skill("plan", "Ask Claude to plan."),
    "agents/worker.md": "---\nname: worker\nmodel: haiku\n---\n\nUse the sonnet tier.\n",
    "THIRD_PARTY_NOTICES.md": "Upstream mentions OpenAI.\n",
  });
  assert.deepEqual(checkStack(root), [
    'agents/worker.md: vendor term "sonnet" on line 6',
    'skills/plan/SKILL.md: vendor term "Claude" on line 6',
  ]);
});

test("placeholders, fenced examples, and CRLF frontmatter are accepted", () => {
  const root = tree({
    "skills/plan/SKILL.md": "---\r\nname: \"plan\"\r\ndescription: Plans.\r\n---\r\n\r\nName skills as `/skill-name` and `Playbook: name`.\r\n\r\n```\r\n`/example` Playbook: sample [x](nowhere.md)\r\n```\r\n",
  });
  assert.deepEqual(checkStack(root), []);
});

test("a skill directory without SKILL.md and an empty block description are reported", () => {
  const root = tree({ "skills/ghost/notes.md": "# Notes\n", "skills/plan/SKILL.md": "---\nname: plan\ndescription: |\n---\n\nBody.\n" });
  assert.deepEqual(checkStack(root).sort(), ["skills/ghost: skill directory has no SKILL.md", "skills/plan/SKILL.md: missing description"]);
});

test("a router mention that is not a playbook link does not count as listed", () => {
  const root = tree({
    "skills/autopilot/SKILL.md": skill("autopilot", "- Playbook: `fix` ([playbook](references/playbooks/fix.md))\nSee references/playbooks/orphan.md someday."),
    "skills/autopilot/references/playbooks/orphan.md": "# Orphan\n",
  });
  assert.deepEqual(checkStack(root), ['skills/autopilot/SKILL.md: playbook "orphan" is not listed in the router']);
});

test("root policy docs may name a runtime only on the frontmatter exception line", () => {
  const root = tree({
    "README.md": "# Stack\n\nThe exception is agent frontmatter `model` and `tools`, which use Claude Code values.\n\nRun it in Claude.\n",
    "AGENTS.md": "Agent frontmatter `model` uses haiku.\n",
  });
  assert.deepEqual(checkStack(root), ['README.md: vendor term "Claude" on line 5']);
});

test("the CLI exits 1 with problems, 0 when clean, and works through a symlink", () => {
  const script = fileURLToPath(new URL("../scripts/check-stack.mjs", import.meta.url));
  const link = join(mkdtempSync(join(tmpdir(), "link-")), "check.mjs");
  symlinkSync(script, link);
  const clean = spawnSync(process.execPath, [link, tree({})], { encoding: "utf8" });
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /check-stack: ok/);
  const dirty = spawnSync(process.execPath, [script, tree({ "skills/plan/SKILL.md": skill("plan", "`/nope`") })], { encoding: "utf8" });
  assert.equal(dirty.status, 1);
  assert.match(dirty.stderr, /unknown skill \/nope/);
});
