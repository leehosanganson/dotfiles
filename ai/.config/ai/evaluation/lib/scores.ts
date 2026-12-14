// Run-level numbers shared by the experiment's run evaluators and the report.
import type { TrialOutput } from "./types.ts";

// Wilson score interval for a pass rate, as "low-high%".
export function wilson(passed: number, runs: number, z = 1.96): string {
  if (!runs) return "n/a";
  const p = passed / runs;
  const center = p + z * z / (2 * runs);
  const margin = z * Math.sqrt(p * (1 - p) / runs + z * z / (4 * runs * runs));
  const scale = 1 + z * z / runs;
  return `${Math.round(100 * (center - margin) / scale)}-${Math.round(100 * (center + margin) / scale)}%`;
}

const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

export interface TrialSummary {
  runs: number;
  passed: number;
  passRate: number;
  ci: string;
  costUsd: number;
  costPerPass: number | null;
  meanDurationS: number;
  delegationOkRate: number;
  unfinished: number;
}

// Unfinished runs count as not passing.
export function summarizeTrials(outputs: (TrialOutput | undefined)[]): TrialSummary {
  const runs = outputs.length;
  const passed = outputs.filter((output) => output?.outcome?.pass).length;
  const cost = outputs.reduce((sum, output) => sum + (output?.costUsd ?? 0), 0);
  return {
    runs, passed,
    passRate: runs ? passed / runs : 0,
    ci: wilson(passed, runs),
    costUsd: cost,
    costPerPass: passed ? cost / passed : null,
    meanDurationS: mean(outputs.map((output) => output?.durationS ?? 0)),
    delegationOkRate: runs ? outputs.filter((output) => output?.delegation?.ok).length / runs : 0,
    unfinished: outputs.filter((output) => output?.status !== "done").length,
  };
}
