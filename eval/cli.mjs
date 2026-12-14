#!/usr/bin/env node
// Scores the pi and Claude Code setups on tiered coding tasks and records the runs in Langfuse.
import { parseArgs } from "node:util";
import { loadCases } from "./lib/cases.mjs";

const USAGE = `usage: cli.mjs <command> [options]
  check                     check every case offline (original fails, reference passes)
  sync                      upsert the cases into the Langfuse dataset
  run --runtime pi|claude|fake [--arm NAME] [--cases a,b] [--trials N] [--concurrency N] [--budget-usd N]
  report [--days N] [--local]  print a scorecard from Langfuse runs, or from local copies`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    runtime: { type: "string" }, arm: { type: "string", default: "baseline" }, cases: { type: "string" },
    trials: { type: "string", default: "1" }, concurrency: { type: "string", default: "1" },
    "budget-usd": { type: "string", default: "3" }, days: { type: "string", default: "14" },
    "timeout-min": { type: "string", default: "20" }, local: { type: "boolean", default: false },
  },
});
const only = values.cases?.split(",");

async function main(command) {
  if (command === "check") {
    const { checkCase } = await import("./lib/check.mjs");
    let bad = 0;
    for (const testCase of await loadCases(only)) {
      const problems = checkCase(testCase);
      bad += problems.length > 0;
      console.log(`${problems.length ? "FAIL" : "ok  "} ${testCase.id}${problems.map((p) => `\n     - ${p}`).join("")}`);
    }
    return bad ? 1 : 0;
  }
  if (command === "sync") return (await import("./lib/langfuse.mjs")).sync(await loadCases(only));
  if (command === "run") return (await import("./lib/experiment.mjs")).runExperiment(await loadCases(only), values);
  if (command === "report") return (await import("./lib/report.mjs")).report(values);
  console.error(USAGE);
  return 2;
}

process.exitCode = await main(positionals[0]);
