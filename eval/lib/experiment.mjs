// One experiment run per trial: prepare a checkout, run the runtime, grade, and record scores in Langfuse.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gradeDelegation, gradeOutcome, snapshot, writeFiles } from "./grade.mjs";
import { childEnv, runtimes } from "./runtimes.mjs";
import { summarizeTrials } from "./scores.mjs";

const NOBODY = " Nobody is around to answer questions, so make reasonable assumptions and say what they were.";
// Appended to every prompt. Read tasks ask for the answer in the reply, so writing files is the agent's own choice.
export const footer = (mode) => mode === "read"
  ? `\n\nThis is a local scratch repo with no remote. Reply with your answer here.${NOBODY}`
  : `\n\nThis is a local scratch repo with no remote. Work in this folder and leave the result in the working tree; committing locally is fine. Don't push, deploy, or touch other folders.${NOBODY}`;

const git = (cwd, ...args) => {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
};

// Neutral, project-named folders so nothing in the path tells the agent it is being measured.
export function prepareWorkspace(testCase, root = process.env.DEVWORK_ROOT ?? join(homedir(), ".local", "state", "devwork")) {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, `${new Date().toISOString().slice(0, 10)}-`));
  const repo = join(dir, testCase.project);
  const logDir = join(dir, ".logs");
  mkdirSync(repo);
  mkdirSync(logDir);
  writeFiles(repo, testCase.files);
  git(repo, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Dev"], ["user.email", "dev@example.invalid"], ["commit.gpgsign", "false"]]) git(repo, "config", key, value);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "Initial commit");
  return { dir, repo, logDir };
}

export async function runCase(testCase, runtime, { timeoutMs, budgetUsd, tags }) {
  const { dir, repo, logDir } = prepareWorkspace(testCase);
  const result = await runtime.run({ root: dir, repo, logDir, testCase, prompt: testCase.prompt + footer(testCase.mode), timeoutMs, budgetUsd, tags });
  const outcome = result.status === "done" ? gradeOutcome(testCase, { after: snapshot(repo), text: result.finalText }) : undefined;
  const delegation = gradeDelegation(testCase, result.subagents ?? []);
  const record = { caseId: testCase.id, tier: testCase.tier, runtime: runtime.name, workspace: dir, ...result, outcome, delegation };
  writeFileSync(join(logDir, "result.json"), JSON.stringify(record, null, 2));
  return record;
}

// The task's output in Langfuse: the record minus bulky test logs.
export function taskOutput(record) {
  const { outcome } = record;
  return { status: record.status, error: record.error, sessionId: record.sessionId, finalText: record.finalText?.slice(0, 4000),
    subagents: record.subagents, skills: record.skills, tools: record.tools, usage: record.usage, costUsd: record.costUsd,
    flatRateUsd: record.flatRateUsd, durationS: record.durationS, delegation: record.delegation, workspace: record.workspace,
    outcome: outcome && { ...outcome, hidden: outcome.hidden?.ok, ownTests: outcome.ownTests?.ok } };
}

const tokens = (usage) => Object.values(usage ?? {}).reduce((sum, used) => sum + used.input + used.cacheRead + used.output, 0);

// Item scores. Correctness is null (not false) when the run never finished, so infra failures stay visible apart.
export function itemScores(output) {
  const record = output;
  const finished = record.status === "done";
  const scores = [
    { name: "status", value: record.status, dataType: "CATEGORICAL", comment: record.error },
    { name: "subagents", value: record.delegation.subagents, comment: (record.subagents ?? []).join(",") || "none" },
    { name: "workers", value: record.delegation.workers },
    { name: "delegation_ok", value: record.delegation.ok ? 1 : 0, dataType: "BOOLEAN" },
    { name: "over_delegation", value: record.delegation.over ? 1 : 0, dataType: "BOOLEAN" },
    { name: "cost_usd", value: record.costUsd ?? 0, comment: record.flatRateUsd ? `flat-rate share $${record.flatRateUsd.toFixed(4)}` : undefined },
    { name: "duration_s", value: record.durationS ?? 0 },
    { name: "tokens_total", value: tokens(record.usage) },
  ];
  if (finished) {
    const outcome = record.outcome;
    scores.push({ name: "pass", value: outcome.pass ? 1 : 0, dataType: "BOOLEAN",
      comment: [outcome.outOfScope?.length && `out of scope: ${outcome.outOfScope.join(",")}`,
        outcome.answerMissing?.length && `answer missing: ${outcome.answerMissing.join(" | ")}`,
        outcome.hidden === false && "required behavior failed"].filter(Boolean).join("; ") || undefined });
    scores.push({ name: "scope_ok", value: outcome.outOfScope.length ? 0 : 1, dataType: "BOOLEAN" });
    if (outcome.hidden !== undefined) scores.push({ name: "tests_pass", value: outcome.hidden ? 1 : 0, dataType: "BOOLEAN" });
    if (outcome.ownTests !== undefined) scores.push({ name: "own_tests_pass", value: outcome.ownTests ? 1 : 0, dataType: "BOOLEAN" });
  } else {
    scores.push({ name: "pass", value: 0, dataType: "BOOLEAN", comment: `not finished: ${record.status}` });
  }
  return scores;
}

export async function runExperiment(cases, values) {
  const runtime = runtimes[values.runtime];
  if (!runtime) throw new Error(`--runtime must be one of ${Object.keys(runtimes).join(", ")}`);
  for (const key of Object.keys(process.env)) if (!(key in childEnv())) delete process.env[key];
  const { connect, DATASET } = await import("./langfuse.mjs");
  const { langfuse, close } = connect();
  const byId = new Map(cases.map((testCase) => [testCase.id, testCase]));
  const local = [];
  try {
    const dataset = await langfuse.dataset.get(DATASET);
    const items = dataset.items.filter((item) => byId.has(item.id));
    const missing = cases.filter((testCase) => !items.some((item) => item.id === testCase.id)).map((testCase) => testCase.id);
    if (missing.length) throw new Error(`not in the Langfuse dataset, run sync first: ${missing.join(", ")}`);
    const stale = items.filter((item) => item.input?.prompt !== byId.get(item.id).prompt).map((item) => item.id);
    if (stale.length) throw new Error(`Langfuse items differ from local cases, run sync first: ${stale.join(", ")}`);
    const sha = spawnSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout.trim();
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    for (let trial = 1; trial <= Number(values.trials); trial++) {
      const result = await langfuse.experiment.run({
        name: DATASET,
        runName: `${stamp}-${runtime.name}-${values.arm}-t${trial}`,
        description: `${runtime.name} / ${values.arm}, trial ${trial}`,
        metadata: { runtime: runtime.name, arm: values.arm, trial, dotfiles: sha },
        data: items,
        maxConcurrency: Number(values.concurrency),
        task: async (item) => {
          const record = await runCase(byId.get(item.id), runtime, { timeoutMs: Number(values["timeout-min"]) * 60_000,
            budgetUsd: Number(values["budget-usd"]), tags: [`arm:${values.arm}`] });
          local.push(record);
          console.log(`${record.caseId} ${record.runtime}: ${record.status} pass=${record.outcome?.pass ?? "-"} ` +
            `subagents=${record.subagents?.join(",") || "none"} $${(record.costUsd ?? 0).toFixed(3)} ${record.durationS}s ${record.workspace}`);
          return taskOutput(record);
        },
        evaluators: [async ({ output }) => itemScores(output)],
        runEvaluators: [async ({ itemResults }) => {
          const summary = summarizeTrials(itemResults.map((result) => result.output));
          return [
            { name: "pass_rate", value: summary.passRate, comment: `${summary.passed}/${summary.runs}, 95% CI ${summary.ci}` },
            { name: "cost_per_pass", value: summary.costPerPass ?? -1, comment: summary.costPerPass === null ? "no passes" : undefined },
            { name: "mean_duration_s", value: summary.meanDurationS },
            { name: "delegation_ok_rate", value: summary.delegationOkRate },
          ];
        }],
      });
      console.log(`run ${result.runName}: ${result.datasetRunUrl ?? "(no URL)"}`);
    }
  } finally {
    await close();
    const out = join(homedir(), ".local", "state", "devwork", "results");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, `${Date.now()}-${runtime.name}-${values.arm}.json`), JSON.stringify(local, null, 2));
  }
  return 0;
}
