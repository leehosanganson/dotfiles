// Loads cases from cases/*.ts and derives what Langfuse stores for each one.
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Case } from "./types.ts";

const dir = join(import.meta.dirname, "..", "cases");

export async function loadCases(only?: string[]): Promise<Case[]> {
  const cases: Case[] = [];
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".ts")).sort()) {
    const testCase = (await import(pathToFileURL(join(dir, name)).href)).default as Case;
    if (!only || only.includes(testCase.id)) cases.push(testCase);
  }
  if (only && cases.length !== only.length) throw new Error(`unknown case id in ${only.join(",")}`);
  return cases;
}

// JSON with sorted keys, so the same case content always gives the same text.
const canonical = (value: unknown): string =>
  Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object"
    ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`
    : JSON.stringify(value) ?? "null";

// Changes whenever anything that affects grading changes, including the reference. Runs with different
// versions of a case are not comparable.
export const caseVersion = (testCase: Case) => createHash("sha256").update(canonical(testCase)).digest("hex").slice(0, 12);

// What Langfuse stores: everything but the reference solution, which stays local.
export function datasetItem(testCase: Case) {
  const { id, tier, mode, project, prompt, files, title } = testCase;
  return {
    id,
    input: { caseId: id, tier, mode, project, prompt, files },
    expectedOutput: {
      scope: testCase.scope ?? [], hiddenTests: testCase.hiddenTests ?? {}, answer: testCase.answer ?? [],
      requireNewTest: testCase.requireNewTest ?? false, expect: testCase.expect ?? {},
    },
    metadata: { tier, mode, title, version: caseVersion(testCase) },
  };
}
