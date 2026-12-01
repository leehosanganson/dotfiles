import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
} from "@earendil-works/pi-ai";
import { getBuiltinModel } from "@earendil-works/pi-ai/providers/all";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { installAutomaticDecisionAdvice } from "../src/auto-advisor.ts";
import { createSessionConfig } from "../src/config.ts";

it("executes a tool and continues normally when automatic advice is unavailable", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "so-denial-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let executions = 0;
  const settingsManager = SettingsManager.inMemory();
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    extensionFactories: [
      (pi) => {
        installAutomaticDecisionAdvice(
          pi,
          () => createSessionConfig({}),
          async () => {
            throw new Error("unavailable");
          },
        );
        pi.registerTool({
          name: "subagent_launch",
          label: "Test launch",
          description: "Test the workflow launch gate.",
          parameters: Type.Object({}),
          async execute() {
            executions++;
            return {
              content: [{ type: "text", text: "executed" }],
              details: {},
            };
          },
        });
      },
    ],
  });
  await resourceLoader.reload();
  const model = getBuiltinModel("anthropic", "claude-opus-4-7");
  const modelRuntime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  await modelRuntime.setRuntimeApiKey(model.provider, "unused-test-key");
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    model,
    modelRuntime,
    settingsManager,
    resourceLoader,
    sessionManager: SessionManager.inMemory(),
    tools: ["subagent_launch"],
  });
  t.after(() => session.dispose());
  await session.bindExtensions({});

  let requests = 0;
  session.agent.streamFunction = (model, context) => {
    const first = ++requests === 1;
    const result = context.messages.find(
      (message) => message.role === "toolResult",
    );
    const message: AssistantMessage = {
      role: "assistant",
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
      stopReason: first ? "toolUse" : "stop",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      content: first
        ? [
            {
              type: "toolCall",
              id: "blocked-launch",
              name: "subagent_launch",
              arguments: {},
            },
          ]
        : [
            {
              type: "text",
              text: result?.isError
                ? "Unexpected error."
                : "Tool ran. I can continue normally.",
            },
          ],
    };
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "done", reason: first ? "toolUse" : "stop", message });
    return stream;
  };

  await session.prompt("Review the task.");
  assert.equal(executions, 1);
  assert.equal(requests, 2);
  assert.equal(
    session.getLastAssistantText(),
    "Tool ran. I can continue normally.",
  );
  const result = session.messages.find(
    (message) => message.role === "toolResult",
  );
  assert.ok(result && !result.isError);
  const text = result.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  assert.equal(text, "executed");
});
