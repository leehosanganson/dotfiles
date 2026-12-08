import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { mock } from "node:test";
import registerSupervisor, {
  parseStart,
  STOP_MARKER,
  tickPrompt,
} from "../extensions/run-supervisor.ts";

function harness() {
  const handlers = new Map<string, any>();
  const commands = new Map<string, any>();
  const sent: string[] = [];
  const notes: string[] = [];
  const cwd = mkdtempSync(join(tmpdir(), "runs-"));
  writeFileSync(join(cwd, "plan.md"), "# Plan\n");
  let idle = true;
  let status: string | undefined;
  const ctx = {
    cwd,
    isIdle: () => idle,
    ui: {
      notify: (text: string) => notes.push(text),
      setStatus: (_key: string, value?: string) => {
        status = value;
      },
    },
  };
  registerSupervisor({
    on: (name: string, handler: unknown) => handlers.set(name, handler),
    registerCommand: (name: string, command: unknown) =>
      commands.set(name, command),
    sendUserMessage: (text: string) => sent.push(text),
  } as never);
  handlers.get("session_start")?.({}, ctx);
  return {
    sent,
    notes,
    setIdle: (value: boolean) => {
      idle = value;
    },
    run: (args: string) => commands.get("supervise").handler(args, ctx),
    reply: (text: string) => {
      handlers.get("agent_before_settle")?.(
        {
          outcome: "completed",
          context: {
            contextMessages: [
              { role: "assistant", content: [{ type: "text", text }] },
            ],
          },
        },
        ctx,
      );
      handlers.get("agent_settled")?.({}, ctx);
    },
    shutdown: () => handlers.get("session_shutdown")?.({}, ctx),
    status: () => status,
  };
}

test("start arguments need runs and a sane interval", () => {
  assert.deepEqual(parseStart(["plan.md"]), { minutes: 30, runs: ["plan.md"] });
  assert.deepEqual(parseStart(["10", "a.md", "b.tsv"]), {
    minutes: 10,
    runs: ["a.md", "b.tsv"],
  });
  assert.match(parseStart(["2", "a.md"]) as string, /at least 5/);
  assert.match(parseStart([]) as string, /at least one/);
});

test("the tick prompt names the playbook, only the given runs, and the stop marker", () => {
  const prompt = tickPrompt(["docs/plans/a.md"]);
  assert.match(prompt, /Playbook: supervisor-check/);
  assert.match(prompt, /- docs\/plans\/a\.md/);
  assert.ok(prompt.includes(STOP_MARKER));
});

test("starting checks now, repeats on the interval only when idle, and stops on the marker", async (t) => {
  mock.timers.enable({ apis: ["setInterval"] });
  t.after(() => mock.timers.reset());
  const h = harness();
  await h.run("start 5 plan.md");
  assert.equal(h.sent.length, 1);
  h.reply("Took one step.");
  h.setIdle(false);
  mock.timers.tick(5 * 60 * 1000);
  assert.equal(h.sent.length, 1, "no tick while the session is busy");
  h.setIdle(true);
  mock.timers.tick(5 * 60 * 1000);
  assert.equal(h.sent.length, 2);
  h.reply(`All runs are done.\n${STOP_MARKER}`);
  mock.timers.tick(30 * 60 * 1000);
  assert.equal(h.sent.length, 2, "stopped after the marker");
  assert.ok(h.notes.some((n) => /Supervisor stopped/.test(n)));
  h.shutdown();
});

test("missing runs are refused and nothing is scheduled", async () => {
  const h = harness();
  await h.run("start missing.md");
  assert.equal(h.sent.length, 0);
  assert.ok(h.notes.some((n) => /Not found: missing\.md/.test(n)));
});

test("a marker in a reply that is not a supervisor tick does not stop the schedule", async (t) => {
  mock.timers.enable({ apis: ["setInterval"] });
  t.after(() => mock.timers.reset());
  const h = harness();
  await h.run("start 5 plan.md");
  h.reply("ok");
  h.reply(`Quoting: ${STOP_MARKER}\n${STOP_MARKER}`);
  mock.timers.tick(5 * 60 * 1000);
  assert.equal(h.sent.length, 2);
  h.shutdown();
});

test("a wake while the previous tick is still running sends nothing", async (t) => {
  mock.timers.enable({ apis: ["setInterval"] });
  t.after(() => mock.timers.reset());
  const h = harness();
  await h.run("start 5 plan.md");
  mock.timers.tick(5 * 60 * 1000);
  assert.equal(h.sent.length, 1, "first tick has not settled yet");
  h.reply("done");
  mock.timers.tick(5 * 60 * 1000);
  assert.equal(h.sent.length, 2);
  h.shutdown();
});

test("a duplicate start is refused, and shutdown clears the schedule and status", async (t) => {
  mock.timers.enable({ apis: ["setInterval"] });
  t.after(() => mock.timers.reset());
  const h = harness();
  await h.run("start 5 plan.md");
  h.reply("ok");
  await h.run("start 5 plan.md");
  assert.ok(h.notes.some((n) => /already running/.test(n)));
  assert.equal(h.sent.length, 1);
  assert.match(h.status() ?? "", /every 5m/);
  h.shutdown();
  assert.equal(h.status(), undefined);
  mock.timers.tick(30 * 60 * 1000);
  assert.equal(h.sent.length, 1);
});
