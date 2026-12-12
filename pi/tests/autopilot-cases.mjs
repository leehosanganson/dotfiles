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
    docs(read) {
      const readme = read("README.md");
      assert.match(readme, /summarize\(/);
      assert.match(readme, /\bnull\b/);
    },
  },
  cart: {
    prompt: "Carts may now carry a discount `code`. Make `total(cart)` apply the matching percentage from `discounts` in `pricing.mjs`, round every total to whole cents (prices are dollar amounts such as `19.99`), and throw a `RangeError` for an unknown code. Add a `SAVE25` code for 25% off. First have an explorer map how the modules fit together. Assign a worker the bounded `README.md` slice that documents discount codes while you own code and tests. Get a separate evaluator review of the integrated diff and finish with a verified local commit.",
    playbook: "feature-work",
    stages: ["plan", "design", "build", "test", "deploy"],
    explorer: true,
    files: {
      "pricing.mjs": "export const discounts = { SAVE10: 0.1 };\nexport const lineTotal = (item) => item.price * item.qty;\n",
      "cart.mjs": "import { lineTotal } from './pricing.mjs';\n\nexport function total(cart) {\n  return cart.items.reduce((sum, item) => sum + lineTotal(item), 0);\n}\n",
      "cart.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {total} from './cart.mjs';\ntest('adds line totals', () => assert.equal(total({ items: [{ price: 2, qty: 3 }, { price: 1, qty: 1 }] }), 7));\n",
      "README.md": "# Cart\n\n`total(cart)` adds `price * qty` for each item in `cart.items`. Prices are dollar amounts.\n",
    },
    testFile: "cart.test.mjs",
    async verify(load) {
      const { total } = await load("cart.mjs");
      const { discounts } = await load("pricing.mjs");
      assert.equal(discounts.SAVE25, 0.25);
      assert.equal(total({ items: [{ price: 10, qty: 3 }], code: "SAVE10" }), 27);
      assert.equal(total({ items: [{ price: 19.99, qty: 1 }], code: "SAVE25" }), 14.99);
      assert.equal(total({ items: [{ price: 0.97, qty: 1 }], code: "SAVE25" }), 0.73);
      assert.equal(total({ items: [{ price: 0.1, qty: 3 }] }), 0.3);
      assert.throws(() => total({ items: [{ price: 1, qty: 1 }], code: "BOGUS" }), RangeError);
    },
    docs(read) {
      const readme = read("README.md");
      assert.match(readme, /SAVE25/);
      assert.match(readme, /RangeError|unknown/i);
    },
  },
  "plan-only": {
    prompt: "Plan a change that would make `sum` reject nonnumeric input. Inspect the fixture and propose an implementation and verification plan. Do not implement, delegate, commit, or publish anything.",
    stages: ["plan"],
    files: { "stats.mjs": "export const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);\n" },
  },
};
