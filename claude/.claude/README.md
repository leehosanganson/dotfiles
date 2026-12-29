# Claude Code adapters

Runtime-specific wiring for the shared stack in `ai/.config/ai`. Shared skills stay vendor-neutral; anything that names Claude Code features lives here.

## Langfuse tracing

The `langfuse-observability` plugin (declared in `settings.json`) sends each turn to the self-hosted Langfuse Agent Evals project. It reads [`langfuse.json`](langfuse.json) from the Claude config directory, which names the sops-nix secret files `langfuse-public-key` and `langfuse-secret-key` instead of holding the keys, so tracing needs no shell environment variables and no `/plugin configure`. The file also sets the trace name template (repository, branch, harness) and turns image capture off, because media uploads use presigned URLs to the cluster-internal Garage endpoint, which clients cannot reach. Plain `LANGFUSE_*` and `CC_LANGFUSE_*` environment variables still override the file for one run. Hook errors, including unreadable key files, go to `~/.claude/state/langfuse_hook.log`. The marketplace points at the `leehosanganson/claude-observability-plugin` fork, pinned to a commit, for the trace name template, the `langfuse.json` support, and generation inputs without the full conversation, which used 17 GB of RAM on a 2 GB session ([upstream PR](https://github.com/langfuse/claude-observability-plugin/pull/126)). Return to `langfuse/Claude-Observability-Plugin` once that PR, `langfuse.json` key file support, and an equivalent memory fix are released.

## Output styles

`output-styles/eli5.md` is the Claude Code copy of the shared `ai/.config/ai/output-styles/eli5.md`, selected by `outputStyle` in `settings.json`. It adds Claude frontmatter (`keep-coding-instructions: true`, so the style is appended like Pi's instead of replacing the coding prompt), which the shared file cannot carry because Pi injects it verbatim. Keep the body in sync with the shared file. Switch styles with `/config`.

## Language servers

Code intelligence plugins give Claude Code the LSP tool (definitions, references, symbols). `gopls-lsp` and `pyright-lsp` come from the official marketplace. `nixd-lsp` and `yaml-lsp` have no official plugin, so `claude/marketplace` declares them as a local marketplace. The plugins only start servers; `gopls`, `pyright`, `nixd` and `yaml-language-server` are installed by `nix-config` (`modules/home/core/neovim.nix`).

## Supervisor check

`Playbook: supervisor-check` needs a wake mechanism. In Claude Code:

- **Local runs (plan files and trails on this machine):** in the session that owns the run, start a loop that repeats the check, for example `/loop 30m Follow Playbook: supervisor-check for docs/plans/<run>.md`. Omit the interval to let the session pace itself. The loop stops when the playbook says to stop the schedule, or when you stop it.
- **Runs whose plan and trail are pushed:** `/schedule` creates a cloud scheduled task with the same prompt. A cloud agent sees only what is pushed, so it cannot pick up local-only trails, and it inherits no local permissions. Nobody is watching a cloud tick, so only the playbook's gates and the run's recorded authorization stop it: start one only for a run whose merge gate and scope are written down.

Unattended `claude -p` from cron is not provided: headless runs cannot ask for approvals, so any gated step would silently fail rather than stop for you.

## Evals

`evals/` holds the Claude Code adapter for `Playbook: eval`; see `evals/README.md`.
