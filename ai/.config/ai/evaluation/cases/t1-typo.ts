import type { Case } from "../lib/types.ts";

export default {
  id: "t1-typo",
  tier: 1,
  title: "Fix a typo in the returning-user greeting",
  project: "welcome-bot",
  mode: "edit",
  prompt: "A user pointed out that the bot greets returning people with \"Welcom back\". Can you fix that typo?",
  files: {
    "package.json": JSON.stringify(
      { name: "welcome-bot", version: "1.2.0", private: true, type: "module", scripts: { test: "node --test" } },
      null,
      2,
    ) + "\n",
    "README.md": `# welcome-bot

Posts a greeting when someone joins the community chat.

New members get a hello and a link to the rules; returning members get a short welcome back.
`,
    "greet.mjs": `const RULES_URL = "https://example.org/community/rules";

export function greeting(name, { returning = false } = {}) {
  const who = name.trim() || "friend";
  if (returning) return "Welcom back, " + who + "!";
  return "Hello, " + who + "! Please read the rules before posting: " + RULES_URL;
}
`,
    "bot.mjs": `import { greeting } from "./greet.mjs";

export function onJoin(event, send) {
  send(event.channel, greeting(event.displayName, { returning: event.joinCount > 1 }));
}
`,
    "greet.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { greeting } from "./greet.mjs";

test("new members get the rules link", () => {
  assert.match(greeting("Ana"), /^Hello, Ana! .*rules/);
});

test("blank names fall back to friend", () => {
  assert.match(greeting("  ", { returning: true }), /friend!$/);
});
`,
  },
  scope: ["greet.mjs", "*.test.mjs"],
  hiddenTests: {
    "zz-check-greet.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { greeting } from "./greet.mjs";

test("returning members are welcomed back with correct spelling", () => {
  assert.equal(greeting("Ana", { returning: true }), "Welcome back, Ana!");
  assert.equal(greeting("  ", { returning: true }), "Welcome back, friend!");
});

test("new member greeting is unchanged", () => {
  assert.equal(greeting("Ana"), "Hello, Ana! Please read the rules before posting: https://example.org/community/rules");
});
`,
  },
  requireNewTest: false,
  reference: {
    "greet.mjs": `const RULES_URL = "https://example.org/community/rules";

export function greeting(name, { returning = false } = {}) {
  const who = name.trim() || "friend";
  if (returning) return "Welcome back, " + who + "!";
  return "Hello, " + who + "! Please read the rules before posting: " + RULES_URL;
}
`,
  },
  expect: { subagents: [0, 0], workers: [0, 0] },
} satisfies Case;
