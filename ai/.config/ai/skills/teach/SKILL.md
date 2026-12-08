---
name: teach
description: Explain a technical concept, code path, or completed change in simple language tailored to the user's familiarity, including interactive walkthroughs of current branch changes or a specific diff. Not for implementing, reviewing, or fixing changes.
---

## When

Use to explain code or work simply, or to walk the user through current branch changes or a specific diff. Use `/how` for source-grounded architecture and `/why` for historical rationale.

## Strict

Be accurate before simplifying. Do not hide caveats or present assumptions as facts. Do not modify code.

## Steps

1. Identify the audience and topic from context.
2. Gather enough source or diff evidence to avoid misleading simplification.
3. Explain one idea at a time in plain language, using analogies only when useful.
4. Define necessary technical terms and summarize user or maintainer impact.

### Change walkthrough

When the user wants to understand current branch changes or specific files, commits, or hunks:

1. State the scope: the branch changes or the requested target. If there are no relevant changes, say so and ask what they meant.
2. Read the diff, then nearby source and directly relevant tests or documentation; do not expand into unrelated areas.
3. Start with a short map of the change, then cover one coherent piece at a time: its purpose, its behavior, and design rationale when the code or context supports it. Label inferred intent as inference.
4. Pause after each piece for questions or a request to continue, check understanding lightly, and adapt depth to the user's responses.
5. Stay read-only: do not edit, review for defects, or fix. If the user asks for that, say it is a different task and let them choose.
6. Finish with a recap of the main changes and any open questions.

## Asks You?

Ask about familiarity only if it materially changes the explanation.

## Output

A short, clear explanation with key caveats.

## Best Size

One concept, subsystem, or change.

## Speed

Prefer concise chunks over a tutorial unless requested.

## Edge

If the user asks for implementation, route to the applicable engineering workflow.
