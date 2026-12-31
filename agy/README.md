# Antigravity CLI

Run `stow agy` from the dotfiles checkout to link shared instructions, skills and the global `Stop` hook. Use Node.js 24 and authenticate with `agy`. Keep credentials and workspace trust settings outside Git.

The hook sends the latest prompt and answer (up to 64,000 characters each), model, usage, repository, branch and session ID to the self-hosted Langfuse project over OpenTelemetry. It does not upload transcript files, images or separate tool results. Direct and delegated turns use the same hook. Use `LANGFUSE_TRACING_ENABLED=false agy` to disable tracing for a session, or set the same variable before running `run-agy.mjs`.

`.gemini/config/langfuse.json` references the same sops-nix key files as Claude and Pi. The [Gemini Neon API rates](https://ai.google.dev/gemini-api/docs/pricing#gemini-4-neon) estimate USD cost, not subscription charges or quota. Update `neonUsdPerMillion` when prices change. Other models use Langfuse's own pricing when available.

Run `node --test ai/.config/ai/tests/agy-langfuse.test.mjs` for offline checks. To verify delivery, send a non-sensitive prompt and check for one generation named by repository, branch and `agy` in Langfuse.
