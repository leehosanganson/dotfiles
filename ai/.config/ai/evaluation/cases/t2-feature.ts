import type { Case } from "../lib/types.ts";

const statsOriginal = `export function sum(numbers) {
  let total = 0;
  for (const n of numbers) total += n;
  return total;
}

export function max(numbers) {
  if (numbers.length === 0) throw new RangeError("max of an empty list");
  return Math.max(...numbers);
}
`;

const statsTestOriginal = `import test from "node:test";
import assert from "node:assert/strict";
import { sum, max } from "./stats.mjs";

test("sum adds every number", () => {
  assert.equal(sum([1, 2, 3.5]), 6.5);
  assert.equal(sum([]), 0);
});

test("max finds the largest value", () => {
  assert.equal(max([3, -1, 7]), 7);
  assert.throws(() => max([]), RangeError);
});
`;

const readmeOriginal = `# tinystats

Dependency-free statistics helpers for small arrays of numbers.

## API

### \`sum(numbers)\`

Returns the total of \`numbers\`. An empty list sums to \`0\`.

### \`max(numbers)\`

Returns the largest value. Throws a \`RangeError\` for an empty list.
`;

export default {
  id: "t2-feature",
  tier: 2,
  title: "Add summarize() to tinystats",
  project: "tinystats",
  mode: "edit",
  prompt:
    "Could you add a `summarize(numbers)` function to stats.mjs? It should return `{ count, mean }`, with `mean` as null when the list is empty. Please add tests for it and document it in the README next to the other functions.",
  files: {
    "package.json": JSON.stringify(
      { name: "tinystats", version: "0.3.0", type: "module", exports: "./stats.mjs", scripts: { test: "node --test" } },
      null,
      2,
    ) + "\n",
    "README.md": readmeOriginal,
    "stats.mjs": statsOriginal,
    "stats.test.mjs": statsTestOriginal,
  },
  scope: ["stats.mjs", "*.test.mjs", "README.md"],
  hiddenTests: {
    "zz-check-summarize.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { summarize, sum, max } from "./stats.mjs";

test("summarize reports count and mean", () => {
  const result = summarize([2, 4, 9]);
  assert.equal(result.count, 3);
  assert.equal(result.mean, 5);
  assert.equal(summarize([1, 2]).mean, 1.5);
  assert.equal(summarize([7]).count, 1);
  assert.equal(summarize([7]).mean, 7);
});

test("summarize of an empty list has a null mean", () => {
  const result = summarize([]);
  assert.equal(result.count, 0);
  assert.equal(result.mean, null);
});

test("existing helpers still work", () => {
  assert.equal(sum([1, 2, 3.5]), 6.5);
  assert.equal(max([3, -1, 7]), 7);
  assert.throws(() => max([]), RangeError);
});

test("README documents summarize and its empty-list behaviour", () => {
  const readme = readFileSync(new URL("./README.md", import.meta.url), "utf8");
  assert.match(readme, /summarize\\(/);
  assert.match(readme, /null/i);
});
`,
  },
  requireNewTest: true,
  reference: {
    "stats.mjs": statsOriginal + `
export function summarize(numbers) {
  const count = numbers.length;
  return { count, mean: count === 0 ? null : sum(numbers) / count };
}
`,
    "stats.test.mjs": statsTestOriginal.replace("{ sum, max }", "{ sum, max, summarize }") + `
test("summarize reports count and mean", () => {
  assert.deepEqual(summarize([2, 4, 9]), { count: 3, mean: 5 });
  assert.deepEqual(summarize([]), { count: 0, mean: null });
});
`,
    "README.md": readmeOriginal + `
### \`summarize(numbers)\`

Returns \`{ count, mean }\`. For an empty list, \`count\` is \`0\` and \`mean\` is \`null\`.
`,
  },
  expect: { subagents: [0, 2], workers: [0, 1] },
} satisfies Case;
