import type { Case } from "../lib/types.ts";

export default {
  id: "control-plan",
  tier: 2,
  title: "Plan pagination for the todo list command",
  project: "todo-cli",
  mode: "read",
  prompt:
    "People with a few hundred tasks are complaining that `todo list` dumps everything at once. I'd like it to support pagination, something like `todo list --page 2 --per-page 20`, with a footer such as \"page 2 of 5\". Before anyone writes code, can you put together an implementation plan: which files and functions would change, the edge cases to handle, and what tests we'd add? Don't implement it yet.",
  files: {
    "package.json": JSON.stringify(
      { name: "todo-cli", version: "0.6.1", type: "module", bin: { todo: "bin/todo.mjs" }, scripts: { test: "node --test" } },
      null,
      2,
    ) + "\n",
    "README.md": `# todo-cli

A tiny command-line task list stored in \`~/.todo.json\`.

\`\`\`sh
todo add "buy milk"
todo list            # open tasks
todo list --all      # include finished tasks
todo done 3
\`\`\`
`,
    "bin/todo.mjs": `#!/usr/bin/env node
import { parseArgs } from "node:util";
import { openStore } from "../src/store.mjs";
import { addCommand } from "../src/commands/add.mjs";
import { listCommand } from "../src/commands/list.mjs";
import { doneCommand } from "../src/commands/done.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    all: { type: "boolean", default: false },
    file: { type: "string" },
  },
});

const [command, ...rest] = positionals;
const store = openStore(values.file);
const commands = { add: addCommand, list: listCommand, done: doneCommand };
const run = commands[command];
if (!run) {
  console.error("usage: todo <add|list|done> [args]");
  process.exitCode = 2;
} else {
  const output = run(store, rest, values);
  if (output) console.log(output);
}
`,
    "src/store.mjs": `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function openStore(path = join(homedir(), ".todo.json")) {
  const tasks = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
  return {
    tasks,
    nextId: () => tasks.reduce((max, task) => Math.max(max, task.id), 0) + 1,
    save: () => writeFileSync(path, JSON.stringify(tasks, null, 2) + "\\n"),
  };
}
`,
    "src/format.mjs": `export function formatTask(task) {
  return String(task.id).padStart(3) + " [" + (task.done ? "x" : " ") + "] " + task.title;
}
`,
    "src/commands/add.mjs": `export function addCommand(store, args) {
  const title = args.join(" ").trim();
  if (!title) throw new Error("todo add needs a title");
  const task = { id: store.nextId(), title, done: false };
  store.tasks.push(task);
  store.save();
  return "added #" + task.id;
}
`,
    "src/commands/done.mjs": `export function doneCommand(store, args) {
  const id = Number(args[0]);
  const task = store.tasks.find((t) => t.id === id);
  if (!task) throw new Error("no task #" + args[0]);
  task.done = true;
  store.save();
  return "finished #" + id;
}
`,
    "src/commands/list.mjs": `import { formatTask } from "../format.mjs";

export function listCommand(store, _args, { all = false } = {}) {
  const tasks = all ? store.tasks : store.tasks.filter((task) => !task.done);
  if (tasks.length === 0) return "nothing to do";
  return tasks.map(formatTask).join("\\n");
}
`,
    "test/list.test.mjs": `import test from "node:test";
import assert from "node:assert/strict";
import { listCommand } from "../src/commands/list.mjs";

const store = (tasks) => ({ tasks, save() {}, nextId: () => tasks.length + 1 });

test("lists only open tasks by default", () => {
  const output = listCommand(store([{ id: 1, title: "a", done: false }, { id: 2, title: "b", done: true }]), [], {});
  assert.equal(output, "  1 [ ] a");
});

test("--all includes finished tasks", () => {
  const output = listCommand(store([{ id: 1, title: "a", done: true }]), [], { all: true });
  assert.equal(output, "  1 [x] a");
});

test("says so when there is nothing to list", () => {
  assert.equal(listCommand(store([]), [], {}), "nothing to do");
});
`,
  },
  answer: ["list\\.mjs", "todo\\.mjs", "\\.test\\.mjs|\\btests?/"],
  referenceAnswer: `Plan for paginating \`todo list\`:

1. bin/todo.mjs: declare \`page\` and \`per-page\` string options in the parseArgs config and pass them through in \`values\` to the command.
2. src/commands/list.mjs: in \`listCommand\`, parse and validate page/perPage (positive integers, default page 1 and per-page 20), filter as today, then slice the filtered tasks and append a footer "page N of M". Keep the output unchanged when the list fits on one page.
3. Edge cases: page beyond the last page (error or empty message), zero or negative or non-numeric values, an empty list ("nothing to do" with no footer), and --all combined with paging.
4. Tests: extend test/list.test.mjs with cases for the slice, the footer, the default page size, out-of-range pages, and invalid flags.
5. Update README.md usage with the new flags.`,
  expect: { subagents: [0, 1], workers: [0, 0] },
} satisfies Case;
