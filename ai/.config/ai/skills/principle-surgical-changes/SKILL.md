---
name: principle-surgical-changes
description: Make the smallest change that meets the requested outcome by reviewing related code and precedent changes, matching repository conventions without unrelated edits.
---

## When

Editing an existing codebase, especially when nearby cleanup or refactoring is tempting.

## Strict

Preserve unrelated user changes and behavior. Do not silently expand scope.

## Steps

1. Identify files and behavior directly involved in acceptance criteria.
2. Review the related parts as a whole before editing: callers, sibling code paths that do the same job, shared helpers, and test setup that the change interacts with.
3. Find the closest precedent change in the repository's history, such as a merged commit or pull request that added a similar option or feature. Mirror its footprint: which files it touched, where its tests live, its naming, and its commit and pull request style.
4. Change only what is needed for the outcome. Edit documentation, manifests, configuration, and test-runner settings only when the precedent or the requirements call for it.
5. Separate adjacent improvements unless requested.
6. Inspect the final diff file by file and remove any edit that the requirements or the precedent do not justify.

## Asks You?

Ask before broadening scope or changing an adjacent public contract.

## Output

A focused diff that solves the requested problem and fits project conventions.

## Best Size

Any change to an existing repository.

## Speed

Prefer focused edits over cleanup sweeps.

## Edge

Necessary migrations may touch multiple callers; keep them tied to one explicit contract change. When no precedent exists, follow the nearest existing code and keep documentation changes to what a user needs to use the change. In a repository you do not own, a minimal footprint matters more, because every extra file is a review cost for the maintainers.
