import { homedir } from "node:os";
import { join } from "node:path";
import { installEvaluatorFileGuard } from "./evaluator-file-guard.ts";

export default function evaluatorAccessExtension(
  pi: Parameters<typeof installEvaluatorFileGuard>[0],
): void {
  installEvaluatorFileGuard(pi, [
    "/home/ansonlee/repo/homelab.worktrees/cilium-steady-state",
    join(homedir(), ".pi", "agent", "skills"),
  ]);
}
