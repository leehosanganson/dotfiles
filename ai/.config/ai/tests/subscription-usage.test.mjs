import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../skills/subscription-usage/usage.mjs", import.meta.url));

function run(t, state) {
  const root = mkdtempSync(join(tmpdir(), "subscription-usage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "usage-tv", "state.json");
  mkdirSync(join(root, "usage-tv"));
  if (state) writeFileSync(path, state);
  const result = spawnSync(process.execPath, [script], {
    env: { XDG_STATE_HOME: root }, encoding: "utf8",
  });
  if (state) assert.equal(readFileSync(path, "utf8"), state);
  return result;
}

test("reports every window and distinguishes failures from zero usage", (t) => {
  const fetched_at = Date.now() / 1000;
  const usage = { windows: [
    { label: "Week", group: "Gemini", used: 20, resets_at: fetched_at + 3600 },
    { label: "Week", group: "Claude/GPT", used: 0, resets_at: null },
  ], resets: null };
  const result = run(t, JSON.stringify({ shown: "private", entries: {
    agy: { fetched_at, usage },
    claude: { fetched_at, usage, error: "private" },
    codex: { error: "private" },
    extra: { fetched_at: fetched_at - 700, usage },
  } }));
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /private/);
  const entries = JSON.parse(result.stdout).entries;
  assert.deepEqual(entries.agy, { status: "current", fetched_at, usage });
  assert.equal(entries.claude.status, "stale");
  assert.equal(entries.codex.status, "unavailable");
  assert.equal(entries.extra.status, "stale");
});

test("missing, malformed or empty snapshots fail without leaking content", (t) => {
  for (const state of [undefined, "private", '{"entries":{}}']) {
    const result = run(t, state);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /usage-tv/);
    assert.doesNotMatch(result.stderr, /private/);
  }
});
