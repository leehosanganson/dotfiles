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
test('brief-only reviews supply the entire prompt in plan mode without widening access', t => {
  const r = run(t, success, '--read-only', '--brief-only');
  assert.equal(r.status, 0, r.stderr);
  const {args} = r.read('stdout.json');
  assert.equal(args[args.indexOf('--mode')+1], 'plan');
  assert.ok(!args.includes('--settings'));
  assert.match(args.at(-1), /Do not use tools/);
  assert.ok(args.at(-1).endsWith('Inspect $(false)'));
  assert.equal(run(t, success, '--brief-only', '--allow-dirty').status, 2);
});
test('reports denied actions even on nominal success', t => {
  const r = run(t, 'reply.denied_actions=[{action:"read_file"}];'+success, '--read-only');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /denied.*read_file/);
});
test('reports a quota reset in UTC even when the CLI exits zero', t => {
  const r = run(t, `console.log(JSON.stringify({status:'ERROR', error:{code:429, resetTime:'2030-01-01T12:00:00+08:00'}}))`, '--read-only');
  assert.equal(r.status, 75);
  const result = r.read('result.json');
  assert.equal(result.status, 'quota-exhausted');
  assert.equal(result.retryAt, '2030-01-01T04:00:00.000Z');
  assert.ok(r.stderr.includes(result.retryAt));
});
test('converts provider retry delays to a timestamp', t => {
  for (const [message, seconds] of [
    ['Quota exhausted. Try again in 1h 20m', 4800],
    ['Quota exhausted. Try again in 1 hour and 20 minutes', 4800],
    ['HTTP 429 Retry-After: 60', 60],
    ['RESOURCE_EXHAUSTED retryDelay: 3.5s', 3.5],
    ['HTTP 429 Retry-After: 500 milliseconds', 0.5],
    ['HTTP 429 Retry-After: 5 min 30 sec', 330],
  ]) {
    const start = Date.now();
    const r = run(t, `console.error('${message}'); process.exitCode=1`, '--read-only');
    assert.equal(r.status, 75, r.stderr);
    const base = Date.parse(r.read('result.json').retryAt) - seconds * 1000;
    assert.ok(base >= start && base <= Date.now());
  }
});
test('reports missing reset information without guessing or treating answers as errors', t => {
  const r = run(t, 'console.error("You have exhausted your quota")', '--read-only');
  assert.equal(r.status, 75);
  assert.equal(r.read('result.json').retryAt, null);
  assert.match(r.stderr, /reset time unknown/i);
  assert.equal(run(t, 'reply.response="Quota exceeded";'+success, '--read-only').status, 0);
  assert.equal(run(t, 'console.error("disk quota exceeded")', '--read-only').status, 1);
});
test('a quota error cannot mask a read-only violation', t => {
  const r = run(t, 'require("fs").writeFileSync("new-file", "oops"); console.error("HTTP 429")', '--read-only');
  assert.equal(r.status, 1);
  assert.match(r.read('result.json').error, /Git state changed/);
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
test('full rights are for edits only and must be asked for', t => {
  const flag = '--dangerously-skip-permissions';
  assert.ok(!run(t, success, '--allow-dirty').read('stdout.json').args.includes(flag));
  assert.ok(run(t, success, '--allow-dirty', '--full-rights').read('stdout.json').args.includes(flag));
  assert.equal(run(t, success, '--read-only', '--full-rights').status, 2);
});
