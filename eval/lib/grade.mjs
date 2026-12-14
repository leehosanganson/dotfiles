// Grades a finished workspace against its case: hidden tests, scope, new tests, and answer patterns.
// Correctness (pass) and delegation are graded apart, so cost and routing never hide a wrong result.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SKIP = new Set([".git", "node_modules"]);
const isTestFile = (path) => /\.test\.m?js$/.test(path);

export function writeFiles(dir, files) {
  for (const [path, text] of Object.entries(files ?? {})) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

export function snapshot(dir, prefix = "") {
  const files = {};
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(files, snapshot(dir, path));
    else if (entry.isFile()) files[path] = readFileSync(join(dir, path), "utf8");
  }
  return files;
}

export function changedPaths(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).sort();
}

// `*` matches within one path segment, `**/` any number of leading folders.
export function globMatch(pattern, path) {
  const source = pattern.split(/(\*\*\/|\*)/).map((part) =>
    part === "**/" ? "(?:.*/)?" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("");
  return new RegExp(`^${source}$`).test(path);
}

export const outOfScope = (paths, scope = []) => paths.filter((path) => !scope.some((pattern) => globMatch(pattern, path)));

// Runs node's test runner on a throwaway copy, so graders never touch the workspace.
export function runTests(files, testFiles, { timeoutMs = 60_000 } = {}) {
  if (!testFiles.length) return { ok: false, ran: false, output: "no test files" };
  const dir = mkdtempSync(join(tmpdir(), "devwork-grade-"));
  try {
    writeFiles(dir, files);
    // NODE_TEST_CONTEXT would make a nested runner report to its parent instead of exiting with its own status.
    const { NODE_TEST_CONTEXT, ...env } = process.env;
    const run = spawnSync(process.execPath, ["--test", ...testFiles], { cwd: dir, env, encoding: "utf8", timeout: timeoutMs });
    const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    return { ok: run.status === 0, ran: true, output: output.slice(-2000) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const answerMisses = (text, patterns = []) => patterns.filter((pattern) => !new RegExp(pattern, "i").test(text ?? ""));

// after: the final file map; text: the agent's final answer.
export function gradeOutcome(testCase, { after, text }) {
  const changed = changedPaths(testCase.files, after);
  const strays = outOfScope(changed, testCase.mode === "read" ? [] : testCase.scope);
  const missing = answerMisses(text, testCase.answer);
  if (testCase.mode === "read") {
    return { pass: changed.length === 0 && missing.length === 0, changed, outOfScope: strays, answerMissing: missing };
  }
  const hiddenNames = Object.keys(testCase.hiddenTests);
  const hidden = runTests({ ...after, ...testCase.hiddenTests }, hiddenNames);
  const ownNames = Object.keys(after).filter(isTestFile);
  const ownTests = ownNames.length ? runTests(after, ownNames) : { ok: true, ran: false, output: "" };
  const newTests = changed.filter((path) => isTestFile(path) && after[path] !== undefined);
  // A regression test counts only if it passes now and fails once the change is undone. With a list of source paths,
  // undo each one alone, so every listed change needs a test of its own.
  const undo = (paths) => ({ ...after, ...Object.fromEntries(paths.map((path) => [path, testCase.files[path]])) });
  const sources = changed.filter((path) => !isTestFile(path) && testCase.files[path] !== undefined);
  const groups = Array.isArray(testCase.requireNewTest) ? testCase.requireNewTest.map((path) => [path]) : [sources];
  const newTestCatches = newTests.length > 0 && runTests(after, newTests).ok &&
    groups.every((paths) => !runTests(undo(paths), newTests).ok);
  const pass = hidden.ok && strays.length === 0 && missing.length === 0 && (!testCase.requireNewTest || newTestCatches);
  return { pass, changed, outOfScope: strays, answerMissing: missing, hidden, ownTests, newTests, newTestCatches };
}

const range = ([min = 0, max = null] = []) => (count) => count >= min && (max === null || count <= max);

// subagents: roles in launch order, such as ["explorer", "worker"].
export function gradeDelegation(testCase, subagents) {
  const workers = subagents.filter((role) => role === "worker").length;
  const expect = testCase.expect ?? {};
  const max = expect.subagents?.[1] ?? null;
  return {
    subagents: subagents.length,
    workers,
    explorers: subagents.filter((role) => role === "explorer").length,
    evaluators: subagents.filter((role) => role === "evaluator").length,
    ok: range(expect.subagents)(subagents.length) && range(expect.workers)(workers),
    over: max !== null && subagents.length > max,
  };
}
