import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { createSessionConfig } from "../src/config.ts";
import { installCorrections } from "../src/corrections.ts";

test("the Powerline footer displays the status key emitted for corrections", async () => {
  const settings = new URL("../../.pi/agent/settings.json", import.meta.url);
  const { powerline } = JSON.parse(readFileSync(settings, "utf8"));
  const { ctx, turn } = fixture();
  const visible = new Set(
    powerline.customItems.map((item: { statusKey: string }) => item.statusKey),
  );
  const rendered: string[] = [];
  ctx.ui.setStatus = (key, text) => {
    if (text && visible.has(key)) rendered.push(text);
  };
  await turn("Try again", "I should have checked the footer first.");
  assert.match(rendered.join("\n"), /ready for review/);
});

function fixture(realJudge = false) {
  const events: Record<string, (e: unknown, ctx: unknown) => void> = {};
  const session = createSessionConfig(
    {},
    { mode: "typesafe", advisoryEnabled: true },
  );
  const judged: string[] = [];
  const runs: string[] = [];
  const notices: string[] = [];
  const statuses: (string | undefined)[] = [];
  const ctx = {
    mode: "tui",
    ui: {
      setStatus(key: string, text?: string) {
        assert.equal(key, "corrections");
        statuses.push(text);
      },
      notify(text: string) {
        notices.push(text);
      },
    },
  };
  const cancel = installCorrections(
    {
      on(name: string, fn: (typeof events)[string]) {
        events[name] = fn;
      },
    } as never,
    () => session,
    realJudge
      ? undefined
      : async (evidence) => {
          judged.push(evidence);
          return !evidence.includes("reject");
        },
    async (_, evidence) => {
      runs.push(evidence);
      return {
        tree: "/tmp/learn-123",
        path: "ai/.config/ai/skills/plan/SKILL.md",
        summary: "Check the plan before editing.",
      };
    },
  );
  async function turn(text: string, reply = "OK", aborted = false, error = "") {
    events.input({ source: "interactive", text }, ctx);
    if (error)
      events.tool_execution_end(
        { isError: true, result: { content: [{ type: "text", text: error }] } },
        ctx,
      );
    events.message_end(
      {
        message: {
          role: "assistant",
          content: [{ type: "text", text: reply }],
        },
      },
      ctx,
    );
    events.agent_settled({ aborted }, ctx);
    await setImmediate();
  }
  return { session, judged, runs, ctx, turn, cancel, notices, statuses };
}

test("only a completed proposal notifies the user with a summary and review command", async () => {
  const { notices, turn } = fixture();
  await turn("No, use reject instead");
  assert.deepEqual(notices, []);
  await turn("No, use /plan first");
  assert.equal(notices.length, 1);
  assert.match(notices[0], /ready for review/);
  assert.match(notices[0], /Check the plan before editing/);
  assert.match(notices[0], /skills\/plan\/SKILL.md/);
  assert.match(notices[0], /git -C .*learn-123.* diff/);
});

test("filters routine turns, redacts, respects the judge, and deduplicates", async () => {
  const { judged, runs, turn } = fixture();
  await turn("Run tests", "I ran npm test", false, "command failed");
  assert.equal(judged.length, 0);
  await turn("No, use make instead. token=hidden");
  await turn("No, use make instead. token=hidden");
  await turn("No, use reject instead");
  assert.equal(judged.length, 2);
  assert.equal(runs.length, 1);
  assert.match(runs[0], /npm test/);
  assert.doesNotMatch(judged[0], /hidden/);
});

test("self-corrections and blocked stages, not cancelled, disabled or headless runs", async () => {
  const { judged, runs, turn, session, ctx } = fixture();
  await turn("Try", "I should have read /plan first.");
  await turn(
    "Build",
    "Done",
    false,
    "Autopilot stage entry missing: /stage-build. private tool details",
  );
  assert.equal(runs.length, 2);
  assert.doesNotMatch(runs[1], /private tool/);
  await turn("No, use another tool", "OK", true);
  ctx.mode = "print";
  await turn("No, use make");
  ctx.mode = "tui";
  session.advisoryEnabled = false;
  await turn("No, use make first");
  assert.equal(judged.length, 1);
  assert.equal(runs.length, 2);
});

test("uses configured Jev and only launches Pi for high confidence", async (t) => {
  const { session, turn, runs, statuses } = fixture(true);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  session.current.apiKey = "fixture";
  session.current.model = "openrouter/jev-1.14";
  const calls: string[] = [];
  const fetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetch;
  });
  globalThis.fetch = async (_, options) => {
    calls.push(JSON.parse(String(options?.body)).model);
    return Response.json({
      answers: {
        correction: { type: "noul", noul: calls.length === 1 ? 0.62 : 0.7 },
      },
    });
  };
  await turn("No, use A");
  assert.match(statuses.at(-1)!, /Skipped.*Jev 62%/);
  t.mock.timers.tick(5000);
  assert.equal(statuses.at(-1), undefined);
  await turn("No, use B");
  assert.match(statuses.at(-3)!, /Evaluating/);
  assert.match(statuses.at(-2)!, /Learning/);
  assert.match(statuses.at(-1)!, /1 improvement ready for review/);
  assert.deepEqual(calls, [session.current.model, session.current.model]);
  assert.equal(runs.length, 1);
  assert.match(runs[0], /use B/);
});

test("cancelling during classification prevents a launch", async () => {
  const { turn, runs, cancel, statuses } = fixture();
  const pending = turn("No, use make");
  cancel?.();
  await pending;
  assert.equal(runs.length, 0);
  assert.equal(statuses.at(-1), undefined);
});

test("disabled exchanges stay out of later reviews", async () => {
  const { session, turn, runs } = fixture();
  session.advisoryEnabled = false;
  await turn("Private", "Disabled content");
  session.advisoryEnabled = true;
  await turn("No, use make instead");
  assert.doesNotMatch(runs[0], /Disabled content/);
});
