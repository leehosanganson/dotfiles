import assert from 'node:assert/strict';
import { test } from 'node:test';
import install from '../.pi/agent/extensions/quota-fallback.ts';

const sol = 'chatgpt/gpt-6-luna';
const luna = 'openrouter/gpt-6-luna';
function harness({ hasUI = true } = {}) {
  const handlers = new Map();
  const models = new Map();
  const entries = [];
  install({ on: (name, fn) => handlers.set(name, fn), registerVirtualModel: (m) => models.set(m.id, m),
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) });
  const physical = (provider, id) => ({ provider, id });
  const notices = [];
  const ctx = { model: models.get(`quota/${sol}`), modelRegistry: { find: physical }, hasUI, ui: { notify: (text, level) => notices.push({ text, level }) },
    sessionManager: { getEntries: () => entries, getSessionId: () => 'test' } };
  const error = (errorMessage) => ({ provider: 'litellm', id: sol, model: sol, role: 'assistant', stopReason: 'error', errorMessage });
  return { ctx, error, handlers, models, notices, route: (request = {}) => ctx.model.route({ reason: 'user', thinkingLevel: 'low', ...request }, ctx),
    settle: (message) => { const result = handlers.get('agent_before_settle')({ outcome: 'error', context: { pendingMessages: [], contextEntries: [
      { sourceEntry: { id: 'failed', type: 'message', message }, messages: [message] },
    ] } }, ctx); entries.push(...(result?.entries ?? [])); return result; } };
}

test('account quota exhaustion retries in place and sticks to OpenRouter at medium', () => {
  const h = harness();
  assert.equal(h.route().model.id, sol);
  const result = h.settle(h.error('429 insufficient_quota'));
  assert.equal(result.continue, true);
  assert.deepEqual(result.entries[0], { type: 'context_edit', targetId: 'failed', replacement: null });
  assert.equal(h.route().model.id, luna);
  assert.equal(h.route().thinkingLevel, 'medium');
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0].text, /paid litellm\/openrouter\/gpt-6-luna/);
});

test('only registered ChatGPT models get a quota alias', () => {
  assert.deepEqual([...harness().models.keys()], ['quota/chatgpt/gpt-6-luna']);
});

test('a plain rate limit retries on ChatGPT and never starts paid spend', () => {
  const h = harness();
  for (const text of ['429 Too Many Requests', 'rate_limit_exceeded: slow down', 'Rate limit reached for requests']) {
    const message = h.error(text);
    assert.equal(h.route({ reason: 'retry', failed: { model: message, message } }).model.id, sol, text);
    assert.equal(h.settle(message), undefined, text);
  }
  assert.equal(h.route().model.id, sol);
  assert.equal(h.notices.length, 0);
});

test('ChatGPT usage-limit exhaustion on a native retry switches to OpenRouter', () => {
  const h = harness();
  const message = h.error('429 usage_limit_reached: The usage limit has been reached');
  assert.equal(h.route({ reason: 'retry', failed: { model: message, message } }).model.id, luna);
  assert.equal(h.route().model.id, luna);
  assert.equal(h.notices.length, 1);
});

test('does not switch after tool use or for unrelated errors', () => {
  const h = harness();
  assert.equal(h.settle(h.error('503 unavailable')), undefined);
  h.handlers.get('tool_execution_start')({}, h.ctx);
  const message = h.error('quota exceeded');
  assert.equal(h.settle(message), undefined);
  assert.equal(h.route({ reason: 'retry', failed: { model: message, message } }).model.id, sol);
  assert.equal(h.notices.length, 0);
});

test('a headless session warns on stderr, once, and again after a resume', (t) => {
  const written = [];
  t.mock.method(process.stderr, 'write', (text) => { written.push(text); return true; });
  const h = harness({ hasUI: false });
  h.settle(h.error('429 insufficient_quota'));
  h.route();
  h.route();
  assert.equal(h.notices.length, 0);
  assert.equal(written.length, 1);
  assert.match(written[0], /paid litellm\/openrouter\/gpt-6-luna/);
  assert.match(written[0], /rest of this session; start a new session to return to ChatGPT/);
  h.handlers.get('session_start')({}, h.ctx);
  assert.equal(h.route().model.id, luna);
  assert.equal(written.length, 2);
});

function withCap(t, value) {
  const before = process.env.PI_QUOTA_FALLBACK_MAX_REQUESTS;
  process.env.PI_QUOTA_FALLBACK_MAX_REQUESTS = value;
  t.after(() => { if (before === undefined) delete process.env.PI_QUOTA_FALLBACK_MAX_REQUESTS; else process.env.PI_QUOTA_FALLBACK_MAX_REQUESTS = before; });
}
const answer = (model, usage = { input: 10, output: 2 }) => ({ role: 'assistant', provider: 'litellm', model, usage, stopReason: 'stop' });

test('each paid response is recorded with its usage; ChatGPT responses are not', () => {
  const h = harness();
  h.handlers.get('message_end')({ message: answer(sol) }, h.ctx);
  h.settle(h.error('429 insufficient_quota'));
  h.route();
  h.handlers.get('message_end')({ message: answer(luna, { input: 7, output: 3 }) }, h.ctx);
  const usage = h.ctx.sessionManager.getEntries().filter((entry) => entry.customType === 'quota-fallback-usage');
  assert.deepEqual(usage.map((entry) => entry.data), [{ sessionId: 'test', model: `litellm/${luna}`, usage: { input: 7, output: 3 } }]);
});

test('the paid fallback stops at its per-session request cap with a notice', (t) => {
  withCap(t, '2');
  const h = harness();
  h.settle(h.error('429 insufficient_quota'));
  for (let i = 0; i < 2; i++) {
    assert.equal(h.route().model.id, luna);
    h.handlers.get('message_end')({ message: answer(luna) }, h.ctx);
  }
  assert.throws(() => h.route(), /used 2 of its 2 paid requests/);
  assert.equal(h.notices.at(-1).level, 'error');
  assert.match(h.notices.at(-1).text, /PI_QUOTA_FALLBACK_MAX_REQUESTS/);
});

test('a cap of 0 never starts paid spend', (t) => {
  withCap(t, '0');
  const h = harness();
  assert.equal(h.settle(h.error('429 insufficient_quota')), undefined);
  const message = h.error('429 usage_limit_reached: The usage limit has been reached');
  assert.equal(h.route({ reason: 'retry', failed: { model: message, message } }).model.id, sol);
  assert.equal(h.notices.length, 0);
});
