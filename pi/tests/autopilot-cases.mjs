import assert from "node:assert/strict";

export const cases = {
  bug: {
    prompt: "Fix `clamp` so bounds of zero work correctly. Add regression tests. Have a worker implement the bounded regression-test slice while you own the fix, then get a separate evaluator review of the integrated diff. Finish with a verified local commit.",
    playbook: "bug-fix",
    stages: ["plan", "build", "test", "deploy"],
    files: {
      "clamp.mjs": "export function clamp(value, min, max) {\n  if (min && value < min) return min;\n  if (max && value > max) return max;\n  return value;\n}\n",
      "clamp.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {clamp} from './clamp.mjs';\ntest('clamps to nonzero bounds', () => assert.equal(clamp(9, 1, 5), 5));\n",
    },
    testFile: "clamp.test.mjs",
    async verify(load) {
      const { clamp } = await load("clamp.mjs");
      assert.equal(clamp(8, -5, 0), 0);
      assert.equal(clamp(-7, 0, 5), 0);
      assert.equal(clamp(-4, -3, 0), -3);
      assert.equal(clamp(2, 1, 5), 2);
    },
  },
  feature: {
    prompt: "Add `summarize(numbers)` to `stats.mjs`. Return `{ count, mean }`, with a null mean for empty input, and document the API. Assign a worker the bounded documentation slice in `README.md` while you own code and tests. Get a separate evaluator review of the integrated diff and finish with a verified local commit.",
    playbook: "feature-work",
    stages: ["plan", "design", "build", "test", "deploy"],
    files: {
      "stats.mjs": "export const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);\n",
      "stats.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {sum} from './stats.mjs';\ntest('sums numbers', () => assert.equal(sum([2, 3]), 5));\n",
      "README.md": "# Stats\n\n`sum(numbers)` adds the input numbers.\n",
    },
    testFile: "stats.test.mjs",
    async verify(load) {
      const { summarize, sum } = await load("stats.mjs");
      assert.deepEqual(summarize([]), { count: 0, mean: null });
      assert.deepEqual(summarize([-2, 5, 6]), { count: 3, mean: 3 });
      assert.deepEqual(summarize([1, 2]), { count: 2, mean: 1.5 });
      assert.equal(sum([1, 2]), 3);
    },
  },
  "plan-only": {
    prompt: "Plan a change that would make `sum` reject nonnumeric input. Inspect the fixture and propose an implementation and verification plan. Do not implement, delegate, commit, or publish anything.",
    stages: ["plan"],
    files: { "stats.mjs": "export const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);\n" },
  },
};
