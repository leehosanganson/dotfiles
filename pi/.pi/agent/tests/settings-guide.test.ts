import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import settingsGuide from "../extensions/settings-guide.ts";

async function runGuide(hasUI: boolean) {
  const messages: string[] = [];
  let command: Parameters<ExtensionAPI["registerCommand"]>[1] | undefined;
  settingsGuide({
    registerCommand(name, definition) {
      assert.equal(name, "settings-guide");
      command = definition;
    },
  } as ExtensionAPI);
  assert.ok(command);
  await command.handler("", {
    hasUI,
    ui: { notify: (message: string) => messages.push(message) },
  } as Parameters<typeof command.handler>[1]);
  return messages;
}

test("the settings guide explains where to edit preferences and extension settings", async () => {
  const [guide] = await runGuide(true);
  assert.match(guide, /Pi preferences: \/settings/);
  assert.match(guide, /trusted project/);
  assert.match(guide, /Footer: \/powerline.*settings\.json/);
  assert.match(guide, /Subagents: settings\.json/);
  assert.match(guide, /Decision provider: \/so config.*pi-system-one\.json/);
  assert.match(guide, /Session controls: \/goal, \/todos, \/auto-continue, \/todo-continue/);
});

test("the settings guide is silent without a UI", async () => {
  assert.deepEqual(await runGuide(false), []);
});
