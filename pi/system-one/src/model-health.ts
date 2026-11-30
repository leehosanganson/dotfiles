import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export interface ModelHealthConfig {
  baseUrl: string;
  apiKeyFile: string;
  maxAgeMs?: number;
  timeoutMs?: number;
}

export class ModelHealthHttpError extends Error {
  constructor(status: number) {
    super(`LiteLLM model health is unavailable (HTTP ${status}).`);
  }
}

interface HealthEndpoint {
  model: string;
}

interface HealthReport {
  healthy_endpoints: HealthEndpoint[];
}

const DEFAULT_MAX_AGE_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_MAX_AGE_MS = 10 * 60_000;
const MAX_TIMEOUT_MS = 60_000;

function resolveKeyPath(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return isAbsolute(path) ? path : join(homedir(), path);
}

function healthEndpoint(baseUrl: string): URL {
  const base = new URL(baseUrl);
  if (
    (base.protocol !== "https:" && base.protocol !== "http:") ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new Error("Invalid LiteLLM health endpoint configuration.");
  }
  base.pathname = base.pathname.replace(/\/v1\/?$/, "").replace(/\/$/, "");
  return new URL("health", `${base.toString().replace(/\/$/, "")}/`);
}

function parseReport(value: unknown): Set<string> {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !Array.isArray((value as Record<string, unknown>).healthy_endpoints)
  ) {
    throw new Error("LiteLLM returned an invalid model health report.");
  }

  const models = new Set<string>();
  for (const entry of (value as HealthReport).healthy_endpoints) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof entry.model !== "string" ||
      entry.model.length === 0
    ) {
      throw new Error("LiteLLM returned an invalid healthy model entry.");
    }
    models.add(entry.model);
  }
  return models;
}

export function isModelHealthy(
  model: string,
  healthyModels: ReadonlySet<string>,
  aliases: Readonly<Record<string, string>> = {},
): boolean {
  const alias = aliases[model] ?? model.split("/").slice(1).join("/");
  return healthyModels.has(alias);
}

export function highestPriorityHealthyModel<T extends string>(
  priority: readonly T[],
  healthyModels: ReadonlySet<string>,
  aliases: Readonly<Record<string, string>> = {},
): T | undefined {
  return priority.find((model) => isModelHealthy(model, healthyModels, aliases));
}

function waitForCaller<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);

  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
}

/**
 * Reads LiteLLM's current /health result. The cache TTL limits polling traffic;
 * it cannot make gateway-side cached health checks newer than LiteLLM reports.
 */
export class LiteLlmHealthResolver {
  private readonly config: ModelHealthConfig;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private cached?: { fetchedAt: number; models: Set<string> };
  private pending?: Promise<Set<string>>;

  constructor(
    config: ModelHealthConfig,
    dependencies: { fetcher?: typeof fetch; now?: () => number } = {},
  ) {
    if (!config.baseUrl || !config.apiKeyFile)
      throw new Error("LiteLLM health URL and key file are required.");
    const maxAgeMs = config.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (
      !Number.isFinite(maxAgeMs) ||
      maxAgeMs <= 0 ||
      maxAgeMs > MAX_MAX_AGE_MS ||
      !Number.isFinite(timeoutMs) ||
      timeoutMs <= 0 ||
      timeoutMs > MAX_TIMEOUT_MS
    ) {
      throw new Error("Invalid LiteLLM health polling limits.");
    }
    healthEndpoint(config.baseUrl);
    this.config = config;
    this.fetcher = dependencies.fetcher ?? fetch;
    this.now = dependencies.now ?? Date.now;
  }

  async healthyModels(signal?: AbortSignal): Promise<ReadonlySet<string>> {
    signal?.throwIfAborted();
    const now = this.now();
    if (this.cached && now - this.cached.fetchedAt <= (this.config.maxAgeMs ?? DEFAULT_MAX_AGE_MS))
      return new Set(this.cached.models);

    if (!this.pending) {
      const request = this.fetchReport().then((models) => {
        this.cached = { fetchedAt: this.now(), models };
        return models;
      });
      this.pending = request.finally(() => {
        this.pending = undefined;
      });
    }
    const models = await waitForCaller(this.pending, signal);
    return new Set(models);
  }

  private async fetchReport(): Promise<Set<string>> {
    const key = (await readFile(resolveKeyPath(this.config.apiKeyFile), "utf8")).trim();
    if (!key) throw new Error("LiteLLM health key file is empty.");

    const requestSignal = AbortSignal.timeout(this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const response = await this.fetcher(healthEndpoint(this.config.baseUrl), {
      method: "GET",
      headers: { authorization: `Bearer ${key}` },
      signal: requestSignal,
      redirect: "error",
    });
    if (response.status !== 200)
      throw new ModelHealthHttpError(response.status);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error("LiteLLM returned an invalid model health report.");
    }
    return parseReport(body);
  }
}
