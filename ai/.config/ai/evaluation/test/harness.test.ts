import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADAPTER_SUFFIX, adapterPaths, fake, loadAdapters, sessionVars, stripSessionVars } from "../lib/adapters.ts";
import { caseVersion, datasetItem, loadCases } from "../lib/cases.ts";
import { checkCase } from "../lib/check.ts";
import { harnessCommit, itemScores, staleItems, taskOutput } from "../lib/experiment.ts";
import { changedPaths, globMatch, gradeDelegation, gradeOutcome, outOfScope } from "../lib/grade.ts";
import { localRows, scorecard } from "../lib/report.ts";
import { summarizeTrials, wilson } from "../lib/scores.ts";
import { priceUsage } from "../lib/usage.ts";
import type { Case, RunRecord } from "../lib/types.ts";

const roots: string[] = [];
const scratch = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
};
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const half: Case = {
  id: "half", tier: 1, project: "mathbits", title: "half", mode: "edit",
  prompt: "half(3) should be 1.5. Fix it and add a regression test.",
  files: {
    "half.mjs": "export const half = (n) => Math.floor(n / 2);\n",
    "half.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {half} from './half.mjs';\ntest('even', () => assert.equal(half(4), 2));\n",
  },
  scope: ["half.mjs", "*.test.mjs"],
  hiddenTests: { "zz-check-half.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {half} from './half.mjs';\ntest('odd', () => assert.equal(half(3), 1.5));\n" },
  requireNewTest: true,
  reference: {
    "half.mjs": "export const half = (n) => n / 2;\n",
    "half.test.mjs": "import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {half} from './half.mjs';\ntest('even', () => assert.equal(half(4), 2));\ntest('odd', () => assert.equal(half(3), 1.5));\n",
  },
  expect: { subagents: [0, 1], workers: [0, 0] },
};

const record = (overrides: Partial<RunRecord> = {}): RunRecord => ({
  caseId: "half", caseVersion: "v1", tier: 1, runtime: "pi", arm: "base", workspace: "/tmp/w", status: "done", finalText: "ok",
  subagents: ["worker"], skills: ["planning"], tools: {}, usage: { m: { input: 10, cacheRead: 5, output: 1 } }, costUsd: 0.5,
  durationS: 30, delegation: gradeDelegation(half, ["worker"]),
  outcome: { pass: true, changed: [], outOfScope: [], answerMissing: [], hidden: { ok: true, ran: true, output: "" },
    ownTests: { ok: true, ran: true, output: "" } },
  ...overrides,
});

test("globs match within a segment, and **/ across folders", () => {
  assert.ok(globMatch("*.test.mjs", "a.test.mjs"));
  assert.ok(!globMatch("*.test.mjs", "src/a.test.mjs"));
  assert.ok(globMatch("**/*.test.mjs", "src/deep/a.test.mjs"));
  assert.ok(globMatch("**/*.test.mjs", "a.test.mjs"));
  assert.ok(globMatch("src/pricing/*", "src/pricing/codes.mjs"));
  assert.deepEqual(outOfScope(["half.mjs", "notes.md"], half.scope), ["notes.md"]);
});

test("changed paths include edits, additions, and deletions", () => {
  assert.deepEqual(changedPaths({ a: "1", b: "2" }, { a: "1", b: "3", c: "4" }), ["b", "c"]);
  assert.deepEqual(changedPaths({ a: "1" }, {}), ["a"]);
});

test("the original code fails, the reference passes, and a fix without a catching test fails", () => {
  assert.equal(gradeOutcome(half, { after: half.files }).pass, false);
  const solved = gradeOutcome(half, { after: { ...half.files, ...half.reference } });
  assert.equal(solved.pass, true);
  assert.equal(solved.newTestCatches, true);
  const untested = gradeOutcome(half, { after: { ...half.files, "half.mjs": half.reference!["half.mjs"]! } });
  assert.equal(untested.hidden?.ok, true);
  assert.equal(untested.pass, false, "requireNewTest needs a test that fails on the original");
  const stray = gradeOutcome(half, { after: { ...half.files, ...half.reference, "notes.md": "x" } });
  assert.deepEqual(stray.outOfScope, ["notes.md"]);
  assert.equal(stray.pass, false);
  assert.deepEqual(checkCase(half), []);
});

test("passing hidden tests cannot hide a regression in existing project tests", () => {
  const after = { ...half.files, "half.mjs": "export const half = () => 1.5;\n" };
  const graded = gradeOutcome({ ...half, requireNewTest: false }, { after });
  assert.equal(graded.hidden?.ok, true);
  assert.equal(graded.ownTests?.ok, false);
  assert.equal(graded.pass, false);
});

test("read cases pass only with every answer pattern and no file changes", () => {
  const lookup: Case = { id: "q", tier: 0, project: "app", title: "q", mode: "read", prompt: "Where is the limit set?",
    files: { "a.mjs": "export const limit = 3;\n" }, answer: ["a\\.mjs", "\\b3\\b"], referenceAnswer: "It is 3, in a.mjs." };
  assert.equal(gradeOutcome(lookup, { after: lookup.files, text: "a.mjs sets it to 3" }).pass, true);
  assert.deepEqual(gradeOutcome(lookup, { after: lookup.files, text: "a.mjs" }).answerMissing, ["\\b3\\b"]);
  assert.equal(gradeOutcome(lookup, { after: { ...lookup.files, "b.md": "x" }, text: "a.mjs 3" }).pass, false);
  assert.deepEqual(checkCase(lookup), []);
});

test("case checks reject prompts that reveal the measurement", () => {
  assert.match(checkCase({ ...half, prompt: "This is an eval: fix half." }).join(), /reveal/);
  assert.match(checkCase({ ...half, project: "bench-fixture" }).join(), /reveal/);
});

test("delegation is graded against the case's ranges", () => {
  assert.deepEqual(gradeDelegation(half, []), { subagents: 0, workers: 0, explorers: 0, evaluators: 0, ok: true, over: false });
  const busy = gradeDelegation(half, ["explorer", "worker"]);
  assert.equal(busy.ok, false);
  assert.equal(busy.over, true);
  assert.equal(gradeDelegation({ expect: { workers: [2, null] } }, ["worker", "worker", "worker"]).ok, true);
  assert.equal(gradeDelegation({}, ["worker"]).ok, true);
});

test("prices count flat-rate models at list price and report their share", () => {
  const usage = { a: { input: 10, cacheRead: 100, output: 2 }, b: { input: 1, cacheRead: 0, output: 0 }, unknown: { input: 5, cacheRead: 0, output: 0 } };
  assert.deepEqual(priceUsage(usage, { a: { input: 1, cacheRead: 0.1, output: 10, flatRate: true }, b: { input: 2, cacheRead: 0, output: 0 } }),
    { costUsd: 42, flatRateUsd: 40 });
});

test("scores keep unfinished runs apart from wrong ones", () => {
  const scores = Object.fromEntries(itemScores(taskOutput(record())).map((s) => [s.name, s.value]));
  assert.equal(scores.pass, 1);
  assert.equal(scores.tests_pass, 1);
  assert.equal(scores.delegation_ok, 0);
  assert.equal(scores.over_delegation, 0);
  assert.equal(scores.tokens_total, 16);
  assert.equal(scores.skills_loaded, 1);
  const { outcome: _, ...unfinished } = record({ status: "timeout", error: "slow", subagents: [], delegation: gradeDelegation(half, []) });
  const timeout = itemScores(taskOutput(unfinished));
  assert.equal(timeout.find((s) => s.name === "status")?.value, "timeout");
  assert.equal(timeout.find((s) => s.name === "pass")?.value, 0);
  assert.equal(timeout.find((s) => s.name === "tests_pass"), undefined);
});

test("task outputs drop test logs and keep the case version", () => {
  const output = taskOutput(record());
  assert.equal(output.outcome?.hidden, true);
  assert.equal(output.caseVersion, "v1");
  assert.equal(JSON.stringify(output).includes('"ran"'), false);
});

test("run summaries give pass rate, Wilson interval, and cost per pass", () => {
  assert.equal(wilson(0, 0), "n/a");
  assert.equal(wilson(5, 10), "24-76%");
  const summary = summarizeTrials([
    { status: "done", outcome: { pass: true }, costUsd: 1, durationS: 10, delegation: { ok: true } },
    { status: "done", outcome: { pass: false }, costUsd: 1, durationS: 20, delegation: { ok: false } },
    { status: "error", costUsd: 0, durationS: 0 },
  ]);
  assert.deepEqual({ ...summary, ci: undefined }, { runs: 3, passed: 1, passRate: 1 / 3, ci: undefined, costUsd: 2, costPerPass: 2,
    meanDurationS: 10, delegationOkRate: 1 / 3, unfinished: 1 });
  const card = scorecard([{ runtime: "pi", arm: "base", caseId: "half", output: { status: "done", outcome: { pass: true }, costUsd: 0.1,
    durationS: 5, subagents: ["worker"], delegation: { ok: true } } }]);
  assert.match(card, /pi \/ base: 1\/1 pass/);
  assert.match(card, /half .*workerx1/);
});

test("the scorecard flags a case whose runs used different case versions", () => {
  const row = (caseVersion: string) => ({ runtime: "pi", arm: "base", caseId: "half", output: { status: "done", outcome: { pass: true }, caseVersion } });
  assert.match(scorecard([row("a"), row("b")]), /mixes 2 case versions/);
  assert.doesNotMatch(scorecard([row("a"), row("a")]), /mixes/);
});

test("local results give the arm from the record, or from the file name for older files", () => {
  const dir = scratch("devwork-results-");
  const now = Date.now();
  writeFileSync(join(dir, `${now}-pi-baseline-v2.json`), JSON.stringify([record({ arm: "from-record" })]));
  const { arm: _, ...older } = record();
  writeFileSync(join(dir, `${now + 1}-pi-baseline-v2.json`), JSON.stringify([older]));
  assert.deepEqual(localRows(1, dir).map((row) => row.arm), ["from-record", "baseline-v2"]);
  assert.deepEqual(localRows(1, join(dir, "missing")), []);
});

test("case versions change with any graded content, and dataset items carry the version but never the reference", () => {
  assert.equal(caseVersion(half), caseVersion({ ...half }));
  assert.equal(caseVersion(half), caseVersion(Object.fromEntries(Object.entries(half).reverse()) as unknown as Case));
  assert.notEqual(caseVersion(half), caseVersion({ ...half, scope: ["half.mjs"] }));
  assert.notEqual(caseVersion(half), caseVersion({ ...half, reference: { "half.mjs": "x" } }));
  const answered = { ...half, referenceAnswer: "x" };
  const item = datasetItem(answered);
  assert.equal(item.id, "half");
  assert.equal(item.metadata.version, caseVersion(answered));
  assert.notEqual(item.metadata.version, caseVersion(half));
  assert.equal(JSON.stringify(item).includes("=> n / 2"), false);
  assert.deepEqual(Object.keys(item.expectedOutput).sort(), ["answer", "expect", "hiddenTests", "requireNewTest", "scope"]);
});

test("runs refuse dataset items whose case version differs from the local case", () => {
  const byId = new Map([[half.id, half]]);
  assert.deepEqual(staleItems([datasetItem(half)], byId), []);
  assert.deepEqual(staleItems([datasetItem({ ...half, prompt: "older wording" })], byId), ["half"]);
  assert.deepEqual(staleItems([{ id: "half", metadata: null }, { id: "half" }], byId), ["half", "half"]);
  assert.deepEqual(staleItems([{ id: "other", metadata: {} }], byId), []);
});

test("the harness commit is marked dirty only for changes inside its scope", () => {
  const dir = scratch("devwork-git-");
  const git = (...args: string[]) => assert.equal(spawnSync("git", args, { cwd: dir }).status, 0, `git ${args.join(" ")}`);
  for (const folder of ["harness", "elsewhere"]) {
    mkdirSync(join(dir, folder));
    writeFileSync(join(dir, folder, "file.txt"), "one\n");
  }
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "init");
  const scope = [join(dir, "harness")];
  assert.match(harnessCommit(dir, scope), /^[0-9a-f]{7,}$/);
  writeFileSync(join(dir, "elsewhere", "file.txt"), "two\n");
  assert.match(harnessCommit(dir, scope), /^[0-9a-f]{7,}$/);
  writeFileSync(join(dir, "harness", "new.txt"), "new\n");
  assert.match(harnessCommit(dir, scope), /-dirty$/);
});

test("with several changes, each one needs a test that catches it", async () => {
  const [twoFixes] = await loadCases(["t4-parallel"]);
  assert.ok(twoFixes?.reference);
  const solved = { ...twoFixes.files, ...twoFixes.reference };
  assert.equal(gradeOutcome(twoFixes, { after: solved }).pass, true);
  const oneTested = { ...solved, "time/duration.test.mjs": twoFixes.files["time/duration.test.mjs"]! };
  const graded = gradeOutcome(twoFixes, { after: oneTested });
  assert.equal(graded.hidden?.ok, true);
  assert.equal(graded.newTestCatches, false);
  assert.equal(graded.pass, false);
});

test("adapters are found by file name in the repository and load with unique names", async () => {
  const paths = adapterPaths({});
  assert.ok(paths.length > 0, "no adapter files found");
  assert.ok(paths.every((path) => path.endsWith(ADAPTER_SUFFIX)));
  const adapters = await loadAdapters(paths);
  assert.equal(adapters.size, paths.length + 1, "each file adds one runtime, plus the built-in fake");
  for (const adapter of adapters.values()) {
    assert.equal(typeof adapter.run, "function");
    assert.ok(adapter.sessionVars === undefined || adapter.sessionVars.every((name) => /^[A-Z][A-Z0-9_]*$/.test(name)));
  }
});

test("extra adapters load from DEVWORK_ADAPTERS, and duplicate or malformed ones are rejected", async () => {
  const dir = scratch("devwork-adapters-");
  const good = join(dir, `extra${ADAPTER_SUFFIX}`);
  writeFileSync(good, `export default { name: "extra", run: async () => ({}) };\n`);
  assert.ok(adapterPaths({ DEVWORK_ADAPTERS: good }).includes(good));
  assert.ok((await loadAdapters([good])).has("extra"));
  await assert.rejects(loadAdapters([good, good]), /already loaded/);
  mkdirSync(join(dir, "bad"));
  const bad = join(dir, "bad", `bad${ADAPTER_SUFFIX}`);
  writeFileSync(bad, `export default { name: "bad" };\n`);
  await assert.rejects(loadAdapters([bad]), /must be an adapter/);
  assert.throws(() => adapterPaths({ DEVWORK_ADAPTERS: join(dir, `typo${ADAPTER_SUFFIX}`) }), /do not exist/);
});

test("session variables of every runtime are stripped from the environment", () => {
  const env: NodeJS.ProcessEnv = { KEEP: "1", A_SESSION: "x", B_DEPTH: "1" };
  stripSessionVars(env, sessionVars([{ ...fake, sessionVars: ["A_SESSION"] }, { ...fake, name: "b", sessionVars: ["B_DEPTH"] }]));
  assert.deepEqual(env, { KEEP: "1" });
});

test("the fake runtime applies the reference and the expected minimum delegation", async () => {
  const [twoFixes] = await loadCases(["t4-parallel"]);
  const repo = scratch("devwork-fake-");
  const result = await fake.run({ root: repo, repo, logDir: repo, testCase: twoFixes!, prompt: "", timeoutMs: 1, budgetUsd: 1, tags: [] });
  assert.deepEqual(result.subagents, ["worker", "worker"]);
  assert.equal(result.status, "done");
});
