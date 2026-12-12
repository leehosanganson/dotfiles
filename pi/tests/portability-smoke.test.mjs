// Portability smoke test: copies the pi and ai trees into a scratch checkout that is not at
// $HOME/dotfiles, points HOME and the agent directory at scratch locations, and checks that
// pi starts there. It needs no network and no API key. It skips when the pi binary is missing or the
// installed npm and git packages (filled in by `pi install`) do not match every pin in settings.json.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = resolve(process.env.PI_SMOKE_SOURCE_ROOT ?? fileURLToPath(new URL("../../", import.meta.url)));
const realHome = homedir();
const realNpmModules = process.env.PI_SMOKE_NPM_MODULES ?? join(realHome, ".pi/agent/npm/node_modules");
const realGitDir = process.env.PI_SMOKE_GIT_DIR ?? join(realHome, ".pi/agent/git");

// Every package source pinned in settings.json, with the version or commit the install must match.
function pinnedPackages(settingsPath = join(repoRoot, "pi/.pi/agent/settings.json")) {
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

function installProblem({ kind, name, pin }) {
  if (kind === "npm") {
    const manifest = join(realNpmModules, name, "package.json");
    if (!existsSync(manifest)) return `${name} (not installed)`;
    const version = JSON.parse(readFileSync(manifest, "utf8")).version;
    return pin && version !== pin ? `${name} (installed ${version}, pinned ${pin})` : undefined;
  }
  const dir = join(realGitDir, name);
  if (!existsSync(dir)) return `${name} (not installed)`;
  const head = spawnSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  return pin && head !== pin ? `${name} (checked out ${head.slice(0, 12) || "?"}, pinned ${pin.slice(0, 12)})` : undefined;
}

function findPiBinary() {
  if (process.env.PI_BIN) return existsSync(process.env.PI_BIN) ? process.env.PI_BIN : undefined;
  try {
    return execFileSync("which", ["pi"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function skipReason() {
  if (!findPiBinary()) return "pi binary not found on PATH (set PI_BIN to run this check)";
  const problems = pinnedPackages().map(installProblem).filter(Boolean);
  if (problems.length) return `installed packages do not match settings.json pins (run pi install): ${problems.join(", ")}`;
  return undefined;
}

const skip = skipReason();

// A skip is not a pass; CI sets PI_REQUIRE_SMOKE=1 to turn missing prerequisites into a failure.
test("smoke prerequisites are present when required", { skip: process.env.PI_REQUIRE_SMOKE !== "1" }, () => {
  assert.equal(skip, undefined, skip);
});

test("the prerequisite check covers every npm and git package pinned in settings.json", () => {
  const settings = JSON.parse(readFileSync(join(repoRoot, "pi/.pi/agent/settings.json"), "utf8"));
  const remote = settings.packages.filter((source) => /^(npm|git):/.test(typeof source === "string" ? source : source.source));
  const pinned = pinnedPackages();
  assert.equal(pinned.length, remote.length);
  assert.ok(pinned.every(({ pin }) => pin), "every remote package needs a pinned version or commit");
  assert.ok(pinned.some(({ name }) => name === "@juicesharp/rpiv-ask-user-question"), "scoped npm names keep their scope");
});

// Mirror the working tree without dependency or VCS state; symlinks are copied as links.
function copyCheckout(sourceRoot, destination) {
  // In a Git checkout copy tracked files only: the live agent directory also holds
  // sessions, credentials, and caches that must not be copied to a scratch directory.
  const tracked = spawnSync("git", ["-C", sourceRoot, "ls-files", "-z", "--", "pi", "ai"], { encoding: "utf8" });
  if (tracked.status === 0 && tracked.stdout) {
    for (const file of tracked.stdout.split("\0").filter(Boolean)) {
      let stat;
      try {
        stat = lstatSync(join(sourceRoot, file));
      } catch {
        continue;
      }
      mkdirSync(dirname(join(destination, file)), { recursive: true });
      if (stat.isSymbolicLink()) symlinkSync(readlinkSync(join(sourceRoot, file)), join(destination, file));
      else copyFileSync(join(sourceRoot, file), join(destination, file));
    }
    return;
  }
  // Without Git there is no safe way to tell tracked files from private agent state.
  throw new Error(`${sourceRoot} is not a Git checkout; refusing to copy it because the agent directory may hold credentials and sessions`);
}

// Walk the copied agent directory: every symlink must be relative and resolve inside the copied checkout.
function escapingLinks(checkout) {
  const escapes = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) {
        const target = readlinkSync(path);
        if (isAbsolute(target)) {
          escapes.push(`${relative(checkout, path)} -> ${target} (absolute)`);
          continue;
        }
        let resolved;
        try {
          resolved = realpathSync(path);
        } catch {
          escapes.push(`${relative(checkout, path)} -> ${target} (dangling)`);
          continue;
        }
        if (relative(checkout, resolved).startsWith("..")) escapes.push(`${relative(checkout, path)} -> ${target} (outside checkout)`);
      } else if (stat.isDirectory()) {
        walk(path);
      }
    }
  };
  walk(join(checkout, "pi/.pi/agent"));
  return escapes;
}

function piEnvironment(home) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(PI_|LITELLM_|SYSTEM_ONE_|LANGFUSE_)/.test(key)) continue;
    env[key] = value;
  }
  return {
    ...env,
    HOME: home,
    PI_OFFLINE: "1",
    PI_SKIP_VERSION_CHECK: "1",
    LANGFUSE_TRACING_ENABLED: "false",
  };
}

function runPi(args, options) {
  return new Promise((resolvePromise) => {
    const child = spawn(findPiBinary(), args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

// One RPC session: send get_commands and return the response, then stop the process.
function rpcCommands(options) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(findPiBinary(), ["--mode", "rpc", "--no-session"], { ...options, stdio: ["pipe", "pipe", "pipe"] });
    let buffer = "";
    let stderr = "";
    const finish = (fn) => {
      clearTimeout(timer);
      child.kill("SIGKILL");
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error(`no get_commands response within 90s; stderr: ${stderr.slice(-2000)}`))), 90_000);
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("{")) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.type === "response" && message.id === "commands") {
          finish(() => resolvePromise({ response: message, stderr }));
        }
      }
    });
    child.on("error", (error) => finish(() => reject(error)));
    child.stdin.write(`${JSON.stringify({ id: "commands", type: "get_commands" })}\n`);
  });
}

// Builds a scratch checkout and a fresh HOME, then runs the bootstrap script with that HOME.
function setUp(sourceRoot = repoRoot) {
  const scratch = mkdtempSync(join(tmpdir(), "pi-portability-"));
  const checkout = join(scratch, "checkout-not-at-home-dotfiles");
  const home = join(scratch, "fresh-home");
  const project = join(scratch, "project");
  mkdirSync(checkout, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
  copyCheckout(sourceRoot, checkout);
  // Checked before the per-machine npm and git links below, which are runtime state and not tracked.
  const escapes = escapingLinks(checkout);
  const agentDir = join(checkout, "pi/.pi/agent");
  // Per-machine npm and git installs are not tracked; reuse this machine's installed copies.
  mkdirSync(join(agentDir, "npm"), { recursive: true });
  symlinkSync(realNpmModules, join(agentDir, "npm/node_modules"));
  if (existsSync(realGitDir)) symlinkSync(realGitDir, join(agentDir, "git"));
  const bootstrap = runBootstrap(checkout, home);
  return { scratch, checkout, home, project, escapes, bootstrap };
}

function runBootstrap(checkout, home) {
  return spawnSync("bash", [join(checkout, "pi/bootstrap.sh")], {
    env: { ...piEnvironment(home), PI_BIN: findPiBinary() },
    encoding: "utf8",
  });
}

test("portability smoke: pi starts from a relocated checkout with a fresh HOME", { skip, timeout: 240_000 }, async (t) => {
  const fixture = setUp();
  t.after(() => rmSync(fixture.scratch, { recursive: true, force: true }));
  const options = { cwd: fixture.project, env: piEnvironment(fixture.home) };

  assert.ok(!fixture.checkout.startsWith(join(fixture.home, "dotfiles")), "checkout must not sit at $HOME/dotfiles");

  await t.test("bootstrap links ~/.pi to the checkout", () => {
    assert.equal(fixture.bootstrap.status, 0, `${fixture.bootstrap.stdout}\n${fixture.bootstrap.stderr}`);
    assert.equal(realpathSync(join(fixture.home, ".pi")), realpathSync(join(fixture.checkout, "pi/.pi")));
  });

  await t.test("guard extensions addressed through ~/.pi exist", () => {
    const settings = JSON.parse(readFileSync(join(fixture.checkout, "pi/.pi/agent/settings.json"), "utf8"));
    const guards = Object.values(settings.subagents.agentOverrides).flatMap((override) => override.subagentOnlyExtensions ?? []);
    assert.ok(guards.length > 0);
    for (const guard of guards) {
      assert.ok(guard.startsWith("~/.pi/agent/system-one/"), guard);
      assert.ok(existsSync(join(fixture.home, guard.slice(2))), `missing ${guard}`);
    }
  });

  await t.test("untracked agent state such as sessions and credentials is not copied", () => {
    for (const name of ["sessions", "auth.json"]) assert.ok(!existsSync(join(fixture.checkout, "pi/.pi/agent", name)), name);
  });

  await t.test("every tracked agent-directory link is relative and stays inside the checkout", () => {
    assert.deepEqual(fixture.escapes, []);
  });

  await t.test("--version runs", async () => {
    const result = await runPi(["--version"], options);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+/);
  });

  await t.test("--list-models lists every configured model without a key", async () => {
    const models = JSON.parse(readFileSync(join(fixture.checkout, "pi/.pi/agent/models.json"), "utf8"));
    const result = await runPi(["--list-models"], options);
    assert.equal(result.code, 0, result.stderr);
    for (const provider of Object.values(models.providers)) {
      for (const model of provider.models) {
        assert.match(result.stdout, new RegExp(`\\b${model.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`), `missing ${model.id}`);
      }
    }
  });

  await t.test("RPC get_commands shows System One and pi-subagents loaded", async () => {
    const { response, stderr } = await rpcCommands(options);
    assert.equal(response.success, true, JSON.stringify(response).slice(0, 500));
    const names = response.data.commands.map((command) => command.name);
    assert.ok(names.includes("so"), `System One command missing; commands: ${names.slice(0, 40).join(", ")}; stderr: ${stderr.slice(-800)}`);
    assert.ok(names.some((name) => /subagent/.test(name)), `pi-subagents command missing; commands: ${names.join(", ")}`);
    assert.doesNotMatch(stderr, /does not exist|Failed to load extension/);
  });
});
