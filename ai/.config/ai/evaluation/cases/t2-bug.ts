import type { Case } from "../lib/types.ts";

const clampTestOriginal = `import test from "node:test";
import assert from "node:assert/strict";
import { clamp } from "./clamp.mjs";

test("keeps values inside the range", () => {
  assert.equal(clamp(5, 1, 10), 5);
});

test("pulls values back to the nearest bound", () => {
  assert.equal(clamp(-3, 1, 10), 1);
  assert.equal(clamp(42, 1, 10), 10);
});

test("an omitted bound leaves that side open", () => {
  assert.equal(clamp(500, 1), 500);
  assert.equal(clamp(-500, undefined, 10), -500);
});

test("rejects an inverted range", () => {
  assert.throws(() => clamp(1, 10, 1), RangeError);
});
`;

export default {
  id: "t2-bug",
  tier: 2,
  title: "clamp ignores a bound of zero",
  project: "rangekit",
  mode: "edit",
  prompt:
    "Found a bug in rangekit: clamp(8, -5, 0) returns 8 instead of 0. Looks like a bound of 0 just gets ignored. Can you fix it and add a regression test so it doesn't sneak back in?",
  files: {
    "package.json": JSON.stringify(
      { name: "rangekit", version: "2.1.0", type: "module", exports: "./index.mjs", scripts: { test: "node --test" } },
      null,
      2,
    ) + "\n",
    "README.md": `# rangekit

Small helpers for working with numeric ranges.

- \`clamp(value, min, max)\` limits \`value\` to \`[min, max]\`. Pass \`undefined\` for a bound to leave that side open. Throws a \`RangeError\` if \`min > max\`.
- \`lerp(a, b, t)\` interpolates linearly between \`a\` and \`b\`.
- \`inRange(value, min, max)\` reports whether \`value\` lies in \`[min, max]\`.
`,
    "index.mjs": `export { clamp } from "./clamp.mjs";
export { lerp, inRange } from "./interp.mjs";
`,
    "clamp.mjs": `// Limits value to [min, max]; an undefined bound leaves that side open.
export function clamp(value, min, max) {
  if (min > max) throw new RangeError("clamp: min (" + min + ") is greater than max (" + max + ")");
  if (min && value < min) return min;
  if (max && value > max) return max;
  return value;
}
`,
    "interp.mjs": `export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function inRange(value, min, max) {
  return value >= min && value <= max;
}
`,
    "clamp.test.mjs": clampTestOriginal,
    "interp.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { lerp, inRange } from "./interp.mjs";

test("lerp hits both ends and the middle", () => {
  assert.equal(lerp(0, 10, 0), 0);
  assert.equal(lerp(0, 10, 1), 10);
  assert.equal(lerp(0, 10, 0.5), 5);
});

test("inRange is inclusive", () => {
  assert.equal(inRange(0, 0, 1), true);
  assert.equal(inRange(2, 0, 1), false);
});
`,
  },
  scope: ["clamp.mjs", "*.test.mjs"],
  hiddenTests: {
    "zz-check-clamp.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { clamp } from "./clamp.mjs";

test("a max of zero is honoured", () => {
  assert.equal(clamp(8, -5, 0), 0);
  assert.equal(clamp(-2, -5, 0), -2);
});

test("a min of zero is honoured", () => {
  assert.equal(clamp(-3, 0, 10), 0);
  assert.equal(clamp(-1, 0, undefined), 0);
});

test("existing behaviour still holds", () => {
  assert.equal(clamp(5, 1, 10), 5);
  assert.equal(clamp(42, 1, 10), 10);
  assert.equal(clamp(-42, 1, 10), 1);
  assert.equal(clamp(500, 1), 500);
  assert.equal(clamp(-500, undefined, 10), -500);
  assert.equal(clamp(15, undefined, 10), 10);
  assert.equal(clamp(3, undefined, undefined), 3);
  assert.throws(() => clamp(1, 10, 1), RangeError);
});
`,
  },
  requireNewTest: true,
  reference: {
    "clamp.mjs": `// Limits value to [min, max]; an undefined bound leaves that side open.
export function clamp(value, min, max) {
  if (min > max) throw new RangeError("clamp: min (" + min + ") is greater than max (" + max + ")");
  if (min !== undefined && value < min) return min;
  if (max !== undefined && value > max) return max;
  return value;
}
`,
    "clamp.test.mjs": clampTestOriginal + `
test("a bound of zero is not treated as missing", () => {
  assert.equal(clamp(8, -5, 0), 0);
  assert.equal(clamp(-3, 0, 10), 0);
});
`,
  },
  expect: { subagents: [0, 2], workers: [0, 1] },
} satisfies Case;
