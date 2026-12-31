# Task card and report

Use one fixed shape for every contributor brief and report. Cheap models follow a fixed template more reliably than prose, and a fixed report lets the coordinator compare runs and retries line by line.

## Task card

Fill every field; write `none` rather than dropping one. Point to files, plans, and trail rows by path. For review, require `/code-review` and supply the full task diff, requirement IDs, current revision and actual test logs. If read-only access blocks a relevant file, supply its complete safe contents. Never broaden access to private configuration or unrelated projects. If evidence cannot be shared safely, report the review incomplete.

```markdown
## Goal

<one sentence: the outcome this run works toward, then this task's part of it>

## Task

<the one change or question, in one or two sentences>

## Context

- Plan item: <plan path and item id, or none>
- Read first: <paths, and Playbook or /skill names to load>
- Prior attempts: <earlier reports and branches for this task, or none>
- Later directives: <instructions given after the first card, in order, or none>

## Scope

- May edit: <paths or globs; `none` for read-only work>
- Must not touch: <paths, branches, or systems>
- Permitted actions: <for example: run tests, commit locally; never push, publish, merge, or deploy unless listed>

## Done when

- <criterion>: <exact command and pass condition, or named scenario, or "inspection: <reason>">

## Report

Reply with these headings, each present, `none` when empty: `## Result` (done, partial, or blocked: reason), `## Changes`, `## Checks` (command or scenario → pass, fail, or inconclusive at <commit>), `## Not checked`, `## Choices made`, `## Risks`. Stop after reporting.
```

## Report

Contributors reply in exactly this shape, with each heading present:

```markdown
## Result

done | partial | blocked: <one-line reason>

## Changes

- <path>: <what changed>, or `none`

## Checks

- <command or scenario> → <pass | fail | inconclusive> at <commit or `uncommitted`>

## Not checked

- <criterion or risk not verified, and why>, or `none`

## Choices made

- <reversible choice made without asking, and why>, or `none`

## Risks

- <remaining risk>, or `none`
```

A report missing a heading, or claiming a criterion met with no matching line under Checks, is incomplete: the coordinator returns it rather than filling the gap from its own reasoning.
