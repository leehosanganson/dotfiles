import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('../skills/delegate-to-antigravity/scripts/run-agy.mjs', import.meta.url));
function run(t, behavior, ...args) {
  const cwd = mkdtempSync(join(tmpdir(), 'test-agy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q', 'work'], { cwd });
  writeFileSync(join(cwd, 'work', 'existing'), 'dirty');
  writeFileSync(join(cwd, 'brief'), 'Inspect $(false)');
  const bin = join(cwd, 'agy');
  writeFileSync(bin, `#!/usr/bin/env node
const args = process.argv.slice(2);
require('fs').writeFileSync(args[args.indexOf('--log-file')+1], 'selected model override to backend: label="Gemini Neon (High)"');
const reply = {status:'SUCCESS', response:'OK', conversation_id:'abc', usage:{total_tokens:12}, args, compact:process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE};

${behavior}`, { mode: 0o700 });
  const result = spawnSync(process.execPath, [runner, '--cwd', 'work', '--brief', 'brief', '--log-dir', 'logs', ...args], {
    cwd, encoding: 'utf8', timeout: 5000, env: { ...process.env, AGY_BIN: bin, AGY_CLI_AUTO_COMPACT_OVERRIDE: '250K' },
  });
  return { ...result, read: name => JSON.parse(readFileSync(join(cwd, 'logs', name), 'utf8')) };
}

const success = 'console.log(JSON.stringify(reply))';
test('reports the selected model, answer and usage; preserves the brief and plan mode', t => {
  const r = run(t, success, '--read-only', '--model', 'neon', '--thinking', 'high');
  assert.equal(r.status, 0, r.stderr);
  const {args, compact} = r.read('stdout.json');
  assert.equal(compact, '250K');
  assert.equal(args[args.indexOf('--mode')+1], 'plan');
  assert.equal(args[args.indexOf('--effort')+1], 'high');
  assert.equal(args[args.indexOf('--model')+1], 'neon');
  assert.ok(!args.includes('--disable-slash-commands'));
  assert.ok(args.at(-1).endsWith('Inspect $(false)'));
  assert.match(r.stdout, /Gemini Neon/);
  const result = r.read('result.json');
  assert.equal(result.finalText, 'OK');
  assert.equal(result.usage.total_tokens, 12);
  assert.equal(result.conversationId, 'abc');
});
test('dirty checkout blocks edits unless explicitly allowed', t => {
  assert.equal(run(t, success).status, 2);
  const r = run(t, success, '--allow-dirty');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.read('stdout.json').args.includes('accept-edits'));
});
test('does not accept malformed, empty, failed or nonzero responses', t => {
  for (const action of ['console.log("bad")', 'reply.response="";'+success, 'reply.status="ERROR";'+success, success+';process.exitCode=1']) {
    const r = run(t, action, '--read-only');
    assert.equal(r.status, 1);
    assert.equal(r.read('result.json').status, 'failed');
  }
});
test('detects unexpected files in plan mode', t => {
  const r = run(t, 'require("fs").writeFileSync("new-file", "oops");'+success, '--read-only');
  assert.equal(r.status, 1);
  assert.equal(r.read('result.json').changed, true);
});
test('timeout stops the worker and records a distinct status', t => {
  const r = run(t, 'setInterval(()=>{}, 1000)', '--read-only', '--timeout-min', '0.005');
  assert.equal(r.status, 124);
  assert.equal(r.read('result.json').status, 'timeout');
});
