import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const script = join(dirname(fileURLToPath(import.meta.url)), "../skills/delegate-to-pi/scripts/run-pi.mjs");

// A fake pi that records its arguments, edits and commits one file, and prints pi-style JSON events.
function fakePi(root, { exit = 0, stopReason = "stop", sleep = 0, errorMessage = "gateway said no", leftover = "", blocks = 0 } = {}) {
  const bin = join(root, "fake-pi");
  const events = [
    { type: "tool_execution_start", toolName: "edit" },
    { type: "message_end", message: { role: "assistant", provider: "litellm", model: "small", stopReason,
      usage: { input: 100, cacheWrite: 20, cacheRead: 300, output: 7 }, content: [{ type: "text", text: "Fixed it; tests pass." }],
      ...(stopReason === "error" && { errorMessage, responseId: "resp_1" }) } },
  ];
  const blocked = JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "error", content: [],
    errorMessage: "invalid_request_error: Request blocked.", responseId: "resp_1" } });
  writeFileSync(bin, `#!/bin/sh
echo call >> "${root}/calls.txt"
calls=$(wc -l < "${root}/calls.txt")
printf '%s\\n' "$@" > "${root}/args.txt"
echo "$PI_DELEGATE_DEPTH" > "${root}/depth.txt"
${leftover}
sleep ${sleep}
if [ "$calls" -le ${blocks} ]; then
  mkdir -p "${root}/logs/sessions" && touch "${root}/logs/sessions/s1.jsonl"
  echo half > half.txt
  echo '${blocked}'
  exit 1
fi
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
  assert.match(result.stdout, /Fixed it; tests pass\.\noutcome: completed \(exit 0\)/);
  const saved = JSON.parse(readFileSync(join(fixture.root, "logs/result.json"), "utf8"));
  assert.deepEqual([saved.status, saved.exitCode, saved.changed, saved.finalText], ["completed", 0, true, "Fixed it; tests pass."]);
  const args = readFileSync(join(fixture.root, "args.txt"), "utf8").split("\n");
  for (const expected of ["-p", "json", "--model", "litellm/small", `@${fixture.brief}`]) {
    assert.ok(args.includes(expected), `missing pi argument ${expected}`);
  }
  assert.ok(!args.includes("--exclude-tools"), "pi keeps its normal tools, subagents included");
  assert.equal(readFileSync(join(fixture.root, "depth.txt"), "utf8").trim(), "1");
  assert.ok(readFileSync(join(fixture.root, "logs/events.jsonl"), "utf8").includes("message_end"));
});

test("tokens used by pi's subagents are in the report", () => {
  const meta = JSON.stringify({ agent: "explorer", model: "litellm/cheap", usage: { input: 10, cacheWrite: 1, cacheRead: 20, output: 3, turns: 2 } });
  const fixture = setup({ leftover: `d="$(dirname "$0")/logs/sessions/subagent-artifacts"; mkdir -p "$d"; echo '${meta}' > "$d/a_meta.json"; echo '${meta}' > "$d/b_meta.json"; echo broken > "$d/c_meta.json"` });
  const result = run(fixture, ["--log-dir", join(fixture.root, "logs")]);
  assert.match(result.stdout, /subagents: explorer on litellm\/cheap 4 calls, 22 new input, 40 cached input, 6 output/);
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
  const crashed = run(setup({ exit: 3 }));
  assert.equal(crashed.status, 1);
  assert.match(crashed.stdout, /outcome: failed \(exit 1\), reason: pi-exit/);
});

test("a refusal by the model service gets its own status, exit code, and next step", () => {
  const refused = run(setup({ stopReason: "error", errorMessage: "invalid_request_error: Request blocked." }));
  assert.equal(refused.status, 3);
  assert.match(refused.stdout, /^pi-delegate: refused/);
  assert.match(refused.stdout, /error: invalid_request_error: Request blocked\./);
  assert.match(refused.stdout, /response id: resp_1/);
  assert.match(refused.stdout, /do not resend or reword it for pi/);
  assert.match(refused.stdout, /new commits:\n {2}[0-9a-f]+ pi fix/, "partial work is still listed");
});

const blockedRun = (options, args = [], wait = "0") => {
  const fixture = setup(options);
  const logs = join(fixture.root, "logs");
  const started = Date.now();
  const result = run(fixture, ["--log-dir", logs, ...args], { PI_DELEGATE_CONTINUE_WAIT_MS: wait });
  const read = (name) => readFileSync(join(fixture.root, name), "utf8").trim().split("\n");
  return { result, logs, calls: read("calls.txt").length, args: read("args.txt"), ms: Date.now() - started,
    saved: JSON.parse(readFileSync(join(logs, "result.json"), "utf8")) };
};

test("a blocked run continues the same session and can still complete", () => {
  const { result, logs, calls, args, saved } = blockedRun({ blocks: 1 }, ["--model", "litellm/small"]);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(calls, 2);
  assert.equal(args[args.indexOf("--session") + 1], join(logs, "sessions/s1.jsonl"));
  assert.ok(args.includes("litellm/small") && args.includes("--append-system-prompt"), "the continue keeps the first run's settings");
  assert.ok(!args.some((arg) => arg.startsWith("@")), "the brief is not sent again");
  assert.match(result.stdout, /blocks: the model service stopped 1 request\(s\); pi continued the session 1 time/);
  assert.doesNotMatch(result.stdout, /^error:/m);
  assert.deepEqual([saved.status, saved.blocks, saved.continues], ["completed", ["resp_1"], 1]);
});

test("a run that stays blocked ends as refused after two continues", () => {
  const { result, calls, saved } = blockedRun({ blocks: 9 });
  assert.equal(result.status, 3);
  assert.equal(calls, 3);
  assert.match(result.stdout, /outcome: refused \(exit 3\)/);
  assert.deepEqual([saved.blocks.length, saved.continues], [3, 2]);
});

test("the time limit also covers the wait before a continue", () => {
  const { result, calls, ms } = blockedRun({ blocks: 9 }, ["--timeout-min", "0.02"], "60000");
  assert.equal(result.status, 124);
  assert.equal(calls, 1);
  assert.ok(ms < 20_000);
});

test("a failure names its reason so the caller can choose the next step", () => {
  for (const [errorMessage, reason] of [["server_is_overloaded: try again later", "temporary"], ["litellm API error (502): 502 Bad Gateway", "temporary"],
    ["usage_limit_reached", "quota"], ["401 Unauthorized", "access"], ["gateway said no", "model-error"]]) {
    const result = run(setup({ stopReason: "error", errorMessage }));
    assert.equal(result.status, 1);
    assert.match(result.stdout, new RegExp(`reason: ${reason}\n`), errorMessage);
  }
});

test("an answer that was cut off is not reported as completed", () => {
  for (const stopReason of ["length", "toolUse"]) {
    const result = run(setup({ stopReason }));
    assert.equal(result.status, 1);
    assert.match(result.stdout, /outcome: failed \(exit 1\), reason: cut-off/);
  }
});

test("a pi that cannot start still ends with a report", () => {
  const result = run({ ...setup(), bin: "/no/such/pi" });
  assert.equal(result.status, 2);
  assert.match(result.stdout, /outcome: not-started \(exit 2\)/);
  assert.match(result.stderr, /could not start/);
});

test("a command pi leaves behind does not keep the caller waiting", () => {
  const fixture = setup({ leftover: "sleep 60 &" });
  const started = Date.now();
  const result = run(fixture);
  assert.equal(result.status, 0, result.stdout);
  assert.ok(Date.now() - started < 20_000);

  const quiet = setup({ leftover: `sleep 60 >/dev/null 2>&1 & echo $! > "$(dirname "$0")/left.pid"` });
  assert.equal(run(quiet).status, 0);
  const left = readFileSync(join(quiet.root, "left.pid"), "utf8").trim();
  const state = spawnSync("ps", ["-o", "stat=", "-p", left], { encoding: "utf8" }).stdout.trim();
  assert.ok(state === "" || state.startsWith("Z"), `left-behind command still runs: ${state}`);
});

test("a caller that stops the run still gets a report", async () => {
  const fixture = setup({ sleep: 30 });
  const child = spawn(process.execPath, [script, "--cwd", fixture.repo, "--brief", fixture.brief],
    { env: { ...process.env, TMPDIR: fixture.root, PI_BIN: fixture.bin, PI_DELEGATE_DEPTH: "" } });
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  while (!existsSync(join(fixture.root, "depth.txt"))) await new Promise((r) => setTimeout(r, 20));
  child.kill("SIGTERM");
  assert.equal(await new Promise((r) => child.on("close", r)), 130);
  assert.match(out, /outcome: stopped \(exit 130\)/);
});

const resume = ({ bin, root }, from, args = []) => spawnSync(process.execPath, [script, "--resume-from", from, ...args],
  { encoding: "utf8", env: { ...process.env, TMPDIR: root, PI_BIN: bin, PI_DELEGATE_DEPTH: "" } });

test("pi can pick up a run that stopped partway", () => {
  const fixture = setup({ stopReason: "error", errorMessage: "server_is_overloaded" });
  const logs = (n) => join(fixture.root, `logs${n}`);
  const first = run(fixture, ["--log-dir", logs(1)]);
  assert.match(first.stdout, new RegExp(`--resume-from ${logs(1)}`));
  writeFileSync(join(fixture.repo, "half.txt"), "half done\n");
  const second = resume(fixture, logs(1), ["--log-dir", logs(2)]);
  assert.match(second.stdout, /reason: temporary/, "partial work does not stop a resume");
  const args = readFileSync(join(fixture.root, "args.txt"), "utf8").split("\n");
  assert.ok(args.includes(`@${fixture.brief}`) && args.includes(`@${join(logs(2), "resume.md")}`));
  const note = readFileSync(join(logs(2), "resume.md"), "utf8");
  for (const expected of [/pi fix/, /half\.txt/, /temporary/, /do not redo/i]) assert.match(note, expected);
  assert.match(resume(fixture, logs(2), ["--log-dir", logs(2)]).stderr, /different --log-dir/);
  resume(fixture, logs(2), ["--log-dir", logs(3)]);
  const fourth = resume(fixture, logs(3));
  assert.equal(fourth.status, 2);
  assert.match(fourth.stderr, /3 attempts/);
});

test("refused, finished, and unknown runs are not resumed", () => {
  const refused = setup({ stopReason: "error", errorMessage: "invalid_request_error: Request blocked." });
  assert.doesNotMatch(run(refused, ["--log-dir", join(refused.root, "logs")]).stdout, /--resume-from/);
  const again = resume(refused, join(refused.root, "logs"));
  assert.equal(again.status, 2);
  assert.match(again.stderr, /refused/);
  const done = setup();
  run(done, ["--log-dir", join(done.root, "logs")]);
  assert.match(resume(done, join(done.root, "logs")).stderr, /completed/);
  assert.match(resume(done, join(done.root, "nowhere")).stderr, /no readable result\.json/);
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
  assert.match(nested.stdout, /outcome: not-started \(exit 2\)/);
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
