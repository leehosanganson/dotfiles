import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const guide = [
  "Where to change Pi settings",
  "",
  "Pi preferences: /settings for common options; settings.json for startup defaults, tools, and packages.",
  "Model definitions: models.json. Model selection and cycling defaults: settings.json.",
  "Output style: outputStyle in settings.json selects a Markdown file in output-styles/.",
  "Footer: /powerline changes the footer; the powerline block in settings.json holds its options.",
  "Subagents: settings.json has a subagents block for agent, model, and effort policy.",
  "Decision provider: /so config or pi-system-one.json; /so status shows the current mode.",
  "Language servers: lsp.json. Web search and fetch: web-search.json.",
  "Session controls: /goal, /todos, /auto-continue, /todo-continue (not settings.json).",
  "",
  "User files live in ~/.pi/agent unless PI_CODING_AGENT_DIR is set.",
  "Pi merges trusted project .pi/settings.json for supported settings; extensions can have their own rules.",
  "Run /reload after editing settings.json. Output style Markdown edits apply on the next request.",
].join("\n");

export default function settingsGuide(pi: ExtensionAPI) {
  pi.registerCommand("settings-guide", {
    description: "Show where to configure Pi and its extensions (read-only)",
    handler: async (_args, ctx) => {
      if (ctx.hasUI) ctx.ui.notify(guide, "info");
    },
  });
}
