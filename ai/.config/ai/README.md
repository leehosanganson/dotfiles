# AI

This project contains vendor-neutral agent guidance and reusable skills. Skills, agents, prompts, and playbooks describe goals, decisions, constraints, and expected outcomes—not a particular model provider or agent runtime's command syntax, tool names, metadata schema, or filesystem layout. The exception is agent frontmatter `model` and `tools`, which use Claude Code values; Pi replaces them with `subagents.agentOverrides` in its `settings.json`.

## Portability

- Keep `AGENTS.md`, agent role instructions, skills, and autopilot playbooks runtime-agnostic. Refer to capabilities (for example, task tracking, repository inspection, or subagent dispatch) rather than hard-coded tool identifiers or vendor-specific prompt commands.
- Harness integrations belong in that harness's configuration package, outside this project. Put model assignments, permissions, agent metadata, tool mappings, commands, setup scripts, and adapters there; connect shared guidance through the runtime's supported resource-loading mechanism.
- Domain-specific skills may name the external platform they operate (such as GitHub or Kubernetes), but should describe the goal and select among available equivalent interfaces where possible. This does not make the shared prompt framework vendor-bound.
- Preserve upstream licenses and attribution as legal metadata; see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for material adapted from pstack. They are not agent instructions and are exempt from prompt portability checks.

## How the workflow is organized

Skills, playbooks, and principles are different by purpose, even when they are all packaged as Markdown guidance:

- **Skills are capabilities.** They answer “What can the agent do?” A skill has a clear trigger and a useful outcome, such as explaining code, reviewing a diff, or operating Kubernetes. Skills may include references or scripts that support that capability.
- **Playbooks are task workflows.** They answer “In what order should the agent handle this kind of request?” A playbook selects and sequences capabilities, decision points, handoffs, and verification for a task such as a bug fix or PR follow-up. Autopilot chooses the task playbook.
- **Principles are reusable decision capabilities.** They answer “What should remain true across different tasks?” Examples include safe concurrency and evidence-based verification. Each actionable principle is available as a `principle-*` skill so a playbook or delegated agent can consult it directly. Keep only universal policy and a lightweight index in Autopilot references.

Do not collapse these roles into one undifferentiated catalog. Keep one source of truth for each instruction and link to it where needed. The distinction is semantic, not merely directory-based: playbooks orchestrate, skills provide capabilities, and principles are reusable decision guidance.

## Development Workflow Concept

When naming a callable skill, use `/skill-name`. Identify a task workflow with the label `Playbook: name` so it is not mistaken for a skill. The slash marks a skill reference in shared prose; it does not promise a runtime command syntax.

1. Plan
2. Design
3. Build
4. Test
5. Deploy
6. Maintain

### 1. Plan

Learn the code first with `/how` (explain how code works), `/why` (find why code was built), and `/teach` (explain work simply, or walk through a diff). For a large or unattended job, use `/figure-it-out` to design a custom playbook. Multi-phase and multi-PR work keeps a committed plan file (`Playbook: multi-phase-plan`) and a local decision trail (`/show-me-your-work`), so a later session in any harness can resume from disk. A scheduled `Playbook: supervisor-check` reopens those runs between sessions and advances only authorized steps, and `/catch-up` gets you back into an old thread: it checks the work is still needed, then drops it or rebases it and tells you what waits on you.

### 2. Design

Use `/design-to-ticket` to explore a feature together, compare visual alternatives and file a ticket in the chosen tracker as soon as you agree on the idea. Refine the same ticket later.

For a feature, first use `/product-design` to decide what is worth building and in what form, with `/design-mockup` for the pictures and the film that show the result before the work starts, then `/frontend-design` for the user journeys and screens; the journeys later prove that the feature works. Use `/architect` to sketch types and boundaries, `/arena` to compare alternatives, and `/interrogate` to examine the proposed change for gaps.

### 3. Build

Use `/tdd` to write a failing test and fix the defect, then `/language-best-practices` for language-specific checks. Clean up the diff with `/deslop` and `/no-comments` where needed.

### 4. Test

Use `/create-verification-skill` when repeatable real-application checks are needed, and `/delegate` for independent parallel work when appropriate. Assess downstream impact with `/blast-radius`; use `/benchmark-checklist` for performance measurements. Use `/interrogate` to look for gaps and `/code-review` (its skeptical mode) for a critical review of the change.

### 5. Deploy

Use `/make-pr-easy-to-review` to prepare a reviewer-friendly PR, `/babysit` to track an existing PR, `/fix-merge-conflicts` to resolve conflicts, `/get-pr-comments` to gather review feedback, and `/fix-ci` to resolve safe, in-scope CI failures.

### 6. Maintain

rely on external systems to trigger tasks to follow through 1-5

## Autopilot

The `skills/autopilot/` directory contains the router, task playbooks, lifecycle-stage skills, and working-principle index. Autopilot identifies the task and current lifecycle stage, selects the relevant task playbook, and invokes capability skills as needed. Keep the main session focused on user decisions, task tracking, and coordination.

The lifecycle stage skills are `/stage-plan`, `/stage-design`, `/stage-build`, `/stage-test`, and `/stage-deploy`. Stage guidance complements task playbooks; it does not replace them or require every task to pass through every stage. See [`skills/autopilot/SKILL.md`](skills/autopilot/SKILL.md) for stage routing.

Use `/autopilot` to activate Autopilot. Follow its matching playbook and relevant principles. Routing authorizes only the requested task; sustained autonomy and gated actions require explicit authorization under the applicable workflow.

## Current inventory

The inventory below lists shared invokable skills by capability area, then Autopilot task playbooks and principle skills. Use `/skill-name` for a callable skill and label a workflow `Playbook: name`. The inventory reflects repository files and should be updated when they change.

### Skills

- **Workflow and understanding:** `/autopilot`, `/plan`, `/stage-plan`, `/stage-design`, `/stage-build`, `/stage-test`, `/stage-deploy`, `/project-context`, `/how`, `/why`, `/teach`, `/catch-up`, `/figure-it-out`, `/show-me-your-work`, `/delegate`, `/self-improvement`.
- **Design, build, and verification:** `/design-to-ticket`, `/product-design`, `/design-mockup`, `/architect`, `/arena`, `/council`, `/interrogate`, `/sdlc-readiness`, `/compliance-checklist`, `/tdd`, `/language-best-practices`, `/deslop`, `/no-comments`, `/create-verification-skill`, `/blast-radius`, `/benchmark-checklist`.
- **Review and delivery:** `/code-review`, `/fix-issues`, `/make-pr-easy-to-review`, `/raise-pr`, `/babysit`, `/get-pr-comments`, `/fix-merge-conflicts`, `/fix-ci`, `/github-ops`.
- **Domain and content:** `/frontend-design`, `/journey-storyboard`, `/blog-topic-search`, `/content-writer`, `/remember`, `/documentation`, `/ask-me-anything`, `/write-notes`, `/write-report`, `/research`, `/subscription-usage`, `/diagnose-issues`, `/gitops-ops`, `/kubernetes-ops`, `/nixos-ops`.
- **Principles:** `/principle` index plus 26 focused skills listed below.
- **Skill authoring:** `/create-skill`.

### Autopilot task playbooks

- **Playbooks:** `Playbook: autopilot`, `Playbook: autonomous-run`, `Playbook: bug-fix`, `Playbook: eval`, `Playbook: feature-work`, `Playbook: hillclimb`, `Playbook: multi-phase-plan`, `Playbook: pause-safely`, `Playbook: performance`, `Playbook: prototype`, `Playbook: refactoring`, `Playbook: session-pickup`, `Playbook: supervisor-check`, `Playbook: visual-parity`, `Playbook: worktree-cleanup`.
- **Skills:** `/babysit`, `/delegate`, `/diagnose-issues`, `/plan`, `/project-context`, `/raise-pr`, `/research`.

### Autopilot lifecycle stage skills

`Plan`, `Design`, `Build`, `Test`, and `Deploy` each have a discoverable skill: `/stage-plan`, `/stage-design`, `/stage-build`, `/stage-test`, and `/stage-deploy`. `Maintain` is intentionally deferred.

### Principle skills

`/principle-attack-the-premise`, `/principle-build-the-lever`, `/principle-context-boundaries`, `/principle-encode-corrections`, `/principle-explain-the-number`, `/principle-foundational-thinking`, `/principle-makefile-first`, `/principle-make-operations-idempotent`, `/principle-migrate-callers-then-delete-legacy-apis`, `/principle-minimize-reader-load`, `/principle-model-the-domain`, `/principle-outcome-oriented-execution`, `/principle-prove-it-works`, `/principle-python-execution`, `/principle-read-before-writing`, `/principle-redesign-from-first-principles`, `/principle-safe-concurrency`, `/principle-scoped-attempts`, `/principle-sequence-verifiable-units`, `/principle-simplicity-first`, `/principle-surgical-changes`, `/principle-surface-conflicts`, `/principle-temp-files`, `/principle-test-behavior`, `/principle-type-and-boundary-discipline`, `/principle-web-search`.

## Principles

Each focused principle is an independently discoverable `/principle-*` skill, so task playbooks and delegated agents can load the guidance relevant to their own scope. Autopilot keeps universal router policy and a lightweight index in `skills/autopilot/references/principles/AGENTS.md`; that index points to canonical principle skill files and does not duplicate their full content. The optional `/principle` index skill explains how to consult that index. Do not load every principle automatically. The applicable playbook or task brief should identify only the principles that materially affect the work.

## Maintaining skills

Keep skill triggers specific, include meaningful exclusions and safety boundaries, and make steps actionable. Remove non-directive filler. Keep `SKILL.md` concise; put detailed guides or scripts in referenced resources only when they support a real capability. Preserve vendor neutrality in shared guidance and place runtime adapters in runtime-specific configuration.
