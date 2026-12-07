---
name: figure-it-out
description: Design a bespoke, evidence-driven playbook for a large, unattended, unusually risky, or unmatched engineering job. Plan the work without executing it by default.
---

## When

Use when work phases, dependencies, or verification cannot be handled well by an existing playbook, especially unattended or multi-phase work.

## Strict

This skill designs a workflow; it does not authorize implementation, publication, deployment, or merging. Preserve approval gates and stopping conditions.

## Steps

1. Frame the run: goal, constraints, scope quantified in rough units and effort, rigor level (more gates for one-way doors and high blast radius), and the done predicate as a check that can pass or fail. A duration is not a done predicate.
2. Inspect repository context, owners, dependencies, mutable state, risks, and unknowns.
3. Design ordered phases: independently landable units, riskiest unknown first, verification harness and base measurement before the work it checks. Decide what fans out, with one owner per mutable file or branch, and where pause points fall.
4. Write the design as a plan file using `Playbook: multi-phase-plan`, and start the decision trail with `/show-me-your-work`. Commit the trail when the run is ambitious enough that a reviewer needs it.
5. Define the run loop for execution: each unit states a hypothesis, makes the smallest change, checks it against the predicate on the real artifact, and is kept or reverted, with one trail row per unit. Verdicts are `VERIFIED`, `NOT VERIFIED`, or `INCONCLUSIVE`; inconclusive is not a pass. Never relax the predicate to finish.
6. Reuse existing playbooks and skills; add steps only for genuine gaps.

## Asks You?

Ask only for missing decisions that materially affect risk, scope, or irreversible action.

## Output

The plan file path, the done predicate, rigor level and why, the trail path, gates, stopping conditions, and what remains unproven.

## Best Size

Large, cross-cutting, unattended, or unmatched work.

## Speed

Keep the plan only as detailed as needed to execute without rediscovery.

## Edge

If an established playbook fits, adapt it instead of duplicating it.
