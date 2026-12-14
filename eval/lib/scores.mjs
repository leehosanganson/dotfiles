// Run-level numbers shared by the experiment's run evaluators and the report.
export function wilson(passed, runs, z = 1.96) {
  if (!runs) return "n/a";
  const p = passed / runs;
  const center = p + z * z / (2 * runs);
  const margin = z * Math.sqrt(p * (1 - p) / runs + z * z / (4 * runs * runs));
  const scale = 1 + z * z / runs;
  return `${Math.round(100 * (center - margin) / scale)}-${Math.round(100 * (center + margin) / scale)}%`;
}

const mean = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

// outputs: task outputs ({ status, outcome, delegation, costUsd, durationS }). Unfinished runs count as not passing.
export function summarizeTrials(outputs) {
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
