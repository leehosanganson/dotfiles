import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { installEvaluatorFileGuard } from "./evaluator-file-guard.ts";

export default function evaluatorAccessExtension(
  pi: Parameters<typeof installEvaluatorFileGuard>[0],
): void {
  const repository = fileURLToPath(new URL("../../../", import.meta.url));
  const reviewFiles = [
    "pi/.pi/agent/extensions/todo.ts",
    "pi/.pi/agent/extensions/autopilot.ts",
    "pi/.pi/agent/tests/todo.test.ts",
    ".pi/long-tasks-review.txt",
  ].map((path) => join(repository, path));
  installEvaluatorFileGuard(pi, [
    "/home/ansonlee/repo/homelab.worktrees/cilium-steady-state",
    join(homedir(), ".pi", "agent", "skills"),
  ], reviewFiles);
}
