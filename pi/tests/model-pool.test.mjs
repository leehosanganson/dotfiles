import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const settings = JSON.parse(
  readFileSync(new URL("../.pi/agent/settings.json", import.meta.url), "utf8"),
);
const models = JSON.parse(
  readFileSync(new URL("../.pi/agent/models.json", import.meta.url), "utf8"),
);

const astra = "chatgpt/gpt-6-astra";

test("Astra is registered and selectable by main and child sessions", () => {
  assert.ok(models.providers.litellm.models.some(({ id }) => id === astra));
  assert.ok(settings.enabledModels.includes(astra));
  assert.ok(settings.subagents.modelScope.allow.includes(`litellm/${astra}`));
});

test("default and preferred child models remain registered and in scope", () => {
  const registered = new Set(
    models.providers.litellm.models.map(({ id }) => `litellm/${id}`),
  );
  const defaultModel = `${settings.defaultProvider}/${settings.defaultModel}`;
  assert.ok(registered.has(defaultModel));
  assert.ok(settings.enabledModels.includes(settings.defaultModel));
  for (const entries of Object.values(settings.subagents.modelEffort)) {
    for (const { model } of entries) {
      assert.ok(registered.has(model), `${model} must be registered`);
      assert.ok(settings.subagents.modelScope.allow.includes(model), `${model} must be allowed`);
    }
  }
});
