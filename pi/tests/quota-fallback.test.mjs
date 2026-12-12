import assert from 'node:assert/strict';
import { test } from 'node:test';
import install from '../.pi/agent/extensions/quota-fallback.ts';

const sol = 'chatgpt/gpt-6-luna';
const luna = 'openrouter/gpt-6-luna';
function harness() {
  const handlers = new Map();
  const models = new Map();
  const entries = [];
  install({ on: (name, fn) => handlers.set(name, fn), registerVirtualModel: (m) => models.set(m.id, m),
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }) });
  const physical = (provider, id) => ({ provider, id });
  const notices = [];
  const ctx = { model: models.get(`quota/${sol}`), modelRegistry: { find: physical }, hasUI: true, ui: { notify: (text, level) => notices.push({ text, level }) },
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

test('native rate limit retry skips other ChatGPT models', () => {
  const h = harness();
  const message = h.error('429 Too Many Requests');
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
