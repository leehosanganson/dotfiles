// Scorecard per runtime and arm, broken down by case. Reads Langfuse experiment items, or local copies with --local.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { resultsDir } from "./experiment.ts";
import { summarizeTrials } from "./scores.ts";
import type { Credentials } from "./langfuse.ts";
import type { Role, RunRecord, TrialOutput } from "./types.ts";

export interface Row {
  runtime: string;
  arm: string;
  caseId: string;
  output: TrialOutput | undefined;
}

const money = (value: number | null) => value === null ? "n/a" : `$${value.toFixed(3)}`;

function roleMix(roles: Role[]): string {
  const counts: Record<string, number> = {};
  for (const role of roles) counts[role] = (counts[role] ?? 0) + 1;
  return Object.entries(counts).map(([role, count]) => `${role}x${count}`).join(" ") || "none";
}

export function scorecard(rows: Row[]): string {
  const groups = Map.groupBy(rows, (row) => `${row.runtime} / ${row.arm}`);
  const lines: string[] = [];
  for (const [label, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const all = summarizeTrials(group.map((row) => row.output));
    lines.push(`${label}: ${all.passed}/${all.runs} pass (95% CI ${all.ci}), ${money(all.costUsd)} total, ` +
      `${money(all.costPerPass)} per pass, mean ${Math.round(all.meanDurationS)}s, delegation as expected ${Math.round(100 * all.delegationOkRate)}%` +
      (all.unfinished ? `, ${all.unfinished} unfinished` : ""));
    lines.push(`  ${"case".padEnd(14)} runs pass  cost/run   time  subagents/run (roles)`.padEnd(70) + "delegation");
    for (const [caseId, runs] of [...Map.groupBy(group, (row) => row.caseId)].sort(([a], [b]) => a.localeCompare(b))) {
      const s = summarizeTrials(runs.map((row) => row.output));
      const roles = runs.flatMap((row) => row.output?.subagents ?? []);
      const over = runs.filter((row) => row.output?.delegation?.over).length;
      const versions = new Set(runs.map((row) => row.output?.caseVersion ?? "unversioned"));
      const left = `  ${caseId.padEnd(14)} ${String(s.runs).padStart(4)} ${String(s.passed).padStart(4)}  ${money(s.costUsd / s.runs).padStart(8)}` +
        ` ${String(Math.round(s.meanDurationS)).padStart(5)}s  ${(roles.length / s.runs).toFixed(1)} (${roleMix(roles)})`;
      lines.push(`${left.padEnd(70)}${Math.round(100 * s.delegationOkRate)}% ok${over ? `, ${over} over` : ""}` +
        (versions.size > 1 ? `  [mixes ${versions.size} case versions: not comparable]` : ""));
    }
    if (all.runs < 5) lines.push(`  note: ${all.runs} runs is a smoke-level sample; small differences are noise`);
  }
  return lines.join("\n");
}

export function localRows(days: number, dir = resultsDir()): Row[] {
  if (!existsSync(dir)) return [];
  const since = Date.now() - days * 86_400_000;
  return readdirSync(dir).filter((name) => Number(name.split("-")[0]) >= since).flatMap((name) => {
    // Older files lack the arm field; their name is `<ms>-<runtime>-<arm>.json`.
    const armFromName = name.replace(/^\d+-[a-z0-9]+-/, "").replace(/\.json$/, "");
    const records = JSON.parse(readFileSync(join(dir, name), "utf8")) as RunRecord[];
    return records.map((record) => ({
      runtime: record.runtime, arm: record.arm ?? armFromName, caseId: record.caseId,
      output: { ...record, ...(record.outcome && { outcome: record.outcome }) },
    }));
  });
}

interface ItemsPage {
  data?: { experimentItemId?: string; input?: unknown; output?: unknown; experimentMetadata?: { runtime?: string; arm?: string } }[];
  meta?: { cursor?: string; nextCursor?: string };
}

const parse = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;

export async function langfuseRows(days: number, creds: Credentials): Promise<Row[]> {
  const { get, DATASET } = await import("./langfuse.ts");
  const fromStartTime = new Date(Date.now() - days * 86_400_000).toISOString();
  const { id: datasetId } = await get<{ id: string }>(creds, `/api/public/v2/datasets/${DATASET}`);
  const rows: Row[] = [];
  let cursor: string | undefined;
  do {
    const page = await get<ItemsPage>(creds, "/api/public/experiment-items", {
      fromStartTime, datasetId, cursor, limit: 100, fields: "core,io,experimentMetadata",
    });
    if (!page.data?.length) break;
    for (const item of page.data) {
      const meta = item.experimentMetadata ?? {};
      const input = parse(item.input) as { caseId?: string } | undefined;
      rows.push({ runtime: meta.runtime ?? "?", arm: meta.arm ?? "?", caseId: input?.caseId ?? item.experimentItemId ?? "?",
        output: parse(item.output) as TrialOutput | undefined });
    }
    cursor = page.meta?.cursor ?? page.meta?.nextCursor;
  } while (cursor);
  return rows;
}
