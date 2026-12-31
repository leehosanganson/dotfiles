import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildBatch } from '../../../../agy/.gemini/config/langfuse.mjs';

const event = { conversationId: 'session', lastUserInput: 'question', modelName: 'fallback', terminationReason: 'NO_TOOL_CALL' };
const config = { traceName: '{repo} · {branch} · agy', userId: 'user' };
const rows = [
  { type: 'USER_INPUT', step_index: 0 },
  { type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'old answer', input_tokens: 999 },
  { type: 'USER_INPUT', step_index: 2, created_at: '2026-01-01T00:00:00Z', content: 'internal context' },
  { type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'working', model: 'neon', input_tokens: 10, output_tokens: 3, cache_read_tokens: 4 },
  { type: 'TOOL_RESULT', content: 'private tool output' },
  { type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'answer', model: 'neon', input_tokens: 5, output_tokens: 2 },
];
const build = data => buildBatch(event, data, config, {repo:'example', branch:'main'});

test('latest turn only, stable IDs, session grouping, model usage and no tool context', async () => {
  const batch = await build(rows);
  const [span] = batch;
  const attrs = Object.fromEntries(span.attributes.map(a => [a.key, a.value.stringValue]));
  assert.equal(span.name, 'example · main · agy');
  assert.equal(attrs['langfuse.session.id'], 'session');
  assert.equal(attrs['langfuse.trace.input'], 'question');
  assert.equal(attrs['langfuse.trace.output'], 'answer');
  assert.doesNotMatch(JSON.stringify(batch), /private tool|internal context|old answer/);
  assert.equal(attrs['langfuse.observation.model.name'], 'neon');
  assert.deepEqual(JSON.parse(attrs['langfuse.observation.usage_details']), {input:15, output:5, cache_read_input_tokens:4, total:24});
  assert.equal((await build(rows))[0].traceId, span.traceId);
  assert.notEqual((await build(rows.slice(0,2)))[0].traceId, span.traceId);
});

test('price cached input separately and only estimate Neon costs', async () => {
  const rates = { neonUsdPerMillion: {input:3, output:15, cacheRead:0.15} };
  const data = [rows[2], {...rows[3], model:'gemini-4-neon-high', input_tokens:2061, cache_read_tokens:15821, output_tokens:41}];
  const [span] = await buildBatch(event, data, {...config, ...rates}, {repo:'repo', branch:'main'});
  const cost = JSON.parse(span.attributes.find(a => a.key.endsWith('cost_details')).value.stringValue);
  assert.ok(Math.abs(cost.total - 0.00917115) < 1e-10);
  const [other] = await buildBatch(event, rows, {...config, ...rates}, {repo:'repo', branch:'main'});
  assert.ok(!other.attributes.some(a => a.key.endsWith('cost_details')));
});

test('ignore transcripts without a user turn', async () => {
  assert.deepEqual(await build(rows.slice(-1)), []);
});

test('disabled and malformed hook invocations are silent no-ops', () => {
  const hook = fileURLToPath(new URL('../../../../agy/.gemini/config/langfuse.mjs', import.meta.url));
  for (const enabled of ['false', 'true']) {
    const r = spawnSync(process.execPath, [hook], {input:'bad', encoding:'utf8', env:{LANGFUSE_TRACING_ENABLED: enabled}});
    assert.equal(r.status, 0);
    assert.deepEqual(JSON.parse(r.stdout), {});
    if (enabled === 'false') assert.equal(r.stderr,'');
  }
});
