import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ExtensionAPI,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { registerSystemOneCommands, type SessionStore } from "./commands.ts";
import { createSessionConfig, invalidSettingsConfig } from "./config.ts";
import { installCorrections } from "./corrections.ts";
import { loadStoredConfig } from "./persistence.ts";
import { installAutomaticDecisionAdvice } from "./auto-advisor.ts";

export function systemOneSkillsDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "skills");
}

export function systemOnePromptsDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "prompts");
}

export default function piSystemOneExtension(pi: ExtensionAPI) {
  const configPath = join(getAgentDir(), "pi-system-one.json");
  const store: SessionStore = {};
  try {
    store.session = createSessionConfig(
      process.env,
      loadStoredConfig(configPath),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    store.session = invalidSettingsConfig(process.env);
    // Headless pi drops ui.notify; without stderr, judge calls would silently use the fallback config.
    pi.on("session_start", (_event, ctx) => {
      const text = `System One: ${message}. Ignoring saved settings and turning automatic advice off; fix them or run /so config.`;
      if (ctx.hasUI) ctx.ui.notify(text, "warning");
      else process.stderr.write(`system-one: ${text}\n`);
    });
  }

  const { applyProvider } = registerSystemOneCommands(pi, store, configPath);
  applyProvider();
  const getSession = () => store.session ?? createSessionConfig(process.env);
  installAutomaticDecisionAdvice(pi, getSession);
  store.cancelCorrections = installCorrections(pi, getSession);

  // Contribute the bundled `system-one` skill (use-case catalog) and the
  // `/judge` prompt shortcut so models can pull judging recipes on demand
  // without per-turn prompt tax.
  // Done at runtime (not via package.json `pi` manifest keys) so the
  // resources also load when this file is used directly (`pi -e ...`), and
  // with no `skills`/`prompts` keys in the manifest there is exactly one
  // registration.
  pi.on("resources_discover", () => ({
    skillPaths: [systemOneSkillsDir()],
    promptPaths: [systemOnePromptsDir()],
  }));
}
