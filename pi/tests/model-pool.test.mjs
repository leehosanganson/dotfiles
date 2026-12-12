import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const settings = JSON.parse(
  readFileSync(new URL("../.pi/agent/settings.json", import.meta.url), "utf8"),
);
const models = JSON.parse(
  readFileSync(new URL("../.pi/agent/models.json", import.meta.url), "utf8"),
);

for (const astra of ["chatgpt/gpt-6-astra", "chatgpt/gpt-6.3-astra"]) {
  test(`${astra} is registered and selectable by main and child sessions`, () => {
    assert.ok(models.providers.litellm.models.some(({ id }) => id === astra));
    assert.ok(settings.enabledModels.includes(astra));
    assert.ok(settings.subagents.modelScope.allow.includes(`litellm/${astra}`));
  });
}

test("default and preferred child models remain registered and in scope", () => {
  const registered = new Set(
    models.providers.litellm.models.map(({ id }) => `litellm/${id}`),
  );
  const defaultModel = `${settings.defaultProvider}/${settings.defaultModel}`;
  assert.ok(registered.has(defaultModel));
  assert.ok(settings.enabledModels.includes(settings.defaultModel));
  for (const [role, { model, disabled }] of Object.entries(settings.subagents.agentOverrides)) {
    if (disabled || model === undefined || model === "inherit") continue;
    assert.ok(registered.has(model), `${role}: ${model} must be registered`);
    assert.ok(settings.subagents.modelScope.allow.includes(model), `${role}: ${model} must be allowed`);
  }
  assert.equal(settings.subagents.modelEffort, undefined, "nothing reads modelEffort; route with agentOverrides");
});

test("ChatGPT models behind LiteLLM send prompt cache routing so the cache can hit", () => {
  const chatgpt = models.providers.litellm.models.filter(({ id }) => id.startsWith("chatgpt/"));
  assert.ok(chatgpt.length > 0);
  for (const model of chatgpt) {
    const { id, compat } = model;
    assert.equal(compat?.promptCacheKeyMode, "enabled", `${id} must send prompt_cache_key`);
    assert.equal(compat?.sendSessionAffinityHeaders, true, `${id} must send session affinity`);
    // LiteLLM's Chat Completions translation breaks the ChatGPT cache once tool calls appear.
    assert.equal(model.api, "openai-responses", `${id} must use the Responses API`);
  }
});

test("explorer runs on cheap Luna while other roles inherit the Astra 6.3 parent", () => {
  const { agentOverrides, modelScope } = settings.subagents;
  assert.equal(settings.defaultModel, "chatgpt/gpt-6.3-astra");
  assert.equal(agentOverrides.explorer.model, "litellm/chatgpt/gpt-6-luna");
  assert.ok(modelScope.allow.includes(agentOverrides.explorer.model));
  for (const role of ["worker", "planner", "evaluator"]) assert.equal(agentOverrides[role].model, "inherit");
});

test("paid OpenRouter models say so in the model picker", () => {
  for (const { id, name } of models.providers.litellm.models.filter(({ id }) => id.startsWith("openrouter/"))) {
    assert.match(name, /\(paid\)$/, id);
  }
});

test("children cannot reach a paid OpenRouter route, directly or through the quota alias", () => {
  // A child has no UI for the paid-switch warning, so paid spend stays a main-session choice.
  const paid = settings.subagents.modelScope.allow.filter((model) =>
    model.startsWith("litellm/openrouter/") || model.startsWith("litellm/quota/"));
  assert.deepEqual(paid, []);
});
