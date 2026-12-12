import assert from 'node:assert/strict';
import { test } from 'node:test';
import install from '../.pi/agent/extensions/litellm-endpoint.ts';

function load(env) {
  const registered = [];
  const warnings = [];
  const original = process.stderr.write;
  process.stderr.write = (chunk) => { warnings.push(String(chunk)); return true; };
  try {
    install({ registerProvider: (name, config) => registered.push({ name, config }) }, env);
  } finally {
    process.stderr.write = original;
  }
  return { registered, warnings };
}

test('LITELLM_BASE_URL replaces the litellm provider base URL', () => {
  assert.deepEqual(load({ LITELLM_BASE_URL: ' https://gateway.example/v1 ' }).registered,
    [{ name: 'litellm', config: { baseUrl: 'https://gateway.example/v1' } }]);
});

test('without LITELLM_BASE_URL the tracked models.json host stays in effect', () => {
  assert.deepEqual(load({}).registered, []);
  assert.deepEqual(load({ LITELLM_BASE_URL: '  ' }).registered, []);
});

test('an invalid LITELLM_BASE_URL is ignored with a warning', () => {
  for (const value of ['not a url', 'file:///tmp/key', 'https://user:pw@gateway.example/v1', 'https://gateway.example/v1?pw=1', 'https://gateway.example/v1#pw']) {
    const { registered, warnings } = load({ LITELLM_BASE_URL: value });
    assert.deepEqual(registered, [], value);
    assert.equal(warnings.length, 1, value);
    assert.match(warnings[0], /LITELLM_BASE_URL/);
    assert.doesNotMatch(warnings[0], /pw/);
  }
});
