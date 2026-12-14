// Scorecard per runtime and arm, broken down by case. Reads Langfuse experiment items, or local copies with --local.
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { summarizeTrials } from "./scores.mjs";

const money = (value) => value === null ? "n/a" : `$${value.toFixed(3)}`;

function roleMix(roles) {
  const counts = {};
  for (const role of roles) counts[role] = (counts[role] ?? 0) + 1;
  return Object.entries(counts).map(([role, count]) => `${role}x${count}`).join(" ") || "none";
}

// rows: { runtime, arm, caseId, output }
export function scorecard(rows) {
  const groups = Map.groupBy(rows, (row) => `${row.runtime} / ${row.arm}`);
  const lines = [];
  for (const [label, group] of [...groups].sort()) {
    const all = summarizeTrials(group.map((row) => row.output));
    lines.push(`${label}: ${all.passed}/${all.runs} pass (95% CI ${all.ci}), ${money(all.costUsd)} total, ` +
      `${money(all.costPerPass)} per pass, mean ${Math.round(all.meanDurationS)}s, delegation as expected ${Math.round(100 * all.delegationOkRate)}%` +
      (all.unfinished ? `, ${all.unfinished} unfinished` : ""));
    lines.push(`  ${"case".padEnd(14)} runs pass  cost/run   time  subagents/run (roles)`.padEnd(70) + "delegation");
    for (const [caseId, runs] of [...Map.groupBy(group, (row) => row.caseId)].sort()) {
      const s = summarizeTrials(runs.map((row) => row.output));
      const roles = runs.flatMap((row) => row.output?.subagents ?? []);
      const over = runs.filter((row) => row.output?.delegation?.over).length;
      const left = `  ${caseId.padEnd(14)} ${String(s.runs).padStart(4)} ${String(s.passed).padStart(4)}  ${money(s.costUsd / s.runs).padStart(8)}` +
        ` ${String(Math.round(s.meanDurationS)).padStart(5)}s  ${(roles.length / s.runs).toFixed(1)} (${roleMix(roles)})`;
      lines.push(`${left.padEnd(70)}${Math.round(100 * s.delegationOkRate)}% ok${over ? `, ${over} over` : ""}`);
    }
    if (all.runs < 5) lines.push(`  note: ${all.runs} runs is a smoke-level sample; small differences are noise`);
  }
  return lines.join("\n");
}

function localRows(days) {
  const dir = join(homedir(), ".local", "state", "devwork", "results");
  const since = Date.now() - days * 86_400_000;
  return readdirSync(dir).filter((name) => Number(name.split("-")[0]) >= since).flatMap((name) => {
    const arm = name.replace(/^\d+-[a-z]+-/, "").replace(/\.json$/, "");
    return JSON.parse(readFileSync(join(dir, name), "utf8")).map((record) => ({ runtime: record.runtime, arm, caseId: record.caseId,
      output: { ...record, outcome: record.outcome && { ...record.outcome, hidden: record.outcome.hidden?.ok } } }));
  });
}

async function langfuseRows(days) {
  const { get, DATASET } = await import("./langfuse.mjs");
  const fromStartTime = new Date(Date.now() - days * 86_400_000).toISOString();
  const { id: datasetId } = await get(`/api/public/v2/datasets/${DATASET}`);
  const rows = [];
  let cursor;
  do {
    const page = await get("/api/public/experiment-items", { fromStartTime, datasetId, cursor, limit: 100,
      fields: "core,io,experimentMetadata" });
    if (!page.data?.length) break;
    for (const item of page.data ?? []) {
      const meta = item.experimentMetadata ?? {};
      const output = typeof item.output === "string" ? JSON.parse(item.output) : item.output;
      const input = typeof item.input === "string" ? JSON.parse(item.input) : item.input;
      rows.push({ runtime: meta.runtime ?? "?", arm: meta.arm ?? "?", caseId: input?.caseId ?? item.experimentItemId ?? "?", output });
    }
    cursor = page.meta?.cursor ?? page.meta?.nextCursor;
  } while (cursor);
  return rows;
}

export async function report(values) {
  const days = Number(values.days);
  const rows = values.local ? localRows(days) : await langfuseRows(days);
  console.log(rows.length ? scorecard(rows) : `no runs in the last ${days} days`);
  return 0;
}
