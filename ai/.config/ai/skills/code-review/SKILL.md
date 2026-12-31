---
name: code-review
description: >-
  Review changed code files and record actionable findings in the active coding
  agent's task or todo feature when available. Use after implementation when the
  user requests a code review, a harsh or skeptical review, or review findings
  for follow-up. Do not use to
  implement fixes, review unchanged code, or discuss code without a change set;
  use fix-issues to resolve recorded findings.
---

## When

Use for review of a specific change set.

## Strict

Review every changed file in scope and record actionable findings in the active task-tracking feature when available.

## Steps

- For unresolved high-risk changes, the main agent applies `/delegate-to-antigravity` under its permission and task limits. This does not replace required reviews.
- Summarize the change and its behavioral impact.
- Check correctness, necessity, readability, scope, and repository conventions. Read the relevant README, contribution guidance, and other project documentation.
- When the issue has a mock-up, look at drawing and result side by side. Report a difference that nobody explained, a size in the issue's table that no test measures, a color or size typed directly where the project has a token, and a copy of a shared component.
- When the change comes from an issue or a written requirement, compare each requirement with its proof and its test. Report a requirement that is missing, a proof that does not show it, and a test that was weakened or removed without a changed requirement. For a visible change, look at the pictures and films, and compare them with the mock-up.
- Focus on changed files and the user's review priorities. Report findings with enough context to fix them; do not silently broaden the requested scope.
- Include each finding's actionable location, severity, and enough context to fix it in its task. Do not clear or modify unrelated tasks.
- If no task feature is available, use the repository's established issue tracker or documented review convention. Do not invent an arbitrary file or artifact; report findings in the response if there is no suitable tracker.

### Skeptical review

Use when the user asks for a harsh, skeptical, or critical review, or a consequential change needs an independent structural critique.

1. Read the complete diff, its contract, callers, and relevant tests. If there is no change, report that there is no review target.
2. Look for correctness defects, needless abstractions, complexity, duplication, weak boundaries, missing tests, and behavior drift.
3. Verify each finding against context, distinguish defects from taste, and name a minimal remedy.
4. Rank findings by severity and impact, with location, evidence, and fix direction. State clearly when no actionable issue is found.

## Asks You?

Ask only if missing requirements prevent a fair review.

## Output

Report verified findings and any gaps in coverage. Do not implement fixes.

## Best Size

One scoped change set.

## Speed

Be demanding, not verbose. Avoid duplicate reviews.

## Edge

Do not invent concerns to sound harsh.
