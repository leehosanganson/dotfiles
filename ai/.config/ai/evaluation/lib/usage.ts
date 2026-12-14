// Token totals and API-equivalent prices from per-model usage.
import type { Usage } from "./types.ts";

export interface Price {
  // US dollars per token.
  input: number;
  cacheRead: number;
  output: number;
  // Billed to a flat-rate plan; still priced so runtimes compare at list price.
  flatRate?: boolean;
}

export function priceUsage(usage: Usage, prices: Record<string, Price>): { costUsd: number; flatRateUsd: number } {
  let costUsd = 0;
  let flatRateUsd = 0;
  for (const [model, used] of Object.entries(usage)) {
    const price = prices[model];
    if (!price) continue;
    const cost = used.input * price.input + used.cacheRead * price.cacheRead + used.output * price.output;
    costUsd += cost;
    if (price.flatRate) flatRateUsd += cost;
  }
  return { costUsd, flatRateUsd };
}

export const totalTokens = (usage: Usage | undefined) =>
  Object.values(usage ?? {}).reduce((sum, used) => sum + used.input + used.cacheRead + used.output, 0);
