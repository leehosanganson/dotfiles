#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const usage = `run-agy.mjs --cwd DIR --brief FILE [--read-only [--brief-only] | --full-rights] [--allow-dirty]
  [--model ID] [--thinking LEVEL] [--timeout-min N] [--log-dir NEW_DIR]`;

function gitState(cwd) {
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const status = git('status', '--porcelain', '--untracked-files=all');
  if (status.status !== 0) {
    if (status.stderr?.includes('not a git repository')) return null;
    throw new Error(status.error?.message || status.stderr || 'git status failed');
  }
  const head = git('rev-parse', '--verify', 'HEAD');
  return { head: head.status === 0 ? head.stdout.trim() : null, status: status.stdout.trimEnd() };
}

function prepare() {
  const string = { type: 'string' };
  const { values: opts } = parseArgs({ options: {
    cwd: string, brief: string, model: string, thinking: string, 'log-dir': string, 'timeout-min': string,
    'brief-only': { type: 'boolean' }, 'read-only': { type: 'boolean' }, 'allow-dirty': { type: 'boolean' },
    'full-rights': { type: 'boolean' },
  } });
  if (!opts.cwd || !opts.brief) throw new Error(usage);
  if (process.env.AGY_DELEGATE_DEPTH || Number(process.env.PI_DELEGATE_DEPTH) > 0) throw new Error('refusing nested delegation');
  const cwd = resolve(opts.cwd);
  if (!statSync(cwd).isDirectory()) throw new Error('expected a working directory');
  const brief = readFileSync(opts.brief, 'utf8').trim();
  if (!brief) throw new Error('empty brief');
  const timeout = Number(opts['timeout-min'] ?? 30) * 60000;
  if (!(timeout >= 1 && timeout <= 2147483647)) throw new Error('invalid --timeout-min');
  const readOnly = Boolean(opts['read-only']);
  if (opts['brief-only'] && !readOnly) throw new Error('--brief-only requires --read-only');
  if (opts['full-rights'] && readOnly) throw new Error('--full-rights cannot be used with --read-only');
  const before = gitState(cwd);
  // Commands run without asking, so the user's own checkout is not the place for them.
  if (opts['full-rights'] && !before) throw new Error('--full-rights needs a Git worktree');
  if (!readOnly && !opts['allow-dirty'] && before?.status) throw new Error('dirty checkout; use a clean worktree or --allow-dirty');
  const logDir = opts['log-dir'] ? resolve(opts['log-dir']) : mkdtempSync(join(tmpdir(), 'agy-delegate-'));
  if (opts['log-dir']) mkdirSync(logDir, { mode: 0o700 });
  const prompt = [
    'You are a noninteractive worker. Stay within this workspace and brief. Do not delegate, commit, publish or deploy.',
    readOnly ? 'Read only. Do not change files or run mutating commands.' : 'Edit only explicitly authorized files.',
    ...(opts['brief-only'] ? ['Do not use tools or read files. Use only the material below. Report missing evidence instead of looking it up.'] : []),
    'Report findings, changes, verification and blockers. No one can answer prompts.', '', brief,
  ].join('\n');
  const args = ['--mode', readOnly ? 'plan' : 'accept-edits', '--output-format', 'json', '--log-file', join(logDir, 'agy.log')];
  if (opts['full-rights']) args.push('--dangerously-skip-permissions');
  if (opts.model) args.push('--model', opts.model);
  if (opts.thinking) args.push('--effort', opts.thinking);
  args.push('--print', prompt);
  return { cwd, logDir, before, args, timeout, readOnly, requestedModel: opts.model };
}

async function execute({ cwd, args, timeout, logDir }) {
  const out = openSync(join(logDir, 'stdout.json'), 'wx');
  const err = openSync(join(logDir, 'stderr.log'), 'wx');
  const child = spawn(process.env.AGY_BIN || 'agy', args, {
    cwd, detached: true, stdio: ['ignore', out, err],
    // Direct execution bypasses the shared shell alias.
    env: { ...process.env, AGY_DELEGATE_DEPTH: '1', PI_DELEGATE_DEPTH: '1',
      AGY_CLI_AUTO_COMPACT_OVERRIDE: process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE ?? '250K' },
  });
  closeSync(out);
  closeSync(err);
  let ended, escalation;
  const signalGroup = signal => {
    if (!child.pid) return;
    try { process.kill(-child.pid, signal); } catch (e) { if (e.code !== 'ESRCH') throw e; }
  };
  function stop(reason) {
    if (ended) return;
    ended = reason;
    signalGroup('SIGTERM');
    escalation = setTimeout(() => signalGroup('SIGKILL'), 3000);
  }
  const cancel = () => stop('stopped');
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, cancel);
  const timer = setTimeout(() => stop('timeout'), timeout);
  let spawnError;
  child.on('error', e => { spawnError = e.message; });
  const code = await new Promise(done => child.once('close', done));
  clearTimeout(timer);
  clearTimeout(escalation);
  if (ended) signalGroup('SIGKILL');
  for (const signal of signals) process.off(signal, cancel);
  return { code, ended, spawnError };
}

function quotaReset(message) {
  const text = message.replaceAll('"', '').replaceAll('\\n', '\n');
  const limit = /\b(?:resource_exhausted|quota_exhausted|too many requests|rate[ _-]limit(?:ed)?|(?:http(?:\/\d\.\d)?|code|status)[:= ]+429)\b/i;
  const exhausted = /\b(?<!disk )quota (?:limit|exceeded|exhausted|has been exhausted|will reset)|\b(?:exhausted|exceeded|reached|hit) (?:your |the )?(?:model )?quota\b/i;
  if (!limit.test(text) && !exhausted.test(text)) return;

  const absolute = text.match(/(?:reset(?:s|[_ ]?time)?|retry[_ -]?after|try again|available again|resume using this model)[ :=]*(?:(?:at|on) )?(\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d))/i);
  if (absolute && Number.isFinite(Date.parse(absolute[1]))) return new Date(absolute[1]).toISOString();
  const hint = text.split(/(?:retry[_ -]?(?:after|delay)|(?:retry|try again|resets?|available again|resume using this model) in)[:= ]+/i, 2)[1];
  if (!hint) return null;
  const units = { d: 86400, h: 3600, m: 60, s: 1, ms: 0.001 };
  const part = /(\d+(?:\.\d+)?)\s*(milliseconds?|ms|days?|hours?|min(?:ute)?s?|sec(?:ond)?s?|[dhms])(?=\b|\d)\s*,?\s*(?:and\s+)?/iy;
  let seconds;
  let match;
  while ((match = part.exec(hint))) {
    const unit = match[2].toLowerCase();
    const key = unit === 'ms' || unit.startsWith('milli') ? 'ms' : unit[0];
    seconds = (seconds ?? 0) + Number(match[1]) * units[key];
  }
  if (seconds === undefined) {
    const raw = hint.match(/^\d+(?=$|[,}\n])/);
    if (!raw) return null;
    seconds = Number(raw[0]);
  }
  const reset = new Date(Date.now() + seconds * 1000);
  return Number.isFinite(reset.getTime()) ? reset.toISOString() : null;
}

async function main() {
  const run = prepare();
  const { cwd, logDir, requestedModel, readOnly, before } = run;
  const start = Date.now();
  const { code, ended, spawnError } = await execute(run);
  const read = name => readFileSync(join(logDir, name), 'utf8');
  let reply, model, after, error = spawnError;
  const stdout = read('stdout.json');
  let log = '';
  try { reply = JSON.parse(stdout); } catch { error ??= 'Missing or invalid JSON; check stderr.log'; }
  try {
    log = read('agy.log');
    const labels = [...log.matchAll(/selected model override to backend: label="([^"]+)"/g)];
    model = labels.at(-1)?.[1];
  } catch { /* The CLI may exit before writing its log. */ }
  const finalText = typeof reply?.response === 'string' ? reply.response.trim() : '';
  if (Array.isArray(reply?.denied_actions) && reply.denied_actions.length) {
    const actions = reply.denied_actions.map(item => item?.action || 'unknown');
    error ??= 'Permission denied: ' + actions.join(', ') + '. Check stderr.log; do not bypass permissions.';
  }
  if (code !== 0 || reply?.status !== 'SUCCESS' || !finalText) error ??= reply?.error || 'Unsuccessful or empty answer; check stdout.json and stderr.log';
  try { after = gitState(cwd); } catch (e) { error ??= e.message; }
  const changed = after !== undefined && JSON.stringify(before) !== JSON.stringify(after);
  if (readOnly && changed) error = 'Git state changed during read-only run';
  let status = ended ?? (spawnError ? 'not-started' : error ? 'failed' : 'completed');
  let retryAt;
  if (status === 'failed' && !(readOnly && changed) && reply?.status !== 'SUCCESS' && !reply?.denied_actions?.length) {
    retryAt = quotaReset([stdout, read('stderr.log'), log].join('\n'));
    if (retryAt !== undefined) {
      status = 'quota-exhausted';
      error = 'Antigravity quota exhausted; ' + (retryAt ? 'retry at ' + retryAt : 'reset time unknown');
    }
  }
  const exitCode = { completed: 0, 'quota-exhausted': 75, failed: 1, 'not-started': 2, timeout: 124, stopped: 130 }[status];
  const seconds = (Date.now() - start) / 1000;
  const result = { status, retryAt, exitCode, agyExitCode: code, seconds, cwd, logDir, readOnly, requestedModel, model,
    conversationId: reply?.conversation_id, usage: reply?.usage, before, after, changed, error, finalText };
  writeFileSync(join(logDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(`agy-delegate: ${status} after ${seconds}s\nmodel: ${model ?? 'unknown'}\ntokens: ${reply?.usage?.total_tokens ?? 'unknown'}\nlogs: ${logDir}`);
  if (changed) console.log('Git state changed:', after?.status || after?.head || 'check workspace');
  if (error && !ended) console.error(error);
  if (finalText) console.log('--- answer (verify independently) ---\n' + finalText);
  return exitCode;
}

try { process.exitCode = await main(); }
catch (e) { console.error('run-agy:', e.message); process.exitCode = 2; }
