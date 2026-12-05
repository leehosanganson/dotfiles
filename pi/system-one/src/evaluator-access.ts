import { homedir } from "node:os";
import { join } from "node:path";
import { installEvaluatorFileGuard } from "./evaluator-file-guard.ts";

export default function evaluatorAccessExtension(
  pi: Parameters<typeof installEvaluatorFileGuard>[0],
): void {
  installEvaluatorFileGuard(pi, [
    join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "skills"),
  ]);
}
