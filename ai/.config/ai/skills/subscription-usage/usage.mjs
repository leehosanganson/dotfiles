import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
const now = Date.now() / 1000;
const maxAge = 10 * 60; // Two missed five-minute dashboard updates.

function snapshot(entry) {
  const { fetched_at, usage, error } = entry ?? {};
  if (!Number.isFinite(fetched_at) || !Array.isArray(usage?.windows) || !usage.windows.length) {
    return { status: "unavailable" };
  }
  const stale = error || fetched_at > now || now - fetched_at >= maxAge;
  return { status: stale ? "stale" : "current", fetched_at, usage };
}

let entries;
try {
  const data = readFileSync(join(root, "usage-tv", "state.json"), "utf8");
  entries = JSON.parse(data)?.entries;
} catch {
  // Do not echo parse errors: they may include raw state.
}
if (!entries || typeof entries !== "object" || Array.isArray(entries) || !Object.keys(entries).length) {
  console.error("No readable usage-tv snapshot. Check the usage-tv timer and state directory.");
  process.exit(1);
}

const providers = Object.entries(entries).map(([name, entry]) => [name, snapshot(entry)]);
console.log(JSON.stringify({ entries: Object.fromEntries(providers) }));
