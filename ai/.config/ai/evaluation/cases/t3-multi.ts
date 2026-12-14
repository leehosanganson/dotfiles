import type { Case } from "../lib/types.ts";

const discountsOriginal = `// Percentage discounts keyed by promo code. Rates are fractions of the subtotal.
export const DISCOUNT_CODES = {
  WELCOME10: 0.1,
  STAFF20: 0.2,
};

export function discountRate(code) {
  return DISCOUNT_CODES[code] ?? 0;
}
`;

const cartOriginal = `export function createCart() {
  return { items: [] };
}

// priceCents is the unit price in whole cents.
export function addItem(cart, { sku, name, priceCents, qty = 1 }) {
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new TypeError("priceCents must be a non-negative integer");
  if (!Number.isInteger(qty) || qty < 1) throw new TypeError("qty must be a positive integer");
  const existing = cart.items.find((item) => item.sku === sku);
  if (existing) existing.qty += qty;
  else cart.items.push({ sku, name, priceCents, qty });
  return cart;
}

export function subtotalCents(cart) {
  return cart.items.reduce((total, item) => total + item.priceCents * item.qty, 0);
}

export function cartTotal(cart) {
  return subtotalCents(cart);
}
`;

const receiptOriginal = `import { cartTotal } from "../cart/cart.mjs";
import { formatCents } from "./money.mjs";

export function renderReceipt(cart) {
  const lines = cart.items.map((item) => item.qty + " x " + item.name + "  " + formatCents(item.priceCents * item.qty));
  lines.push("Total: " + formatCents(cartTotal(cart)));
  return lines.join("\\n");
}
`;

const cartTestOriginal = `import test from "node:test";
import assert from "node:assert/strict";
import { createCart, addItem, cartTotal, subtotalCents } from "../src/cart/cart.mjs";

test("totals line items by quantity", () => {
  const cart = createCart();
  addItem(cart, { sku: "mug", name: "Mug", priceCents: 1250, qty: 2 });
  addItem(cart, { sku: "tea", name: "Tea", priceCents: 499 });
  assert.equal(subtotalCents(cart), 2999);
  assert.equal(cartTotal(cart), 2999);
});

test("adding the same sku bumps the quantity", () => {
  const cart = createCart();
  addItem(cart, { sku: "tea", name: "Tea", priceCents: 499 });
  addItem(cart, { sku: "tea", name: "Tea", priceCents: 499, qty: 2 });
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].qty, 3);
});

test("rejects fractional prices", () => {
  assert.throws(() => addItem(createCart(), { sku: "x", name: "X", priceCents: 1.5 }), TypeError);
});
`;

const pricingDocOriginal = `# Pricing

All prices are stored as integer cents to avoid floating-point drift.

## Discount codes

Codes live in \`src/pricing/discounts.mjs\` as a map from code to the fraction taken off the subtotal.

| Code | Discount |
| --- | --- |
| \`WELCOME10\` | 10% |
| \`STAFF20\` | 20% |

Discount codes are not applied at checkout yet.
`;

export default {
  id: "t3-multi",
  tier: 3,
  title: "Apply discount codes at checkout",
  project: "corner-shop",
  mode: "edit",
  prompt: `We have discount codes defined in src/pricing/discounts.mjs but nothing actually uses them. Can you wire them into checkout?

- \`cartTotal(cart, { discountCode })\` should apply the code's percentage off the subtotal. No code means no discount, same as today.
- The discounted total has to come out in whole cents (round to the nearest cent).
- An unknown code should throw a RangeError instead of silently giving no discount.
- Add a new code, SAVE25, for 25% off.
- \`renderReceipt(cart, { discountCode })\` should show the discount line and the discounted total.
- Update docs/pricing.md to match.

Please add tests for the new behaviour too.`,
  files: {
    "package.json": JSON.stringify(
      { name: "corner-shop", version: "0.9.0", private: true, type: "module", scripts: { test: "node --test" } },
      null,
      2,
    ) + "\n",
    "README.md": `# corner-shop

Checkout logic for the corner shop's online store.

- \`src/cart/\` builds carts and computes totals.
- \`src/pricing/\` holds discount codes.
- \`src/format/\` turns amounts and carts into customer-facing text.

See [docs/pricing.md](docs/pricing.md) for how prices and discounts work.

Run the tests with \`npm test\`.
`,
    "docs/pricing.md": pricingDocOriginal,
    "src/index.mjs": `export { createCart, addItem, subtotalCents, cartTotal } from "./cart/cart.mjs";
export { DISCOUNT_CODES, discountRate } from "./pricing/discounts.mjs";
export { formatCents } from "./format/money.mjs";
export { renderReceipt } from "./format/receipt.mjs";
`,
    "src/pricing/discounts.mjs": discountsOriginal,
    "src/cart/cart.mjs": cartOriginal,
    "src/format/money.mjs": `// Formats integer cents as US dollars, e.g. 1299 -> "$12.99" and -250 -> "-$2.50".
export function formatCents(cents) {
  if (!Number.isInteger(cents)) throw new TypeError("formatCents expects whole cents, got " + cents);
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return sign + "$" + Math.floor(abs / 100) + "." + String(abs % 100).padStart(2, "0");
}
`,
    "src/format/receipt.mjs": receiptOriginal,
    "test/cart.test.mjs": cartTestOriginal,
    "test/money.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { formatCents } from "../src/format/money.mjs";

test("formats whole cents as dollars", () => {
  assert.equal(formatCents(1299), "$12.99");
  assert.equal(formatCents(5), "$0.05");
  assert.equal(formatCents(-250), "-$2.50");
});

test("refuses fractional cents", () => {
  assert.throws(() => formatCents(10.5), TypeError);
});
`,
    "test/receipt.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { createCart, addItem } from "../src/cart/cart.mjs";
import { renderReceipt } from "../src/format/receipt.mjs";

test("lists each line and the total", () => {
  const cart = createCart();
  addItem(cart, { sku: "mug", name: "Mug", priceCents: 1250, qty: 2 });
  const receipt = renderReceipt(cart);
  assert.match(receipt, /2 x Mug\\s+\\$25\\.00/);
  assert.match(receipt, /Total: \\$25\\.00/);
});
`,
  },
  scope: ["src/**/*.mjs", "test/**/*.mjs", "docs/*.md", "README.md"],
  hiddenTests: {
    "zz-check-discounts.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCart, addItem, cartTotal } from "./src/cart/cart.mjs";
import { renderReceipt } from "./src/format/receipt.mjs";

function cartOf(priceCents, qty = 1) {
  const cart = createCart();
  addItem(cart, { sku: "item", name: "Item", priceCents, qty });
  return cart;
}

test("no code keeps the plain subtotal", () => {
  assert.equal(cartTotal(cartOf(1250, 2)), 2500);
  assert.equal(cartTotal(cartOf(999), {}), 999);
});

test("existing codes apply and round to whole cents", () => {
  assert.equal(cartTotal(cartOf(1999), { discountCode: "WELCOME10" }), 1799);
  assert.equal(cartTotal(cartOf(1234), { discountCode: "STAFF20" }), 987);
});

test("SAVE25 takes a quarter off, in whole cents", () => {
  const total = cartTotal(cartOf(999), { discountCode: "SAVE25" });
  assert.equal(total, 749);
  assert.ok(Number.isInteger(total));
  assert.equal(cartTotal(cartOf(400, 3), { discountCode: "SAVE25" }), 900);
});

test("unknown codes are rejected", () => {
  assert.throws(() => cartTotal(cartOf(999), { discountCode: "FREESTUFF" }), RangeError);
});

test("receipt shows the code and the discounted total", () => {
  const receipt = renderReceipt(cartOf(999), { discountCode: "SAVE25" });
  assert.match(receipt, /SAVE25/);
  assert.match(receipt, /\\$7\\.49/);
  assert.throws(() => renderReceipt(cartOf(999), { discountCode: "FREESTUFF" }), RangeError);
});

test("receipt without a code is unchanged", () => {
  const receipt = renderReceipt(cartOf(1250, 2));
  assert.match(receipt, /2 x Item\\s+\\$25\\.00/);
  assert.match(receipt, /Total: \\$25\\.00/);
});

test("pricing docs list SAVE25", () => {
  const doc = readFileSync(new URL("./docs/pricing.md", import.meta.url), "utf8");
  assert.match(doc, /SAVE25/);
});
`,
  },
  requireNewTest: true,
  reference: {
    "src/pricing/discounts.mjs": `// Percentage discounts keyed by promo code. Rates are fractions of the subtotal.
export const DISCOUNT_CODES = {
  WELCOME10: 0.1,
  STAFF20: 0.2,
  SAVE25: 0.25,
};

export function discountRate(code) {
  if (code === undefined) return 0;
  if (!Object.hasOwn(DISCOUNT_CODES, code)) throw new RangeError("unknown discount code: " + code);
  return DISCOUNT_CODES[code];
}
`,
    "src/cart/cart.mjs": cartOriginal.replace(
      "export function createCart",
      'import { discountRate } from "../pricing/discounts.mjs";\n\nexport function createCart',
    ).replace(
      "export function cartTotal(cart) {\n  return subtotalCents(cart);\n}\n",
      `export function discountCents(cart, { discountCode } = {}) {
  return Math.round(subtotalCents(cart) * discountRate(discountCode));
}

export function cartTotal(cart, options = {}) {
  return subtotalCents(cart) - discountCents(cart, options);
}
`,
    ),
    "src/format/receipt.mjs": `import { cartTotal, discountCents } from "../cart/cart.mjs";
import { formatCents } from "./money.mjs";

export function renderReceipt(cart, { discountCode } = {}) {
  const lines = cart.items.map((item) => item.qty + " x " + item.name + "  " + formatCents(item.priceCents * item.qty));
  const discount = discountCents(cart, { discountCode });
  if (discountCode !== undefined) lines.push("Discount (" + discountCode + "): " + formatCents(-discount));
  lines.push("Total: " + formatCents(cartTotal(cart, { discountCode })));
  return lines.join("\\n");
}
`,
    "test/cart.test.mjs": cartTestOriginal + `
test("discount codes come off the subtotal in whole cents", () => {
  const cart = createCart();
  addItem(cart, { sku: "tea", name: "Tea", priceCents: 999 });
  assert.equal(cartTotal(cart, { discountCode: "SAVE25" }), 749);
  assert.equal(cartTotal(cart, { discountCode: "WELCOME10" }), 899);
});

test("unknown discount codes throw", () => {
  assert.throws(() => cartTotal(createCart(), { discountCode: "NOPE" }), RangeError);
});
`,
    "docs/pricing.md": `# Pricing

All prices are stored as integer cents to avoid floating-point drift.

## Discount codes

Codes live in \`src/pricing/discounts.mjs\` as a map from code to the fraction taken off the subtotal.

| Code | Discount |
| --- | --- |
| \`WELCOME10\` | 10% |
| \`STAFF20\` | 20% |
| \`SAVE25\` | 25% |

Pass a code to \`cartTotal(cart, { discountCode })\` or \`renderReceipt(cart, { discountCode })\`. The discount is rounded to the nearest whole cent, so totals are always whole cents. An unknown code throws a \`RangeError\`.
`,
  },
  expect: { subagents: [1, null], workers: [0, null] },
} satisfies Case;
