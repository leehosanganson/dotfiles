# Claude Code eval adapter

`skill-trigger.mjs` is the Claude Code adapter for the shared `Playbook: eval`. It runs organic prompts from `cases.json` headless, then grades which skills each session invoked from the `stream-json` transcript.

```bash
node skill-trigger.mjs cases.json --label control          # live: spends model calls
node skill-trigger.mjs cases.json --only resume --dry-run  # prints commands only
node --test skill-trigger.test.mjs                         # offline, no model calls
```

Each run uses a fresh temporary directory (with the case's `files` planted), plan permission mode, no session persistence, and a spending cap (`--budget-usd`, default 0.50). Trials default to two. A run that crashes, exits non-zero, hits its cap, or never reports success is counted as invalid, never as a pass, and the command then exits 3.

Cases take `prompt`, and any of `expect` (all must fire), `expectAny` (at least one must fire), `forbid` (none may fire), and `files`. Keep prompts organic: never name the experiment or the skill under test.

**Limitation:** the adapter measures the skills installed in the user's Claude Code configuration; it cannot load a variant side by side. For a control arm, run the cases with `--label control`, install the variant, then run the same cases, trials, and model with `--label variant`, and compare the two JSON summaries. Runs share the user's live settings, so keep other configuration unchanged between the arms.
