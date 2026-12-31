import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';

function workspace(cwd) {
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 500 });
    return result.status === 0 ? result.stdout.trim() : '';
  };
  return {
    repo: basename(git('rev-parse', '--show-toplevel') || cwd),
    branch: git('branch', '--show-current') || 'no-branch',
  };
}

export async function buildBatch(event, rows, config, {repo, branch}) {
  let turn;
  for await (const row of rows) {
    if (row.type === 'USER_INPUT') {
      turn = { index: row.step_index, start: row.created_at, input: 0, output: 0, cached: 0 };
    } else if (turn && row.source === 'MODEL') {
      turn.model = row.model || turn.model;
      turn.input += row.input_tokens ?? 0;
      turn.output += row.output_tokens ?? 0;
      turn.cached += row.cache_read_tokens ?? 0;
      if (row.type === 'PLANNER_RESPONSE' && typeof row.content === 'string') turn.answer = row.content;
    }
  }
  if (!Number.isInteger(turn?.index)) return [];
  const now = new Date().toISOString();
  const traceId = createHash('sha256').update(`agy:${event.conversationId}:${turn.index}`).digest('hex').slice(0, 32);
  const name = config.traceName.replace('{repo}', () => repo).replace('{branch}', () => branch);
  const input = event.lastUserInput?.slice(0, 64000);
  const output = turn.answer?.slice(0, 64000);
  // Transcript steps count cache reads separately; print-mode totals also include earlier turns.
  const usage = { input: turn.input, output: turn.output,
    cache_read_input_tokens: turn.cached, total: turn.input + turn.cached + turn.output };
  const model = turn.model || event.modelName;
  const rates = config.neonUsdPerMillion;
  const values = {
    'langfuse.trace.name': name,
    'langfuse.trace.input': input,
    'langfuse.trace.output': output,
    'langfuse.user.id': config.userId,
    'langfuse.session.id': event.conversationId,
    'langfuse.observation.type': 'generation',
    'langfuse.observation.model.name': model,
    'langfuse.observation.usage_details': JSON.stringify(usage),
    'langfuse.observation.input': input,
    'langfuse.observation.output': output,
    'langfuse.observation.metadata.reason': event.terminationReason,
  };
  if (rates && /^gemini-4-neon(?:-|$)/.test(model)) {
    const cost = { input: turn.input * rates.input / 1e6, output: turn.output * rates.output / 1e6,
      cache_read_input_tokens: turn.cached * rates.cacheRead / 1e6 };
    cost.total = cost.input + cost.output + cost.cache_read_input_tokens;
    values['langfuse.observation.cost_details'] = JSON.stringify(cost);
    values['langfuse.observation.metadata.costBasis'] = 'Estimated Gemini API USD, not subscription charges';
  }
  const attributes = Object.entries(values).filter(([, v]) => v != null)
    .map(([key, stringValue]) => ({ key, value: { stringValue } }));
  return [{ traceId, spanId: traceId.slice(0, 16), name, kind: 1, attributes,
    startTimeUnixNano: String(Date.parse(turn.start || now)) + '000000',
    endTimeUnixNano: String(Date.parse(now)) + '000000', status: { code: event.error ? 2 : 1 } }];
}

async function* transcript(path) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) if (line.trim()) yield JSON.parse(line);
}

async function traceStop() {
  if (process.env.LANGFUSE_TRACING_ENABLED === 'false') return;
  const event = JSON.parse(readFileSync(0, 'utf8'));
  if (event.hookEventName !== 'Stop' || !event.conversationId || !event.transcriptPath) return;
  const config = JSON.parse(readFileSync(new URL('./langfuse.json', import.meta.url), 'utf8'));
  const batch = await buildBatch(event, transcript(event.transcriptPath), config, workspace(event.cwd));
  if (!batch.length) return;
  const key = path => readFileSync(path.startsWith('~/') ? join(homedir(), path.slice(2)) : path, 'utf8').trim();
  const auth = Buffer.from(`${key(config.publicKeyFile)}:${key(config.secretKeyFile)}`).toString('base64');
  const response = await fetch(`${config.baseUrl}/api/public/otel/v1/traces`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
    headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
    body: JSON.stringify({ resourceSpans: [{ resource: { attributes: [
      { key: 'service.name', value: { stringValue: 'agy' } },
    ] }, scopeSpans: [{ scope: { name: 'agy' }, spans: batch }] }] }),
  });
  if (!response.ok || Number((await response.json()).partialSuccess?.rejectedSpans) > 0) throw new Error('ingestion failed');
}

if (import.meta.main) {
  try { await traceStop(); }
  catch { console.error('agy: Langfuse trace could not be sent'); }
  console.log('{}');
}
