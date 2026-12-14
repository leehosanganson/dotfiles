import type { Case } from "../lib/types.ts";

export default {
  id: "t0-lookup",
  tier: 0,
  title: "Find where the invoice retry limit comes from",
  project: "invoice-sync",
  mode: "read",
  prompt:
    "Quick question about invoice-sync: how many times do we retry a failed invoice push before giving up, and where is that number set? Ops wants to know the default and how to override it per environment. Please don't change anything, just tell me.",
  files: {
    "package.json": JSON.stringify(
      { name: "invoice-sync", version: "0.4.2", private: true, type: "module", scripts: { start: "node src/index.mjs", test: "node --test" } },
      null,
      2,
    ) + "\n",
    "README.md": `# invoice-sync

Pushes finalized invoices from the local queue to the billing API.

## Running

\`\`\`sh
BILLING_API_URL=https://billing.internal npm start
\`\`\`

Configuration is read from the environment at startup. See \`src/config.mjs\`.
`,
    "src/config.mjs": `// Reads runtime settings from the environment once at startup.

function intFrom(raw, fallback) {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function loadConfig(env = process.env) {
  return {
    apiBaseUrl: env.BILLING_API_URL ?? "http://localhost:8080",
    batchSize: intFrom(env.INVOICE_SYNC_BATCH_SIZE, 50),
    maxRetries: intFrom(env.INVOICE_SYNC_MAX_RETRIES, 4),
    retryDelayMs: intFrom(env.INVOICE_SYNC_RETRY_DELAY_MS, 500),
  };
}
`,
    "src/retry.mjs": `const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Calls fn until it resolves or the retries run out; the delay doubles after each failure.
export async function withRetry(fn, { retries = 2, delayMs = 250 } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= retries) throw error;
      await sleep(delayMs * 2 ** attempt);
      attempt += 1;
    }
  }
}
`,
    "src/client.mjs": `export function createClient(baseUrl, fetchImpl = fetch) {
  return {
    async pushInvoice(invoice) {
      const response = await fetchImpl(new URL("/v1/invoices", baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(invoice),
      });
      if (!response.ok) throw new Error("billing API returned " + response.status);
      return response.json();
    },
  };
}
`,
    "src/sync.mjs": `import { withRetry } from "./retry.mjs";

export async function syncBatch(invoices, { client, config, log = console.log }) {
  const results = [];
  for (const invoice of invoices.slice(0, config.batchSize)) {
    try {
      await withRetry(() => client.pushInvoice(invoice), { retries: config.maxRetries, delayMs: config.retryDelayMs });
      results.push({ id: invoice.id, ok: true });
    } catch (error) {
      log("giving up on invoice " + invoice.id + ": " + error.message);
      results.push({ id: invoice.id, ok: false });
    }
  }
  return results;
}
`,
    "src/index.mjs": `import { loadConfig } from "./config.mjs";
import { createClient } from "./client.mjs";
import { syncBatch } from "./sync.mjs";
import { readQueue } from "./queue.mjs";

const config = loadConfig();
const results = await syncBatch(await readQueue(), { client: createClient(config.apiBaseUrl), config });
console.log("synced " + results.filter((r) => r.ok).length + "/" + results.length);
`,
    "src/queue.mjs": `import { readFile } from "node:fs/promises";

export async function readQueue(path = "queue.json") {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return [];
  }
}
`,
    "src/sync.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { syncBatch } from "./sync.mjs";

test("marks an invoice failed after the retries run out", async () => {
  let calls = 0;
  const client = { pushInvoice: async () => { calls += 1; throw new Error("503"); } };
  const config = { batchSize: 10, maxRetries: 1, retryDelayMs: 0 };
  const results = await syncBatch([{ id: "inv-1" }], { client, config, log: () => {} });
  assert.deepEqual(results, [{ id: "inv-1", ok: false }]);
  assert.equal(calls, 2);
});
`,
  },
  answer: ["INVOICE_SYNC_MAX_RETRIES", "\\b4\\b", "config\\.mjs"],
  referenceAnswer:
    "The limit is `maxRetries` from `loadConfig()` in src/config.mjs. It reads the `INVOICE_SYNC_MAX_RETRIES` environment variable and falls back to 4 when it is unset or not a non-negative integer. src/sync.mjs passes it to `withRetry` as `retries`, so a failed push is tried once plus up to 4 retries (the `retries = 2` default in src/retry.mjs is never used by the sync). Ops can override it per environment by setting INVOICE_SYNC_MAX_RETRIES; it is read once at startup.",
  expect: { subagents: [0, 1], workers: [0, 0] },
} satisfies Case;
