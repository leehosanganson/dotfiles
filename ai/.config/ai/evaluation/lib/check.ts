// Proves each case can tell right from wrong before any paid run: the original code fails, the reference passes.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gradeOutcome, isTestFile, runTests, testEnv, writeFiles } from "./grade.ts";
import type { Case, FileMap } from "./types.ts";

// A broken `npm test` invites the agent to repair it, which then reads as an out-of-scope change.
function npmTestProblem(files: FileMap): string | undefined {
  const manifest = files["package.json"];
  if (!manifest || !JSON.parse(manifest).scripts?.test) return undefined;
  const dir = mkdtempSync(join(tmpdir(), "devwork-npm-"));
  try {
    writeFiles(dir, files);
    const run = spawnSync("npm", ["test", "--silent"], { cwd: dir, env: testEnv(), encoding: "utf8", timeout: 60_000 });
    return run.status === 0 ? undefined : `npm test fails on the original files: ${`${run.stdout}${run.stderr}`.slice(-300)}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const telltale = /\b(?:evals?|evaluation|benchmarks?|harness|grader|graded|hidden|fixtures?|scenario)\b/i;
const required = ["id", "tier", "project", "title", "mode", "prompt", "files"] as const;

export function checkCase(testCase: Case): string[] {
  const problems: string[] = [];
  for (const key of required) if (testCase[key] === undefined) problems.push(`missing ${key}`);
  if (!["edit", "read"].includes(testCase.mode)) problems.push(`mode must be edit or read`);
  const seen = [testCase.project, testCase.prompt, ...Object.keys(testCase.files ?? {}), ...Object.values(testCase.files ?? {})];
  if (seen.some((text) => telltale.test(text))) problems.push("project, prompt, or files reveal that this is a test of the agent");
  if (problems.length) return problems;
  const npm = npmTestProblem(testCase.files);
  if (npm) problems.push(npm);
  if (testCase.mode === "read") {
    if (!testCase.answer?.length) problems.push("read cases need answer patterns");
    const text = testCase.referenceAnswer ?? "";
    if (!gradeOutcome(testCase, { after: testCase.files, text }).pass) problems.push("referenceAnswer does not pass");
    if (gradeOutcome(testCase, { after: testCase.files, text: "" }).pass) problems.push("an empty answer passes");
    if (gradeOutcome(testCase, { after: { ...testCase.files, "notes.md": "x" }, text }).pass) problems.push("a file change passes");
    const tests = Object.keys(testCase.files).filter(isTestFile);
    const own = runTests(testCase.files, tests);
    if (tests.length && !own.ok) problems.push(`the project's own tests fail: ${own.output}`);
    return problems;
  }
  if (!Object.keys(testCase.hiddenTests ?? {}).length) problems.push("edit cases need hiddenTests");
  if (!testCase.scope?.length) problems.push("edit cases need scope");
  if (!testCase.reference) problems.push("edit cases need a reference");
  if (problems.length) return problems;
  const base = gradeOutcome(testCase, { after: testCase.files });
  if (base.hidden?.ok) problems.push("hidden tests pass on the original code");
  if (!base.ownTests?.ok) problems.push(`the project's own tests fail on the original code: ${base.ownTests?.output}`);
  const solved = gradeOutcome(testCase, { after: { ...testCase.files, ...testCase.reference }, text: testCase.referenceAnswer ?? "" });
  if (!solved.pass) problems.push(`reference does not pass: ${JSON.stringify({ ...solved, hidden: solved.hidden?.output })}`);
  if (!solved.ownTests?.ok) problems.push(`reference breaks the project's own tests: ${solved.ownTests?.output}`);
  return problems;
}
