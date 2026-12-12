import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const settings = JSON.parse(readFileSync(join(root, "pi/.pi/agent/settings.json"), "utf8"));
const models = JSON.parse(readFileSync(join(root, "pi/.pi/agent/models.json"), "utf8"));
const reviewer = settings.subagents.agentOverrides["visual-reviewer"];

test("visual reviewer is discoverable through the installed shared agent link", () => {
  const agent = join(root, "pi/.pi/agent/agents/visual-reviewer.md");
  assert.equal(realpathSync(agent), join(root, "ai/.config/ai/agents/visual-reviewer.md"));
  const text = readFileSync(agent, "utf8");
  assert.match(text, /^---\nname: visual-reviewer\n/);
  // Shared frontmatter uses Claude Code values; Pi replaces them through agentOverrides (tested below).
  assert.match(text, /^model: sonnet$/m);
  assert.match(text, /^tools: Read$/m);
  assert.doesNotMatch(text, /^(?:thinking|systemPromptMode|inheritProjectContext|inheritSkills|acceptanceRole):/m);
  assert.doesNotMatch(text, /\/home\/|litellm\//);
});

test("Pi gives the visual reviewer an in-scope image model and isolated read-only tools", () => {
  assert.ok(reviewer, "visual-reviewer needs a Pi runtime override");
  assert.equal(reviewer.disabled, undefined);
  assert.deepEqual(reviewer.tools, ["read"]);
  assert.equal(reviewer.systemPromptMode, "replace");
  assert.equal(reviewer.inheritProjectContext, false);
  assert.equal(reviewer.inheritSkills, false);
  assert.equal(reviewer.acceptanceRole, "read-only");
  assert.equal(reviewer.model, "litellm/chatgpt/gpt-6.3-astra");
  assert.equal(reviewer.thinking, "medium");
  assert.ok(settings.subagents.modelScope.allow.includes(reviewer.model));
  const model = models.providers.litellm.models.find(({ id }) => `litellm/${id}` === reviewer.model);
  assert.ok(model?.input.includes("image"), "text-only models cannot inspect screenshots");
});

const packageDir = process.env.PI_SUBAGENTS_PACKAGE_DIR ?? join(homedir(), ".pi/agent/npm/node_modules/pi-subagents");
const packageMissing = !existsSync(join(packageDir, "package.json")) &&
  `pinned pi-subagents is not installed at ${packageDir} (start pi once or set PI_SUBAGENTS_PACKAGE_DIR)`;

// A skip reads like a pass, so a missing package fails unless PI_SKIP_SMOKE=1 explicitly allows skipping.
test("pinned subagent loader discovers the role and applies its runtime overrides", { skip: process.env.PI_SKIP_SMOKE === "1" && packageMissing }, async () => {
  assert.ok(!packageMissing, packageMissing);
  const metadata = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  assert.ok(settings.packages.includes(`npm:pi-subagents@${metadata.version}`), "test the pinned subagent package");
  const bundle = join(packageDir, "bundle");
  const loader = readdirSync(bundle).find((name) => name.startsWith("chunk-") && name.endsWith(".js") && readFileSync(join(bundle, name), "utf8").includes("function discoverAgents(cwd,"));
  assert.ok(loader, "pinned package must expose its discovery implementation");
  const scratch = mkdtempSync(join(tmpdir(), "pi-visual-discovery-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  try {
    const agent = join(scratch, "agent");
    const project = join(scratch, "project");
    mkdirSync(join(agent, "agents"), { recursive: true });
    mkdirSync(project);
    symlinkSync(join(root, "ai/.config/ai/agents/visual-reviewer.md"), join(agent, "agents/visual-reviewer.md"));
    writeFileSync(join(agent, "settings.json"), JSON.stringify({ subagents: settings.subagents }));
    process.env.PI_CODING_AGENT_DIR = agent;
    const { discoverAgents } = await import(pathToFileURL(join(bundle, loader)).href);
    const result = discoverAgents(project, "user", "litellm");
    const resolved = result.agents.find(({ name }) => name === "visual-reviewer");
    assert.ok(resolved, JSON.stringify(result.agentDiagnostics));
    for (const key of ["model", "thinking", "tools", "systemPromptMode", "inheritProjectContext", "inheritSkills", "acceptanceRole", "subagentOnlyExtensions"]) {
      assert.deepEqual(resolved[key], reviewer[key], key);
    }
    assert.match(resolved.systemPrompt, /Inspect the images directly/);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("configured visual reviewer guard allows screenshots and guidance, not private paths or mutation", async () => {
  assert.ok(reviewer?.subagentOnlyExtensions?.length, "reviewer needs an active file guard");
  const scratch = mkdtempSync(join(tmpdir(), "pi-visual-reviewer-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  try {
    const project = join(scratch, "project");
    const agent = join(scratch, "agent");
    mkdirSync(join(project, "evidence"), { recursive: true });
    mkdirSync(join(agent, "skills/code-review"), { recursive: true });
    writeFileSync(join(project, "evidence/current.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"));
    writeFileSync(join(agent, "skills/code-review/SKILL.md"), "Review guidance");
    writeFileSync(join(agent, "settings.json"), "{}");
    symlinkSync(join(agent, "settings.json"), join(project, "evidence/escape.png"));
    process.env.PI_CODING_AGENT_DIR = agent;
    const handlers = [];
    for (const extension of reviewer.subagentOnlyExtensions) {
      // Guards are child-only extensions addressed through HOME, so they resolve via the stow link ~/.pi/agent/system-one.
      assert.ok(extension.startsWith("~/.pi/agent/system-one/src/"), extension);
      const path = realpathSync(join(root, "pi/.pi/agent", extension.slice("~/.pi/agent/".length)));
      assert.equal(dirname(path), join(root, "pi/system-one/src"));
      const { default: install } = await import(pathToFileURL(path).href);
      install({ on: (event, handler) => { assert.equal(event, "tool_call"); handlers.push(handler); } });
    }
    const check = (toolName, path) => handlers.map((handler) => handler({ toolName, input: { path } }, { cwd: project })).find(Boolean);
    assert.equal(check("read", "evidence/current.png"), undefined);
    assert.equal(check("read", join(agent, "skills/code-review/SKILL.md")), undefined);
    for (const path of ["evidence/escape.png", ".pi/settings.json", ".env", "sessions/screenshot.png", join(agent, "settings.json")]) {
      assert.equal(check("read", path)?.block, true, path);
    }
    for (const tool of ["write", "edit", "bash", "subagent"]) {
      assert.equal(check(tool, "evidence/current.png")?.block, true, tool);
    }
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(scratch, { recursive: true, force: true });
  }
});
