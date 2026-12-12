// bootstrap.sh must not report success while pinned packages are missing: it installs them, or it fails.
// The fake pi acts like pi 1.6.1: update skips pinned npm packages, and only starting pi installs them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const source = new URL("../", import.meta.url).pathname;

function fixture(t, { installed = false, startInstalls = false, extraEnv = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pi-bootstrap-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const agent = join(checkout, "pi/.pi/agent");
  mkdirSync(agent, { recursive: true });
  mkdirSync(join(checkout, "pi/tests"));
  mkdirSync(join(checkout, "ai/.config/ai"), { recursive: true });
  writeFileSync(join(checkout, "ai/.config/ai/AGENTS.md"), "");
  copyFileSync(join(source, "bootstrap.sh"), join(checkout, "pi/bootstrap.sh"));
  copyFileSync(join(source, "tests/package-pins.mjs"), join(checkout, "pi/tests/package-pins.mjs"));
  for (const file of ["models.json", "pi-system-one.json"]) copyFileSync(join(source, ".pi/agent", file), join(agent, file));
  writeFileSync(join(agent, "settings.json"), JSON.stringify({ packages: ["npm:fake-pkg@1.0.0"] }));
  const install = `mkdir -p "${agent}/npm/node_modules/fake-pkg" && echo '{"version":"1.0.0"}' > "${agent}/npm/node_modules/fake-pkg/package.json"`;
  if (installed) spawnSync("bash", ["-c", install]);
  const log = join(root, "pi.log");
  const pi = join(root, "pi");
  writeFileSync(pi, `#!/usr/bin/env bash
echo "$*" >> "${log}"
case "$1" in
  --version) echo 1.6.1 ;;
  update) echo "Packages are already up to date" ;;
  --list-models) ${startInstalls ? install : "true"} ;;
esac
`);
  chmodSync(pi, 0o755);
  const home = join(root, "home");
  mkdirSync(home);
  const env = { PATH: process.env.PATH, HOME: home, PI_BIN: pi, LITELLM_API_KEY: "unused", ...extraEnv };
  const result = spawnSync("bash", [join(checkout, "pi/bootstrap.sh")], { encoding: "utf8", env });
  return { result, calls: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

test("bootstrap leaves installed pinned packages alone", (t) => {
  const { result, calls } = fixture(t, { installed: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^packages: 1 pinned package installed$/m);
  assert.doesNotMatch(calls, /update/);
});

test("bootstrap installs missing pinned packages", (t) => {
  const { result, calls } = fixture(t, { startInstalls: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(calls, /^update --extensions\n--list-models$/m);
  assert.match(result.stdout, /^packages: 1 pinned package installed$/m);
});

test("bootstrap refuses a different PI_CODING_AGENT_DIR with a clear message", (t) => {
  const { result } = fixture(t, { installed: true, extraEnv: { PI_CODING_AGENT_DIR: "/elsewhere/agent" } });
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, /PI_CODING_AGENT_DIR=\/elsewhere\/agent is not supported; unset it/);
});

test("bootstrap fails when pinned packages are still missing", (t) => {
  const { result } = fixture(t);
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, /packages still not at their pins after install: fake-pkg \(not installed\)/);
});
