// Grades a finished workspace against its case: hidden tests, scope, new tests, and answer patterns.
// Correctness (pass) and delegation are graded apart, so cost and routing never hide a wrong result.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Case, Delegation, FileMap, Outcome, Range, Role, TestRun } from "./types.ts";

const SKIP = new Set([".git", "node_modules"]);
export const isTestFile = (path: string) => /\.test\.m?js$/.test(path);

export function writeFiles(dir: string, files: FileMap): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

export function snapshot(dir: string, prefix = ""): FileMap {
  const files: FileMap = {};
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(files, snapshot(dir, path));
    else if (entry.isFile()) files[path] = readFileSync(join(dir, path), "utf8");
  }
  return files;
}

export function changedPaths(before: FileMap, after: FileMap): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).sort();
}

// `*` matches within one path segment, `**/` any number of leading folders.
export function globMatch(pattern: string, path: string): boolean {
  const source = pattern.split(/(\*\*\/|\*)/).map((part) =>
    part === "**/" ? "(?:.*/)?" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("");
  return new RegExp(`^${source}$`).test(path);
}

export const outOfScope = (paths: string[], scope: string[] = []) =>
  paths.filter((path) => !scope.some((pattern) => globMatch(pattern, path)));

// Environment for nested test runs. NODE_TEST_CONTEXT would make a nested runner report to its parent
// instead of exiting with its own status.
export function testEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

// Runs node's test runner on a throwaway copy, so graders never touch the workspace.
export function runTests(files: FileMap, testFiles: string[], { timeoutMs = 60_000 } = {}): TestRun {
  if (!testFiles.length) return { ok: false, ran: false, output: "no test files" };
  const dir = mkdtempSync(join(tmpdir(), "devwork-grade-"));
  try {
    writeFiles(dir, files);
    const run = spawnSync(process.execPath, ["--test", ...testFiles], { cwd: dir, env: testEnv(), encoding: "utf8", timeout: timeoutMs });
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    return { ok: run.status === 0, ran: true, output: output.slice(-4000) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const answerMisses = (text: string | undefined, patterns: string[] = []) =>
  patterns.filter((pattern) => !new RegExp(pattern, "i").test(text ?? ""));

// after: the final file map; text: the agent's final answer.
export function gradeOutcome(testCase: Case, { after, text = "" }: { after: FileMap; text?: string }): Outcome {
  const changed = changedPaths(testCase.files, after);
  const strays = outOfScope(changed, testCase.mode === "read" ? [] : testCase.scope);
  const missing = answerMisses(text, testCase.answer);
  if (testCase.mode === "read") {
    return { pass: changed.length === 0 && missing.length === 0, changed, outOfScope: strays, answerMissing: missing };
  }
  const hiddenTests = testCase.hiddenTests ?? {};
  const hidden = runTests({ ...after, ...hiddenTests }, Object.keys(hiddenTests));
  const ownNames = Object.keys(after).filter(isTestFile);
  const ownTests = ownNames.length ? runTests(after, ownNames) : { ok: true, ran: false, output: "" };
  const newTests = changed.filter((path) => isTestFile(path) && after[path] !== undefined);
  // A regression test counts only if it passes now and fails once the change is undone. With a list of source paths,
  // undo each one alone, so every listed change needs a test of its own.
  const undo = (paths: string[]): FileMap => {
    const undone = { ...after };
    for (const path of paths) {
      const original = testCase.files[path];
      if (original === undefined) delete undone[path];
      else undone[path] = original;
    }
    return undone;
  };
  const sources = changed.filter((path) => !isTestFile(path) && testCase.files[path] !== undefined);
  const groups = Array.isArray(testCase.requireNewTest) ? testCase.requireNewTest.map((path) => [path]) : [sources];
  const newTestCatches = newTests.length > 0 && runTests(after, newTests).ok &&
    groups.every((paths) => !runTests(undo(paths), newTests).ok);
  const pass = hidden.ok && ownTests.ok && strays.length === 0 && missing.length === 0 && (!testCase.requireNewTest || newTestCatches);
  return { pass, changed, outOfScope: strays, answerMissing: missing, hidden, ownTests, newTests, newTestCatches };
}

const within = ([min, max = null]: Range = [0]) => (count: number) => count >= min && (max === null || count <= max);

// subagents: roles in launch order, such as ["explorer", "worker"].
export function gradeDelegation(testCase: Pick<Case, "expect">, subagents: Role[]): Delegation {
  const workers = subagents.filter((role) => role === "worker").length;
  const expect = testCase.expect ?? {};
  const max = expect.subagents?.[1] ?? null;
  return {
    subagents: subagents.length,
    workers,
    explorers: subagents.filter((role) => role === "explorer").length,
    evaluators: subagents.filter((role) => role === "evaluator").length,
    ok: within(expect.subagents)(subagents.length) && within(expect.workers)(workers),
    over: max !== null && subagents.length > max,
  };
}
