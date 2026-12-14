// Finds runtime adapters. Each runtime keeps its adapter beside its own configuration, in a file named
// `<runtime>.eval-adapter.mts` that exports an Adapter as default. Git lists them, so only files in this
// repository load; DEVWORK_ADAPTERS adds more paths, separated by colons.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeFiles } from "./grade.ts";
import type { Adapter, Role } from "./types.ts";

export const ADAPTER_SUFFIX = ".eval-adapter.mts";

export function repoRoot(from = import.meta.dirname): string {
  const run = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: from, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`cannot find the repository root from ${from}: ${run.stderr.trim()}`);
  return run.stdout.trim();
}

// Tracked and untracked (but not ignored) adapter files, so a new adapter works before its first commit.
export function adapterPaths(env: NodeJS.ProcessEnv = process.env, root = repoRoot()): string[] {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", `*${ADAPTER_SUFFIX}`],
    { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr.trim()}`);
  const found = listed.stdout.split("\0").filter(Boolean).map((path) => resolve(root, path));
  const extra = (env.DEVWORK_ADAPTERS ?? "").split(":").filter(Boolean).map((path) => resolve(path));
  const missing = extra.filter((path) => !existsSync(path));
  if (missing.length) throw new Error(`DEVWORK_ADAPTERS names files that do not exist: ${missing.join(", ")}`);
  // A listed file deleted from the working tree is skipped.
  return [...new Set([...found.filter((path) => existsSync(path)), ...extra])].sort();
}

const isAdapter = (value: unknown): value is Adapter =>
  typeof value === "object" && value !== null && typeof (value as Adapter).name === "string" &&
  typeof (value as Adapter).run === "function";

export async function loadAdapters(paths = adapterPaths()): Promise<Map<string, Adapter>> {
  const adapters = new Map<string, Adapter>([[fake.name, fake]]);
  for (const path of paths) {
    const loaded: unknown = (await import(pathToFileURL(path).href)).default;
    if (!isAdapter(loaded)) throw new Error(`${path}: default export must be an adapter with a name and run()`);
    if (adapters.has(loaded.name)) throw new Error(`${path}: a runtime named "${loaded.name}" is already loaded`);
    adapters.set(loaded.name, loaded);
  }
  return adapters;
}

// Session variables of every runtime, removed before any run: a child of one runtime must not attach to
// a session of another, such as when one runtime coordinates the measurement of the other.
export const sessionVars = (adapters: Iterable<Adapter>) => new Set([...adapters].flatMap((adapter) => adapter.sessionVars ?? []));

export function stripSessionVars(env: NodeJS.ProcessEnv, vars: Set<string>): void {
  for (const key of Object.keys(env)) if (vars.has(key)) delete env[key];
}

// Plumbing check at no cost: applies the case's reference and reports the expected minimum delegation.
export const fake: Adapter = {
  name: "fake",
  version: () => "fake",
  async run({ repo, testCase }) {
    writeFiles(repo, testCase.reference ?? {});
    const workers = testCase.expect?.workers?.[0] ?? 0;
    const others = Math.max(0, (testCase.expect?.subagents?.[0] ?? 0) - workers);
    const subagents: Role[] = [...Array<Role>(workers).fill("worker"), ...Array<Role>(others).fill("explorer")];
    return {
      status: "done", sessionId: `fake-${Date.now()}`, finalText: testCase.referenceAnswer ?? "done", subagents, skills: [],
      tools: {}, usage: { "fake/model": { calls: 1, input: 1000, cacheRead: 0, output: 100 } }, costUsd: 0, durationS: 0,
    };
  },
};
