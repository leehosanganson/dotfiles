// Type-checks the harness, then each adapter folder. Every adapter folder needs a tsconfig.json that extends
// this folder's tsconfig.json, so adapters are held to the same rules as the harness.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { adapterPaths } from "../lib/adapters.ts";

const home = join(import.meta.dirname, "..");
const tsc = join(home, "node_modules", ".bin", "tsc");
if (!existsSync(tsc)) {
  console.error("typescript is not installed: run npm install in this folder");
  process.exit(2);
}

const projects = [home, ...new Set(adapterPaths().map(dirname))];
let failed = 0;
for (const project of projects) {
  if (!existsSync(join(project, "tsconfig.json"))) {
    console.error(`FAIL ${project}: no tsconfig.json extending ${join(home, "tsconfig.json")}`);
    failed++;
    continue;
  }
  const run = spawnSync(tsc, ["-p", project], { stdio: "inherit" });
  console.log(`${run.status === 0 ? "ok  " : "FAIL"} ${project}`);
  if (run.status !== 0) failed++;
}
process.exitCode = failed ? 1 : 0;
