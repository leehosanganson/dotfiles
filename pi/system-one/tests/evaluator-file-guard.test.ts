import assert from "node:assert/strict";
import {
  linkSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import evaluatorFileGuardExtension, {
  guardEvaluatorFileToolCall,
} from "../src/evaluator-file-guard.ts";

function withProject(run: (root: string, outside: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "evaluator-file-guard-"));
  const outside = mkdtempSync(join(tmpdir(), "evaluator-file-guard-outside-"));
  try {
    run(root, outside);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
}

test("allows only canonical skill instruction files in the configured trusted skills root", () => {
  withProject((root, outside) => {
    const skills = join(outside, "skills");
    mkdirSync(join(skills, "code-review"), { recursive: true });
    const skill = join(skills, "code-review", "SKILL.md");
    writeFileSync(skill, "Review guidance");
    writeFileSync(join(outside, "private.md"), "private");
    symlinkSync(join(outside, "private.md"), join(skills, "code-review", "escape.md"));
    assert.equal(guardEvaluatorFileToolCall("read", { path: skill }, root, skills), undefined);
    assert.ok(guardEvaluatorFileToolCall("ls", { path: skills }, root, skills));
    assert.ok(guardEvaluatorFileToolCall("read", { path: join(skills, "code-review", "escape.md") }, root, skills));
    rmSync(skill);
    symlinkSync(join(outside, "private.md"), skill);
    assert.ok(guardEvaluatorFileToolCall("read", { path: skill }, root, skills));
  });
});

test("allows explicit read-only roots without allowing siblings or link escapes", () => {
  withProject((root, outside) => {
    const allowed = join(outside, "skills");
    mkdirSync(join(allowed, "review", "references"), { recursive: true });
    writeFileSync(join(allowed, "review", "references", "guide.md"), "guidance");
    writeFileSync(join(outside, "private.md"), "private");
    writeFileSync(join(allowed, ".env"), "private");
    symlinkSync(join(outside, "private.md"), join(allowed, "escape.md"));
    linkSync(join(outside, "private.md"), join(allowed, "hardlink.md"));
    symlinkSync(allowed, join(outside, "skills-alias"));
    const check = (tool: string, path: string) =>
      guardEvaluatorFileToolCall(tool, { path }, root, join(outside, "unused"), [join(outside, "skills-alias")]);
    assert.equal(check("ls", join(outside, "skills-alias")), undefined);
    assert.equal(check("read", join(outside, "skills-alias", "review", "references", "guide.md")), undefined);
    assert.equal(check("read", join(allowed, "review", "references", "guide.md")), undefined);
    for (const path of [join(outside, "private.md"), join(allowed, ".env"), join(allowed, "escape.md"), join(allowed, "hardlink.md")]) {
      assert.ok(check("read", path), path);
    }
    assert.ok(check("write", join(allowed, "new.md")));
    assert.ok(check("read", allowed));
    assert.ok(guardEvaluatorFileToolCall("read", { path: join(allowed, "review", "references", "guide.md") }, root, join(outside, "unused")));
  });
});

test("allows reads of ordinary files under the project root", () => {
  withProject((root) => {
    writeFileSync(join(root, "src.ts"), "safe source");
    assert.equal(
      guardEvaluatorFileToolCall("read", { path: "src.ts" }, root),
      undefined,
    );
  });
});

test("blocks outside paths, symlink escapes, and hard-linked files", () => {
  withProject((root, outside) => {
    writeFileSync(join(outside, "private.json"), "not read");
    writeFileSync(join(root, "ordinary.json"), "safe text");
    symlinkSync(join(outside, "private.json"), join(root, "linked.json"));
    linkSync(join(root, "ordinary.json"), join(root, "hardlinked.json"));

    assert.ok(
      guardEvaluatorFileToolCall(
        "read",
        { path: join(outside, "private.json") },
        root,
      ),
    );
    assert.ok(
      guardEvaluatorFileToolCall("read", { path: "../outside.json" }, root),
    );
    assert.ok(
      guardEvaluatorFileToolCall("read", { path: "linked.json" }, root),
    );
    assert.ok(
      guardEvaluatorFileToolCall("read", { path: "hardlinked.json" }, root),
    );
  });
});

test("blocks sensitive files and private configuration", () => {
  withProject((root) => {
    mkdirSync(join(root, "secrets"));
    mkdirSync(join(root, "pi", ".pi", "agent"), { recursive: true });
    writeFileSync(join(root, ".env"), "not read");
    writeFileSync(join(root, "secrets", "service.json"), "not read");
    writeFileSync(join(root, "auth.json"), "not read");

    for (const path of [
      ".env",
      "secrets/service.json",
      "auth.json",
      "sessions/run.jsonl",
      "pi/.pi/agent/pi-system-one.json",
      "pi/.pi/agent/settings.json",
    ]) {
      assert.ok(guardEvaluatorFileToolCall("read", { path }, root), path);
    }
  });
});

test("blocks recursive search tools and private configuration listings", () => {
  withProject((root) => {
    mkdirSync(join(root, "pi", ".pi", "agent"), { recursive: true });
    writeFileSync(join(root, "source.ts"), "safe source");
    writeFileSync(join(root, ".env"), "not read");

    assert.ok(
      guardEvaluatorFileToolCall("grep", { path: ".", pattern: "token" }, root),
    );
    assert.ok(
      guardEvaluatorFileToolCall("find", { path: ".", pattern: "**/*" }, root),
    );
    assert.ok(guardEvaluatorFileToolCall("ls", { path: "pi/.pi/agent" }, root));
    assert.equal(
      guardEvaluatorFileToolCall("ls", { path: "." }, root),
      undefined,
    );
  });
});

test("allows safe directory listings", () => {
  withProject((root) => {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "source.ts"), "safe source");
    assert.equal(
      guardEvaluatorFileToolCall("ls", { path: "src" }, root),
      undefined,
    );
    assert.equal(
      guardEvaluatorFileToolCall(
        "read",
        { path: resolve(root, "src/source.ts") },
        root,
      ),
      undefined,
    );
  });
});

test("blocks out-of-root reads whenever the child-only guard is loaded", () => {
  let handler:
    | ((
        event: { toolName: string; input: unknown },
        context: { cwd: string },
      ) => unknown)
    | undefined;
  evaluatorFileGuardExtension({
    on: (_event, callback) => {
      handler = callback;
    },
  });
  assert.ok(handler);

  const event = { toolName: "read", input: { path: "/etc/passwd" } };
  assert.ok(handler(event, { cwd: "/tmp" }));
});


test("exact owner-approved review files retain sibling and link restrictions", () => {
  withProject((root, outside) => {
    const evidence = join(root, "review-password.txt");
    const secret = join(root, "auth.json");
    writeFileSync(evidence, "non-secret source diff");
    writeFileSync(secret, "private");
    const check = (tool: string, path: string) => guardEvaluatorFileToolCall(tool, { path }, root, undefined, [], [evidence]);
    assert.equal(check("read", evidence), undefined);
    assert.ok(check("read", secret));
    assert.ok(check("ls", evidence));
    assert.ok(check("write", evidence));
    rmSync(evidence);
    symlinkSync(secret, evidence);
    assert.ok(check("read", evidence));
    rmSync(evidence);
    linkSync(secret, evidence);
    assert.ok(check("read", evidence));
  });
});
