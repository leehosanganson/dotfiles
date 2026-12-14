#!/usr/bin/env node
// Scores agent setups on tiered coding tasks and records the runs in Langfuse.
import { parseArgs } from "node:util";
import { adapterPaths, loadAdapters } from "./lib/adapters.ts";
import { loadCases } from "./lib/cases.ts";

const USAGE = `usage: node cli.ts <command> [options]
  check                     check every case offline (original fails, reference passes)
  runtimes                  list the runtime adapters found and their versions
  sync                      upsert the cases into the Langfuse dataset
  run --runtime NAME [--arm NAME] [--cases a,b] [--trials N] [--concurrency N] [--budget-usd N] [--timeout-min N]
  report [--days N] [--local]  print a scorecard from Langfuse runs, or from local copies`;

const parse = () => parseArgs({
  allowPositionals: true,
  options: {
    runtime: { type: "string" }, arm: { type: "string", default: "baseline" }, cases: { type: "string" },
    trials: { type: "string", default: "1" }, concurrency: { type: "string", default: "1" },
    "budget-usd": { type: "string", default: "3" }, days: { type: "string", default: "14" },
    "timeout-min": { type: "string", default: "20" }, local: { type: "boolean", default: false },
  },
});

function positive(name: string, text: string, whole = false): number {
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || (whole && !Number.isInteger(value))) {
    throw new Error(`--${name} must be a positive ${whole ? "whole " : ""}number, got "${text}"`);
  }
  return value;
}

async function main(): Promise<number> {
  const { positionals, values } = parse();
  const command = positionals[0];
  const only = values.cases?.split(",");
  if (command === "check") {
    const { checkCase } = await import("./lib/check.ts");
    let bad = 0;
    for (const testCase of await loadCases(only)) {
      const problems = checkCase(testCase);
      if (problems.length) bad++;
      console.log(`${problems.length ? "FAIL" : "ok  "} ${testCase.id}${problems.map((p) => `\n     - ${p}`).join("")}`);
    }
    return bad ? 1 : 0;
  }
  if (command === "runtimes") {
    const paths = adapterPaths();
    for (const adapter of (await loadAdapters(paths)).values()) console.log(`${adapter.name.padEnd(10)} ${adapter.version?.() ?? "unknown"}`);
    console.log(paths.length ? `adapter files:\n${paths.map((path) => `  ${path}`).join("\n")}` : "no adapter files found");
    return 0;
  }
  if (command === "sync" || command === "run" || command === "report") {
    const adapters = await loadAdapters();
    const { configPath, credentials, sync } = await import("./lib/langfuse.ts");
    if (command === "sync") return sync(await loadCases(only), credentials(configPath(adapters.values())));
    if (command === "run") {
      if (!values.runtime) throw new Error("run needs --runtime");
      const { runExperiment } = await import("./lib/experiment.ts");
      return runExperiment(await loadCases(only), {
        runtime: values.runtime, arm: values.arm, trials: positive("trials", values.trials, true),
        concurrency: positive("concurrency", values.concurrency, true), budgetUsd: positive("budget-usd", values["budget-usd"]),
        timeoutMin: positive("timeout-min", values["timeout-min"]),
      }, adapters);
    }
    const { langfuseRows, localRows, scorecard } = await import("./lib/report.ts");
    const days = positive("days", values.days);
    const rows = values.local ? localRows(days) : await langfuseRows(days, credentials(configPath(adapters.values())));
    console.log(rows.length ? scorecard(rows) : `no runs in the last ${days} days`);
    return 0;
  }
  console.error(USAGE);
  return 2;
}

// Errors print as one message; set DEVWORK_DEBUG=1 for the stack trace.
try {
  process.exitCode = await main();
} catch (failure) {
  console.error(process.env.DEVWORK_DEBUG ? failure : `error: ${failure instanceof Error ? failure.message : String(failure)}`);
  process.exitCode = 1;
}
