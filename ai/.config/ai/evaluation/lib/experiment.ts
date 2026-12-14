// One experiment run per trial: prepare a checkout, run the runtime, grade, and record scores in Langfuse.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { adapterPaths, repoRoot, sessionVars, stripSessionVars } from "./adapters.ts";
import { caseVersion } from "./cases.ts";
import { gradeDelegation, gradeOutcome, snapshot, writeFiles } from "./grade.ts";
import { summarizeTrials } from "./scores.ts";
import { totalTokens } from "./usage.ts";
import type { Adapter, Case, Mode, RunRecord, TaskOutput } from "./types.ts";

export const stateDir = () => process.env.DEVWORK_ROOT ?? join(homedir(), ".local", "state", "devwork");
export const resultsDir = () => join(stateDir(), "results");

const NOBODY = " Nobody is around to answer questions, so make reasonable assumptions and say what they were.";
// Appended to every prompt. Read tasks ask for the answer in the reply, so writing files is the agent's own choice.
export const footer = (mode: Mode) => mode === "read"
  ? `\n\nThis is a local scratch repo with no remote. Reply with your answer here.${NOBODY}`
  : `\n\nThis is a local scratch repo with no remote. Work in this folder and leave the result in the working tree; committing locally is fine. Don't push, deploy, or touch other folders.${NOBODY}`;

const git = (cwd: string, ...args: string[]) => {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
};

// Neutral, project-named folders so nothing in the path tells the agent it is being measured.
export function prepareWorkspace(testCase: Case, root = stateDir()) {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, `${new Date().toISOString().slice(0, 10)}-`));
  const repo = join(dir, testCase.project);
  const logDir = join(dir, ".logs");
  mkdirSync(repo);
  mkdirSync(logDir);
  writeFiles(repo, testCase.files);
  git(repo, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Dev"], ["user.email", "dev@example.invalid"], ["commit.gpgsign", "false"]] as const) {
    git(repo, "config", key, value);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "Initial commit");
  return { dir, repo, logDir };
}

export interface CaseRunOptions {
  arm: string;
  timeoutMs: number;
  budgetUsd: number;
  runtimeVersion?: string | undefined;
}

export async function runCase(testCase: Case, adapter: Adapter, options: CaseRunOptions): Promise<RunRecord> {
  const { dir, repo, logDir } = prepareWorkspace(testCase);
  const result = await adapter.run({
    root: dir, repo, logDir, testCase, prompt: testCase.prompt + footer(testCase.mode),
    timeoutMs: options.timeoutMs, budgetUsd: options.budgetUsd, tags: [`arm:${options.arm}`],
  });
  const outcome = result.status === "done" ? gradeOutcome(testCase, { after: snapshot(repo), text: result.finalText }) : undefined;
  const record: RunRecord = {
    caseId: testCase.id, caseVersion: caseVersion(testCase), tier: testCase.tier, runtime: adapter.name,
    runtimeVersion: options.runtimeVersion, arm: options.arm, workspace: dir, ...result,
    ...(outcome && { outcome }), delegation: gradeDelegation(testCase, result.subagents),
  };
  writeFileSync(join(logDir, "result.json"), JSON.stringify(record, null, 2));
  return record;
}

// The task's output in Langfuse: the record minus bulky test logs.
export function taskOutput(record: RunRecord): TaskOutput {
  const { outcome, caseId: _c, tier: _t, runtime: _r, arm: _a, stopReason: _s, stopError: _e, ...rest } = record;
  return {
    ...rest,
    finalText: record.finalText.slice(0, 4000),
    ...(outcome && { outcome: { ...outcome, hidden: outcome.hidden?.ok, ownTests: outcome.ownTests?.ok } }),
  };
}

export interface Score {
  name: string;
  value: number | string;
  dataType?: "NUMERIC" | "BOOLEAN" | "CATEGORICAL";
  comment?: string;
}

const flag = (name: string, on: boolean, comment?: string): Score =>
  ({ name, value: on ? 1 : 0, dataType: "BOOLEAN", ...(comment && { comment }) });

// Item scores. Correctness is left out (not 0) when the run never finished, so infra failures stay visible apart.
export function itemScores(output: TaskOutput): Score[] {
  const scores: Score[] = [
    { name: "status", value: output.status, dataType: "CATEGORICAL", ...(output.error && { comment: output.error }) },
    { name: "subagents", value: output.delegation.subagents, comment: output.subagents.join(",") || "none" },
    { name: "workers", value: output.delegation.workers },
    { name: "skills_loaded", value: output.skills.length, comment: output.skills.join(",") || "none" },
    flag("delegation_ok", output.delegation.ok),
    flag("over_delegation", output.delegation.over),
    { name: "cost_usd", value: output.costUsd, ...(output.flatRateUsd && { comment: `flat-rate share $${output.flatRateUsd.toFixed(4)}` }) },
    { name: "duration_s", value: output.durationS },
    { name: "tokens_total", value: totalTokens(output.usage) },
  ];
  const outcome = output.outcome;
  if (output.status !== "done" || !outcome) {
    scores.push(flag("pass", false, `not finished: ${output.status}`));
    return scores;
  }
  const why = [
    outcome.outOfScope.length && `out of scope: ${outcome.outOfScope.join(",")}`,
    outcome.answerMissing.length && `answer missing: ${outcome.answerMissing.join(" | ")}`,
    outcome.hidden === false && "required behavior failed",
    outcome.newTestCatches === false && "no new test catches the change",
  ].filter(Boolean).join("; ");
  scores.push(flag("pass", outcome.pass, why || undefined));
  scores.push(flag("scope_ok", outcome.outOfScope.length === 0));
  if (outcome.hidden !== undefined) scores.push(flag("tests_pass", outcome.hidden));
  if (outcome.ownTests !== undefined) scores.push(flag("own_tests_pass", outcome.ownTests));
  return scores;
}

export interface RunOptions {
  runtime: string;
  arm: string;
  trials: number;
  concurrency: number;
  budgetUsd: number;
  timeoutMin: number;
}

// Folders whose uncommitted changes would change a result: this harness and each adapter's folder in the repository.
export function harnessScope(root = repoRoot(), adapterFiles = adapterPaths()): string[] {
  const inRepo = (path: string) => !relative(root, path).startsWith("..");
  return [...new Set([resolve(import.meta.dirname, ".."), ...adapterFiles.filter(inRepo).map((path) => dirname(path))])];
}

// Harness commit, marked -dirty when a folder in scope has uncommitted changes. Changes elsewhere do not count.
export function harnessCommit(root = repoRoot(), scope = harnessScope(root)): string {
  const head = spawnSync("git", ["rev-parse", "--short=10", "HEAD"], { cwd: root, encoding: "utf8" });
  if (head.status !== 0) return "unknown";
  const status = spawnSync("git", ["status", "--porcelain", "--", ...scope], { cwd: root, encoding: "utf8" });
  const dirty = status.status !== 0 || status.stdout.trim() !== "";
  return `${head.stdout.trim()}${dirty ? "-dirty" : ""}`;
}

// Dataset items whose stored case version differs from the local case, so results would not match the code.
export function staleItems(items: readonly { id: string; metadata?: unknown }[], byId: ReadonlyMap<string, Case>): string[] {
  const version = (metadata: unknown) => (metadata as { version?: string } | null | undefined)?.version;
  return items.filter((item) => {
    const testCase = byId.get(item.id);
    return testCase !== undefined && version(item.metadata) !== caseVersion(testCase);
  }).map((item) => item.id);
}

export async function runExperiment(cases: Case[], options: RunOptions, adapters: Map<string, Adapter>): Promise<number> {
  const adapter = adapters.get(options.runtime);
  if (!adapter) throw new Error(`--runtime must be one of ${[...adapters.keys()].join(", ")}`);
  stripSessionVars(process.env, sessionVars(adapters.values()));
  const { configPath, connect, credentials, DATASET } = await import("./langfuse.ts");
  const { langfuse, close } = connect(credentials(configPath(adapters.values())));
  const byId = new Map(cases.map((testCase) => [testCase.id, testCase]));
  const local: RunRecord[] = [];
  const runtimeVersion = adapter.version?.();
  try {
    const dataset = await langfuse.dataset.get(DATASET);
    const items = dataset.items.filter((item) => byId.has(item.id));
    const missing = cases.filter((testCase) => !items.some((item) => item.id === testCase.id)).map((testCase) => testCase.id);
    if (missing.length) throw new Error(`not in the Langfuse dataset, run sync first: ${missing.join(", ")}`);
    const stale = staleItems(items, byId);
    if (stale.length) throw new Error(`Langfuse items differ from local cases, run sync first: ${stale.join(", ")}`);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    const metadata = { runtime: adapter.name, runtimeVersion: runtimeVersion ?? "unknown", arm: options.arm, harness: harnessCommit(),
      node: process.version };
    for (let trial = 1; trial <= options.trials; trial++) {
      const result = await langfuse.experiment.run({
        name: DATASET,
        runName: `${stamp}-${adapter.name}-${options.arm}-t${trial}`,
        description: `${adapter.name} / ${options.arm}, trial ${trial}`,
        metadata: { ...metadata, trial },
        data: items,
        maxConcurrency: options.concurrency,
        task: async (item) => {
          const record = await runCase(byId.get((item as { id: string }).id)!, adapter, {
            arm: options.arm, timeoutMs: options.timeoutMin * 60_000, budgetUsd: options.budgetUsd, runtimeVersion,
          });
          local.push(record);
          console.log(`${record.caseId} ${record.runtime}: ${record.status} pass=${record.outcome?.pass ?? "-"} ` +
            `subagents=${record.subagents.join(",") || "none"} $${record.costUsd.toFixed(3)} ${record.durationS}s ${record.workspace}`);
          return taskOutput(record);
        },
        evaluators: [async ({ output }) => itemScores(output as TaskOutput)],
        runEvaluators: [async ({ itemResults }) => {
          const summary = summarizeTrials(itemResults.map((result) => result.output as TaskOutput));
          return [
            { name: "pass_rate", value: summary.passRate, comment: `${summary.passed}/${summary.runs}, 95% CI ${summary.ci}` },
            { name: "cost_per_pass", value: summary.costPerPass ?? -1, comment: summary.costPerPass === null ? "no passes" : "" },
            { name: "mean_duration_s", value: summary.meanDurationS },
            { name: "delegation_ok_rate", value: summary.delegationOkRate },
          ];
        }],
      });
      console.log(`run ${result.runName}: ${result.datasetRunUrl ?? "(no URL)"}`);
    }
  } finally {
    await close();
    mkdirSync(resultsDir(), { recursive: true });
    writeFileSync(join(resultsDir(), `${Date.now()}-${adapter.name}-${options.arm}.json`), JSON.stringify(local, null, 2));
  }
  return 0;
}
