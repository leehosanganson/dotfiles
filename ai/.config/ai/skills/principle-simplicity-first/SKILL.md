---
name: principle-simplicity-first
description: Prefer the smallest clear change that solves the actual problem; avoid speculative abstractions and single-use machinery.
---

## When

Choosing scope, abstractions, or implementation size for a task.

## Strict

Do not optimize for fewer lines at the expense of clarity or correctness. Keep required safeguards and user-requested scope.

## Steps

1. Identify the actual outcome and constraints.
2. Climb the smallest-change ladder and stop at the first rung that fully meets them:
   1. No code: existing behavior, configuration, or documentation already solves it.
   2. Delete or simplify: removing code or a special case solves it.
   3. Edit in place: change the existing code path.
   4. Reuse: call an existing helper, library, or pattern in the repository.
   5. Add local code: new code in the module that owns the behavior.
   6. Add an abstraction: only for complexity or a repeated need already observed, not anticipated.
3. Keep each decision in one place: when the same choice would be repeated across files, give it one source of truth and pass the result.
4. Remove unrelated changes from the proposed scope, and say which rung was chosen when it is not obvious.

## Asks You?

Ask only if the simplest safe path depends on a genuine product decision.

## Output

A minimal, understandable solution matched to the actual need.

## Best Size

All implementation and design decisions.

## Speed

Avoid speculative scaffolding and one-use generalization.

## Edge

A short patch is not automatically simplest if it hides complexity or weakens safety.
