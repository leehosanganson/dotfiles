import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "cases");

export async function loadCases(only) {
  const cases = [];
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".mjs")).sort()) {
    const testCase = (await import(join(dir, name))).default;
    if (!only || only.includes(testCase.id)) cases.push(testCase);
  }
  if (only && cases.length !== only.length) throw new Error(`unknown case id in ${only.join(",")}`);
  return cases;
}

// What Langfuse stores: everything but the reference solution, which stays local.
export function datasetItem(testCase) {
  const { reference, referenceAnswer, ...rest } = testCase;
  const { prompt, files, project, tier, id, mode } = rest;
  return {
    id: testCase.id,
    input: { caseId: id, tier, mode, project, prompt, files },
    expectedOutput: { scope: rest.scope ?? [], hiddenTests: rest.hiddenTests ?? {}, answer: rest.answer ?? [],
      requireNewTest: rest.requireNewTest ?? false, expect: rest.expect ?? {} },
    metadata: { tier, mode, title: rest.title },
  };
}
