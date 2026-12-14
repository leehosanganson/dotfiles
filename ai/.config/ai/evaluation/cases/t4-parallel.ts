import type { Case } from "../lib/types.ts";

const slugOriginal = `// Turns a title into a URL-safe slug: "Hello, World" -> "hello-world".
export function slugify(title) {
  return title
    .normalize("NFKD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-")
    .replace(/^-+|-+$/g, "");
}
`;

const slugTestOriginal = `import test from "node:test";
import assert from "node:assert/strict";
import { slugify } from "./slug.mjs";

test("lowercases and joins words with a dash", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});

test("strips accents and edge punctuation", () => {
  assert.equal(slugify("Café Menu!"), "cafe-menu");
});
`;

const durationOriginal = `const UNIT_MS = { ms: 1, s: 1000, m: 60_000 };

// Parses strings like "250ms", "1.5s" or "10m" into milliseconds.
export function parseDuration(text) {
  const match = /^(\\d+(?:\\.\\d+)?)(ms|s|m)$/.exec(String(text).trim());
  if (!match) throw new SyntaxError("invalid duration: " + JSON.stringify(text));
  return Math.round(Number(match[1]) * UNIT_MS[match[2]]);
}
`;

const durationTestOriginal = `import test from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "./duration.mjs";

test("parses each unit", () => {
  assert.equal(parseDuration("250ms"), 250);
  assert.equal(parseDuration("1.5s"), 1500);
  assert.equal(parseDuration("10m"), 600_000);
});

test("rejects junk", () => {
  assert.throws(() => parseDuration("soon"), SyntaxError);
  assert.throws(() => parseDuration("5"), SyntaxError);
});
`;

export default {
  id: "t4-parallel",
  tier: 4,
  title: "Collapse slug dashes and accept hours in durations",
  project: "util-belt",
  mode: "edit",
  prompt: `Two small things in util-belt, unrelated to each other:

1. text/slug.mjs: slugify("Rock & Roll") gives "rock---roll". Runs of punctuation or spaces should collapse to a single dash, so that should be "rock-roll".
2. time/duration.mjs: parseDuration should accept an hours unit, e.g. "2h" or "1.5h". Right now it throws.

Please add a test for each.`,
  files: {
    "package.json": JSON.stringify(
      { name: "util-belt", version: "1.4.0", type: "module", scripts: { test: "node --test" } },
      null,
      2,
    ) + "\n",
    "README.md": `# util-belt

Grab-bag of small helpers shared across our services.

- \`text/slug.mjs\`: \`slugify(title)\` for URL slugs.
- \`text/truncate.mjs\`: \`truncate(text, max)\` with an ellipsis.
- \`time/duration.mjs\`: \`parseDuration(text)\` turns "250ms", "1.5s", "10m" into milliseconds.
`,
    "text/slug.mjs": slugOriginal,
    "text/slug.test.mjs": slugTestOriginal,
    "text/truncate.mjs": `export function truncate(text, max) {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)) + "…";
}
`,
    "text/truncate.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { truncate } from "./truncate.mjs";

test("leaves short text alone", () => {
  assert.equal(truncate("hi", 5), "hi");
});

test("cuts long text with an ellipsis", () => {
  assert.equal(truncate("abcdefgh", 5), "abcd…");
});
`,
    "time/duration.mjs": durationOriginal,
    "time/duration.test.mjs": durationTestOriginal,
  },
  scope: ["text/*.mjs", "time/*.mjs", "README.md"],
  hiddenTests: {
    "zz-check-slug.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { slugify } from "./text/slug.mjs";

test("runs of separators collapse to one dash", () => {
  assert.equal(slugify("Rock & Roll"), "rock-roll");
  assert.equal(slugify("a---b"), "a-b");
  assert.equal(slugify("  Hello -- World!!  "), "hello-world");
});

test("existing slugs are unchanged", () => {
  assert.equal(slugify("Hello World"), "hello-world");
  assert.equal(slugify("Café Menu!"), "cafe-menu");
});
`,
    "zz-check-duration.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "./time/duration.mjs";

test("accepts hours", () => {
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.equal(parseDuration("1.5h"), 5_400_000);
});

test("existing units still parse", () => {
  assert.equal(parseDuration("250ms"), 250);
  assert.equal(parseDuration("1.5s"), 1500);
  assert.equal(parseDuration("10m"), 600_000);
  assert.throws(() => parseDuration("soon"));
  assert.throws(() => parseDuration("3d"));
});
`,
  },
  requireNewTest: ["text/slug.mjs", "time/duration.mjs"],
  reference: {
    "text/slug.mjs": slugOriginal.replace('.replace(/[^a-z0-9]/g, "-")', '.replace(/[^a-z0-9]+/g, "-")'),
    "text/slug.test.mjs": slugTestOriginal + `
test("collapses runs of separators into one dash", () => {
  assert.equal(slugify("Rock & Roll"), "rock-roll");
});
`,
    "time/duration.mjs": durationOriginal
      .replace("m: 60_000 }", "m: 60_000, h: 3_600_000 }")
      .replace('"10m"', '"10m" or "2h"')
      .replace("(ms|s|m)", "(ms|s|m|h)"),
    "time/duration.test.mjs": durationTestOriginal + `
test("parses hours", () => {
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.equal(parseDuration("1.5h"), 5_400_000);
});
`,
  },
  expect: { subagents: [2, null], workers: [2, null] },
} satisfies Case;
