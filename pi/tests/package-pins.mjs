// The npm and git packages pinned in settings.json, and whether an agent directory has each one at its pin.
// Used by bootstrap.sh and the portability smoke test. CLI: node package-pins.mjs SETTINGS_JSON AGENT_DIR
// prints one problem per line and exits 1 when any package is missing or off its pin.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function pinnedPackages(settingsPath) {
  const sources = JSON.parse(readFileSync(settingsPath, "utf8")).packages ?? [];
  return sources.flatMap((source) => {
    const spec = typeof source === "string" ? source : source.source;
    const [, kind, body] = /^(npm|git):(.+)$/.exec(spec) ?? [];
    if (!kind) return [];
    const at = body.lastIndexOf("@");
    const [name, pin] = at > 0 ? [body.slice(0, at), body.slice(at + 1)] : [body, undefined];
    return [{ kind, name, pin }];
  });
}

export function installProblem({ kind, name, pin }, { npmModules, gitDir }) {
  if (kind === "npm") {
    const manifest = join(npmModules, name, "package.json");
    if (!existsSync(manifest)) return `${name} (not installed)`;
    const version = JSON.parse(readFileSync(manifest, "utf8")).version;
    return pin && version !== pin ? `${name} (installed ${version}, pinned ${pin})` : undefined;
  }
  const dir = join(gitDir, name);
  if (!existsSync(dir)) return `${name} (not installed)`;
  const head = spawnSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  return pin && head !== pin ? `${name} (checked out ${head.slice(0, 12) || "?"}, pinned ${pin.slice(0, 12)})` : undefined;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [settingsPath, agentDir] = process.argv.slice(2);
  const pinned = pinnedPackages(settingsPath);
  const problems = pinned.map((pkg) => installProblem(pkg, { npmModules: join(agentDir, "npm/node_modules"), gitDir: join(agentDir, "git") }))
    .filter(Boolean);
  for (const problem of problems) console.log(problem);
  if (!problems.length) console.log(`${pinned.length} pinned package${pinned.length === 1 ? "" : "s"} installed`);
  process.exitCode = problems.length ? 1 : 0;
}
