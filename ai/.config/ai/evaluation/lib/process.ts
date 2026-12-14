// Process helpers for adapters: run a runtime binary with logs and a hard timeout.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { join } from "node:path";

export interface Launched {
  code: number | null;
  error?: Error;
  stdout: string;
  timedOut: boolean;
  seconds: number;
}

export interface LaunchOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  logDir: string;
  timeoutMs: number;
}

// Runs a command in its own process group, saving stdout and stderr, and kills the whole group on timeout.
export function launch(bin: string, args: string[], { cwd, env, logDir, timeoutMs }: LaunchOptions): Promise<Launched> {
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    const stdoutLog = createWriteStream(join(logDir, "stdout.jsonl"));
    const stderrLog = createWriteStream(join(logDir, "stderr.log"));
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk;
      stdoutLog.write(chunk);
    });
    child.stderr.pipe(stderrLog);
    let timedOut = false;
    const stop = (signal: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, signal);
      } catch {}
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop("SIGTERM");
      setTimeout(() => stop("SIGKILL"), 10_000).unref();
    }, timeoutMs);
    let finished = false;
    const finish = (code: number | null, error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stdoutLog.end();
      stderrLog.end();
      done({ code, ...(error && { error }), stdout, timedOut, seconds: Math.round((Date.now() - started) / 1000) });
    };
    child.on("error", (error) => finish(null, error));
    child.on("close", (code) => finish(code));
  });
}

// First line of `<bin> --version`, or undefined when the binary is missing.
export function binaryVersion(bin: string): string | undefined {
  const run = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 15_000 });
  return run.status === 0 ? `${run.stdout}${run.stderr}`.trim().split("\n")[0] : undefined;
}

export const count = (into: Record<string, number>, name: string) => {
  into[name] = (into[name] ?? 0) + 1;
};
