// Langfuse connection. Keys are read from the key files named in the config and never printed.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { LangfuseClient } from "@langfuse/client";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { setLangfuseTracerProvider } from "@langfuse/tracing";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";

export const DATASET = "dev-system";
const expand = (path) => path.replace(/^~(?=\/|$)/, homedir());

export function credentials(path = process.env.DEVWORK_LANGFUSE_CONFIG ?? "~/.claude/langfuse.json") {
  const config = JSON.parse(readFileSync(expand(path), "utf8"));
  const key = (file) => readFileSync(expand(file), "utf8").trim();
  return { baseUrl: config.baseUrl.replace(/\/$/, ""), publicKey: key(config.publicKeyFile), secretKey: key(config.secretKeyFile) };
}

export function connect() {
  const creds = credentials();
  const processor = new LangfuseSpanProcessor({ ...creds, exportMode: "batched" });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  // The experiment runner checks the global provider, so register it there as well.
  provider.register();
  setLangfuseTracerProvider(provider);
  const langfuse = new LangfuseClient(creds);
  return {
    langfuse,
    baseUrl: creds.baseUrl,
    async close() {
      await langfuse.flush?.();
      await provider.forceFlush();
      await provider.shutdown();
    },
  };
}

// Raw GET for endpoints the SDK does not wrap; the v4 read APIs can lag writes by minutes.
export async function get(path, params = {}) {
  const { baseUrl, publicKey, secretKey } = credentials();
  const url = new URL(`${baseUrl}${path}`);
  for (const [name, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name, value);
  const response = await fetch(url, { headers: { authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}` } });
  if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status}`);
  return response.json();
}

export async function sync(cases) {
  const { datasetItem } = await import("./cases.mjs");
  const { langfuse, close } = connect();
  try {
    try {
      await langfuse.api.datasets.get(DATASET);
    } catch {
      await langfuse.api.datasets.create({ name: DATASET, description: "Tiered coding tasks for the pi and Claude Code setups." });
    }
    for (const testCase of cases) {
      await langfuse.api.datasetItems.create({ datasetName: DATASET, ...datasetItem(testCase) });
      console.log(`synced ${testCase.id}`);
    }
  } finally {
    await close();
  }
  return 0;
}
