// Shapes shared by cases, adapters, grading, Langfuse records, and reports.

export type FileMap = Record<string, string>;
export type Mode = "edit" | "read";
// [min, max]; a missing or null max means no upper limit.
export type Range = readonly [min: number, max?: number | null];

export interface Case {
  id: string;
  tier: number;
  title: string;
  project: string;
  mode: Mode;
  prompt: string;
  files: FileMap;
  // Edit cases: paths the agent may change, tests added at grading time, and the reference solution.
  scope?: string[];
  hiddenTests?: FileMap;
  // true: some new test must fail once every source change is undone. A list: one per listed path, undone alone.
  requireNewTest?: boolean | string[];
  reference?: FileMap;
  // Read cases: patterns the final answer must match, and an answer that does.
  answer?: string[];
  referenceAnswer?: string;
  expect?: { subagents?: Range; workers?: Range };
}

// Subagent roles, normalized by each adapter. Unknown names pass through in lower case.
export type Role = "explorer" | "worker" | "planner" | "evaluator" | (string & {});

export interface ModelUsage {
  calls?: number;
  // Includes cache writes.
  input: number;
  cacheRead: number;
  output: number;
  costUsd?: number;
}
export type Usage = Record<string, ModelUsage>;

export type Status = "done" | "error" | "timeout";

export interface RunResult {
  status: Status;
  error?: string;
  sessionId?: string;
  finalText: string;
  subagents: Role[];
  skills: string[];
  tools: Record<string, number>;
  usage: Usage;
  // API-equivalent price; flatRateUsd is the share billed to a flat-rate plan.
  costUsd: number;
  flatRateUsd?: number;
  durationS: number;
  turns?: number;
  stopReason?: string;
  stopError?: string;
}

export interface RunRequest {
  root: string;
  repo: string;
  logDir: string;
  testCase: Case;
  prompt: string;
  timeoutMs: number;
  budgetUsd: number;
  tags: string[];
}

// One per runtime, in a git-tracked file named `<runtime>.eval-adapter.mts` next to that runtime's configuration.
export interface Adapter {
  name: string;
  run(request: RunRequest): Promise<RunResult>;
  // Version string of the runtime binary, recorded with every run.
  version?(): string | undefined;
  // Environment variables that would attach a child process to the caller's own session.
  sessionVars?: readonly string[];
  // The runtime's Langfuse config file (base URL and key file paths), used when no config is given.
  langfuseConfig?: string;
}

export interface TestRun {
  ok: boolean;
  ran: boolean;
  output: string;
}

export interface Outcome {
  pass: boolean;
  changed: string[];
  outOfScope: string[];
  answerMissing: string[];
  hidden?: TestRun;
  ownTests?: TestRun;
  newTests?: string[];
  newTestCatches?: boolean;
}

export interface Delegation {
  subagents: number;
  workers: number;
  explorers: number;
  evaluators: number;
  ok: boolean;
  over: boolean;
}

export interface RunRecord extends RunResult {
  caseId: string;
  caseVersion: string;
  tier: number;
  runtime: string;
  runtimeVersion?: string;
  arm: string;
  workspace: string;
  outcome?: Outcome;
  delegation: Delegation;
}

// What Langfuse stores per item: the record without bulky test logs.
export interface OutcomeSummary extends Omit<Outcome, "hidden" | "ownTests"> {
  hidden?: boolean;
  ownTests?: boolean;
}
export interface TaskOutput extends Omit<RunRecord, "outcome" | "caseId" | "tier" | "runtime" | "arm" | "stopReason" | "stopError"> {
  outcome?: OutcomeSummary;
}

// The fields run summaries need; old Langfuse items may lack some.
export interface TrialOutput {
  status?: string;
  outcome?: { pass: boolean };
  costUsd?: number;
  durationS?: number;
  delegation?: { ok: boolean; over?: boolean };
  subagents?: Role[];
  caseVersion?: string;
}
