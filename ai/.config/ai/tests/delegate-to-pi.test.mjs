import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const script = join(dirname(fileURLToPath(import.meta.url)), "../skills/delegate-to-pi/scripts/run-pi.mjs");

// A fake pi that records its arguments, edits and commits one file, and prints pi-style JSON events.
function fakePi(root, { exit = 0, stopReason = "stop", sleep = 0 } = {}) {
  const bin = join(root, "fake-pi");
  const events = [
    { type: "tool_execution_start", toolName: "edit" },
    { type: "message_end", message: { role: "assistant", provider: "litellm", model: "small", stopReason,
      usage: { input: 100, cacheWrite: 20, cacheRead: 300, output: 7 }, content: [{ type: "text", text: "Fixed it; tests pass." }],
      ...(stopReason === "error" && { errorMessage: "gateway said no" }) } },
  ];
  writeFileSync(bin, `#!/bin/sh
printf '%s\\n' "$@" > "${root}/args.txt"
echo "$PI_DELEGATE_DEPTH" > "${root}/depth.txt"
sleep ${sleep}
echo fixed > file.txt && git add file.txt && git -c user.name=t -c user.email=t@t commit -qm "pi fix"
${events.map((event) => `echo '${JSON.stringify(event)}'`).join("\n")}
echo 'not json'
exit ${exit}
`);
  chmodSync(bin, 0o755);
  return bin;
}

const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

function setup(options) {
  const root = mkdtempSync(join(tmpdir(), "run-pi-"));
  roots.push(root);
  const repo = join(root, "repo");
  spawnSync("git", ["init", "-q", repo]);
  writeFileSync(join(repo, "file.txt"), "broken\n");
  spawnSync("git", ["-C", repo, "add", "."]);
  spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]);
  writeFileSync(join(root, "brief.md"), "Fix file.txt.\n");
  return { root, repo, brief: join(root, "brief.md"), bin: fakePi(root, options) };
}

const run = ({ repo, brief, bin }, args = [], env = {}) => spawnSync(process.execPath, [script, "--cwd", repo, "--brief", brief, ...args],
  { encoding: "utf8", env: { ...process.env, TMPDIR: dirname(brief), PI_BIN: bin, PI_DELEGATE_DEPTH: "", ...env } });

test("a completed run reports usage, tools, the new commit, and the final answer", () => {
  const fixture = setup();
  const result = run(fixture, ["--model", "litellm/small", "--log-dir", join(fixture.root, "logs")]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^pi-delegate: completed \(pi exit 0\)/);
  assert.match(result.stdout, /litellm\/small 1 calls, 120 new input, 300 cached input, 7 output/);
  assert.match(result.stdout, /tools: edit 1/);
  assert.match(result.stdout, /new commits:\n {2}[0-9a-f]+ pi fix/);
  assert.match(result.stdout, /working tree clean/);
  assert.match(result.stdout, /warning: 1 unparsable event line/);
  assert.match(result.stdout, /Fixed it; tests pass\.\n$/);
  const args = readFileSync(join(fixture.root, "args.txt"), "utf8").split("\n");
  for (const expected of ["-p", "json", "--model", "litellm/small", "--exclude-tools", "subagent", `@${fixture.brief}`]) {
    assert.ok(args.includes(expected), `missing pi argument ${expected}`);
  }
  assert.equal(readFileSync(join(fixture.root, "depth.txt"), "utf8").trim(), "1");
  assert.ok(readFileSync(join(fixture.root, "logs/events.jsonl"), "utf8").includes("message_end"));
});

test("read-only runs limit pi to read tools", () => {
  const fixture = setup();
  assert.equal(run(fixture, ["--read-only"]).status, 0);
  assert.ok(readFileSync(join(fixture.root, "args.txt"), "utf8").split("\n").includes("read,grep,find,ls"));
});

test("a model error or nonzero exit is reported as failed", () => {
  const errored = run(setup({ stopReason: "error" }));
  assert.equal(errored.status, 1);
  assert.match(errored.stdout, /^pi-delegate: failed/);
  assert.match(errored.stdout, /error: gateway said no/);
  assert.equal(run(setup({ exit: 3 })).status, 1);
});

test("a run past its timeout is stopped and reported", () => {
  const result = run(setup({ sleep: 5 }), ["--timeout-min", "0.01"]);
  assert.equal(result.status, 124);
  assert.match(result.stdout, /^pi-delegate: timeout/);
});

test("nested delegation and dirty trees are refused before pi starts", () => {
  const fixture = setup();
  const nested = run(fixture, [], { PI_DELEGATE_DEPTH: "1" });
  assert.equal(nested.status, 2);
  assert.match(nested.stderr, /refusing nested delegation/);
  writeFileSync(join(fixture.repo, "file.txt"), "local edit\n");
  const dirty = run(fixture);
  assert.equal(dirty.status, 2);
  assert.match(dirty.stderr, /uncommitted changes/);
  assert.equal(run(fixture, ["--read-only"]).status, 0, "read-only runs may start on a dirty tree");
});

test("the first uncommitted change keeps its porcelain status column", () => {
  const fixture = setup();
  writeFileSync(join(fixture.repo, "other.txt"), "one\n");
  spawnSync("git", ["-C", fixture.repo, "add", "other.txt"]);
  spawnSync("git", ["-C", fixture.repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "other"]);
  writeFileSync(join(fixture.repo, "other.txt"), "two\n");
  const result = run(fixture, ["--read-only"]);
  assert.match(result.stdout, /uncommitted changes:\n {3}M other\.txt/);
});

test("bad usage exits 2 with the usage text", () => {
  const result = spawnSync(process.execPath, [script, "--cwd"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: run-pi\.mjs/);
});
