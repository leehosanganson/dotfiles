#!/usr/bin/env node
// Deterministic structural checks for the shared skill stack. No model calls.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PLACEHOLDER_SKILLS = new Set(["skill-name"]);
const PATH_LIKE = new Set(["tmp", "dev", "etc", "usr", "home", "var"]);
const PLACEHOLDER_PLAYBOOKS = new Set(["name"]);
const VENDOR_TERMS = /\b(claude|anthropic|openai|codex|gemini|haiku|sonnet|opus)\b/i;
// Legal files keep upstream text. Root policy docs may name a runtime only on the line that states the frontmatter exception.
const VENDOR_EXEMPT = /(^|\/)(THIRD_PARTY_NOTICES\.md|LICENSE[^/]*)$/;
const POLICY_DOCS = /^(AGENTS|README)\.md$/;
const POLICY_LINE = /frontmatter `model`/;

// Installed packages and git metadata are not part of the stack.
const SKIP = new Set(["node_modules", ".git"]);

function walk(dir) {
  return readdirSync(dir).filter((name) => !SKIP.has(name)).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---(\n|$)/);
  if (!match) return null;
  const fields = {};
  let key = null;
  for (const line of match[1].split("\n")) {
    const field = line.match(/^([a-zA-Z_-]+):\s*(.*)$/);
    if (field) {
      key = field[1];
      fields[key] = field[2].replace(/^(["'])(.*)\1$/, "$2");
    } else if (key && /^\s+\S/.test(line)) {
      fields[key] += ` ${line.trim()}`;
    }
  }
  return { fields, end: match[0].length };
}

export function checkStack(root) {
  const problems = [];
  const report = (path, message) => problems.push(`${relative(root, path)}: ${message}`);
  const skillsDir = join(root, "skills");
  const playbooksDir = join(skillsDir, "autopilot", "references", "playbooks");
  const skillDirs = readdirSync(skillsDir).filter((name) => statSync(join(skillsDir, name)).isDirectory());
  const skills = new Set(skillDirs.filter((name) => existsSync(join(skillsDir, name, "SKILL.md"))));
  for (const name of skillDirs) if (!skills.has(name)) report(join(skillsDir, name), "skill directory has no SKILL.md");
  const playbooks = new Set(
    existsSync(playbooksDir) ? readdirSync(playbooksDir).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3)) : [],
  );
  const docs = walk(root).filter((path) => path.endsWith(".md"));

  for (const name of skills) {
    const path = join(skillsDir, name, "SKILL.md");
    const meta = frontmatter(read(path));
    if (!meta) report(path, "missing frontmatter");
    else {
      if (meta.fields.name !== name) report(path, `frontmatter name "${meta.fields.name ?? ""}" does not match directory "${name}"`);
      if (!meta.fields.description?.replace(/^[>|][-+]?\s*/, "").trim()) report(path, "missing description");
    }
  }

  const routerPath = join(skillsDir, "autopilot", "SKILL.md");
  const router = existsSync(routerPath) ? read(routerPath) : "";
  for (const playbook of playbooks) {
    if (!router.includes(`](references/playbooks/${playbook}.md)`)) report(routerPath, `playbook "${playbook}" is not listed in the router`);
  }

  for (const path of docs) {
    const text = read(path);
    const meta = frontmatter(text);
    const body = meta ? text.slice(meta.end) : text;
    const prose = body.replace(/^```[\s\S]*?^```/gm, "");
    const isAgent = relative(root, path).startsWith("agents/");

    for (const [, name] of prose.matchAll(/`\/([a-z0-9-]+)`/g)) {
      if (!skills.has(name) && !PLACEHOLDER_SKILLS.has(name) && !PATH_LIKE.has(name)) report(path, `unknown skill /${name}`);
    }
    for (const [, name] of prose.matchAll(/Playbook: \[?`?([A-Za-z][A-Za-z0-9-]*)`?/g)) {
      if (!playbooks.has(name) && !PLACEHOLDER_PLAYBOOKS.has(name)) report(path, `unknown playbook ${name}`);
    }
    for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target) || target.startsWith("#")) continue;
      const file = target.split("#")[0];
      if (file && !existsSync(resolve(dirname(path), file))) report(path, `broken link ${target}`);
    }
    const rel = relative(root, path);
    if (!VENDOR_EXEMPT.test(rel)) {
      const scanned = isAgent ? body : text;
      const offset = isAgent && meta ? text.slice(0, meta.end).split("\n").length - 1 : 0;
      scanned.split("\n").forEach((line, index) => {
        const term = line.match(VENDOR_TERMS);
        if (term && !(POLICY_DOCS.test(rel) && POLICY_LINE.test(line))) report(path, `vendor term "${term[0]}" on line ${offset + index + 1}`);
      });
    }
  }
  return problems;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const problems = checkStack(root);
  for (const problem of problems) console.error(problem);
  console.log(problems.length ? `check-stack: ${problems.length} problem(s)` : "check-stack: ok");
  process.exit(problems.length ? 1 : 0);
}
