// Langfuse connection. Keys are read from the key files named in the config and never printed.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { LangfuseClient } from "@langfuse/client";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { setLangfuseTracerProvider } from "@langfuse/tracing";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { datasetItem } from "./cases.ts";
import type { Adapter, Case } from "./types.ts";

export const DATASET = "dev-system";
const expand = (path: string) => path.replace(/^~(?=\/|$)/, homedir());

export interface Credentials {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
}

// DEVWORK_LANGFUSE_CONFIG, else the first runtime's own Langfuse config that exists. The config is JSON:
// { baseUrl, publicKeyFile, secretKeyFile }.
export function configPath(adapters: Iterable<Adapter>, env: NodeJS.ProcessEnv = process.env): string {
  if (env.DEVWORK_LANGFUSE_CONFIG) return expand(env.DEVWORK_LANGFUSE_CONFIG);
  for (const adapter of adapters) if (adapter.langfuseConfig && existsSync(expand(adapter.langfuseConfig))) return expand(adapter.langfuseConfig);
  throw new Error("no Langfuse config found: set DEVWORK_LANGFUSE_CONFIG");
}

export function credentials(path: string): Credentials {
  const config = JSON.parse(readFileSync(expand(path), "utf8"));
  for (const field of ["baseUrl", "publicKeyFile", "secretKeyFile"]) {
    if (typeof config[field] !== "string") throw new Error(`${path}: missing ${field}`);
  }
  const key = (file: string) => readFileSync(expand(file), "utf8").trim();
  return { baseUrl: config.baseUrl.replace(/\/$/, ""), publicKey: key(config.publicKeyFile), secretKey: key(config.secretKeyFile) };
}

export function connect(creds: Credentials) {
  const processor = new LangfuseSpanProcessor({ ...creds, exportMode: "batched" });
  const provider = new NodeTracerProvider({ spanProcessors: [processor] });
  // The experiment runner checks the global provider, so register it there as well.
  provider.register();
  setLangfuseTracerProvider(provider);
  const langfuse = new LangfuseClient(creds);
  return {
    langfuse,
    async close() {
      await langfuse.flush();
      await provider.forceFlush();
      await provider.shutdown();
    },
  };
}

// Raw GET for endpoints the SDK does not wrap; the v4 read APIs can lag writes by minutes.
export async function get<T = unknown>(creds: Credentials, path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const url = new URL(`${creds.baseUrl}${path}`);
  for (const [name, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name, String(value));
  const auth = Buffer.from(`${creds.publicKey}:${creds.secretKey}`).toString("base64");
  const response = await fetch(url, { headers: { authorization: `Basic ${auth}` } });
  if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

export async function sync(cases: Case[], creds: Credentials): Promise<number> {
  const { langfuse, close } = connect(creds);
  try {
    try {
      await langfuse.api.datasets.get(DATASET);
    } catch {
      await langfuse.api.datasets.create({ name: DATASET, description: "Tiered coding tasks for agent setups." });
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
