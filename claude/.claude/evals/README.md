# Claude Code eval adapter

`skill-trigger.mjs` is the Claude Code adapter for the shared `Playbook: eval`. It runs organic prompts from `cases.json` headless, then grades which skills each session invoked from the `stream-json` transcript.

```bash
node skill-trigger.mjs cases.json --stack ~/old/ai/.config/ai --instructions ~/.claude/CLAUDE.md --max-actions 6 --label control
node skill-trigger.mjs cases.json --stack ~/new/ai/.config/ai --instructions ~/.claude/CLAUDE.md --max-actions 6 --label variant
node skill-trigger.mjs cases.json --only resume --dry-run  # prints commands only
node --test skill-trigger.test.mjs                         # offline, no model calls
```

Each run uses a fresh temporary directory (with the case's `files` planted), default permission mode with file-editing tools disallowed (headless runs deny any other tool that needs approval; plan mode is avoided because it skews routing and writes plan files to the user's config directory), no session persistence, and a spending cap (`--budget-usd`, default 0.50). Trials default to two. A run that crashes, exits non-zero, hits its cap, or never reports success is counted as invalid, never as a pass, and the command then exits 3.

Cases take `prompt`, and any of `expect`, `expectAny`, `forbid`, `files`, `git` (`branch`, `commitChanges`, `message`), and `changes` (files written after the branch is created). `expect` means all must fire, `expectAny` at least one, `forbid` none. Keep prompts organic: never name the experiment or the skill under test.

**Side-by-side arms.** `--stack <dir>` links only that stack's skills (directories with `SKILL.md`) and `agents` into the run's `.claude/` and passes `--setting-sources project`, so the user's installed skills and settings are not loaded. Check out the control stack at its commit (for example a detached worktree) and run both arms with identical cases, model, and flags. `--instructions <file>` writes the file's contents (symlinks dereferenced) as the run's `CLAUDE.md`; without it, routing that depends on user instructions (such as an entry-point skill) will not fire.

**Early stop.** `--max-actions N` (default 3; 0 disables) stops a run at the first skill not listed in `--routers` (default `autopilot`) or after N tool uses, and grades within that window. Each trial records the skills and tools it used, so a case that routes nowhere can be told apart from one that answered directly or searched.

**Known floors.** `fanout` routes to no skill in either arm: for a search over many small files the model searches directly, which `/delegate` itself recommends for one bounded task. Treat it as non-discriminating. `multi-pr-plan` is answered directly as a question in both arms.

Child runs drop only the coordinating session's variables; authentication and provider variables pass through.

## Evaluation harness adapter

`claude.eval-adapter.mts` connects Claude Code to the shared evaluation harness in `ai/.config/ai/evaluation` (tiered coding tasks scored in Langfuse). It runs one prompt with `claude -p` and `stream-json` output, then reads subagent launches, skills, usage, and `total_cost_usd` from the stream. Run it with `node cli.ts run --runtime claude` from that folder; `node --test claude.eval-adapter.test.mts` checks it offline.
