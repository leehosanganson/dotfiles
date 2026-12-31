---
name: stage-test
description: >-
  Guide the main agent through the Test stage: verify intended behavior and
  assess material regressions. Not for implementing fixes or reporting unrun
  checks as passing.
---

## When

Use when the main agent is performing the Test stage or a workflow explicitly routes verification work.

## Strict

The main agent owns the stage and its coordination. Load and follow the relevant task playbook and capability/principle skills. Do not fabricate test output, benchmark results, or review. Do not run expensive or destructive integration tests without authorization and safeguards.

## Steps

1. Start from the task's acceptance criteria. Invoke `/principle-prove-it-works` to exercise behavior on the real application or system. Use a lower-fidelity surface only when the real one is unavailable, and say so in the report.
   For a feature with user journeys, run them on the real system without mocked answers for the feature's own parts, and compare the result with the feature brief. A journey that passes only against mocks is `NOT VERIFIED`.
   Map each written requirement to an automated test that stays in the project, and see that it fails without the change. Prefer an end-to-end test for what a person does. Name every requirement without such a test and say why. A test of an earlier requirement may be weakened or removed only when that requirement changed; name the change.
2. Run focused tests first, then relevant project checks and integration coverage, each in the place that **Where checks run** gives. Invoke `/principle-test-behavior` so tests cover contracts. Invoke `/create-verification-skill` when behavior needs repeated real-surface checks that cannot practically be run once by hand; skip it for one-time checks.
3. Invoke `/blast-radius` when the change has downstream callers or external contracts; skip it for internal changes with no callers. Invoke `/benchmark-checklist` for every performance-relevant change before reporting a measurement; skip it for other changes.
4. Invoke `/code-review` on every non-trivial change. Also invoke `/interrogate` for high-risk changes touching authentication, data, concurrency, or external contracts. Skip `/code-review` only for documentation-only or configuration-only changes. Do not fan out parallel contributors during stage work; perform optional independent checks sequentially and report any limitation. This does not replace or prohibit Autopilot's required separate, read-only `evaluator` review after tests and before publication or completion. Supply the complete task diff, acceptance criteria, and actual verification evidence; require relevant file reads and an explicit final `success`, `failed`, or `incomplete` verdict. If the required evaluator is unavailable, report a blocker; the main agent cannot substitute its own review. Do not repeat a review prompt without a distinct question, except for required re-review after fixes.
5. Report actual commands, outcomes, and unavailable or inconclusive checks. Resolve actionable failures in Build, then proceed to Deploy only when acceptance evidence is adequate.

### Where checks run

Keep the local machine light when the project's CI already runs a check on pull requests.

- **Locally:** the tests of the changed code, a build, a type check, and the quick lint. For changed behavior, run relevant unit tests and a scoped end-to-end check locally, including affected executable user journeys where available. Exercise the integrated result, not only mocks. If the environment prevents it, name the missing check and require equivalent evidence before calling it verified. Run a heavy suite locally only when CI does not run it, CI is unavailable, or a failure must be reproduced; then run just the failing part.
- **On CI:** the full applicable suites, including browser, container and behavior-driven journey tests, and other platforms. This does not replace the focused local checks. When publication is authorized, push the scoped change after the local checks pass and open the PR as a draft, so CI runs early. Without that authorization, do not push; run what is needed locally.
- **Confirm coverage.** Read the workflow before relying on it: a suite that is skipped, filtered by path, or allowed to fail is not covered. Suggest moving a heavy check that runs only locally into CI.
- **Evidence.** A finished, passing CI run for the exact head counts as verification. A pending, skipped, or missing run does not. Continue independent work while it runs.

### Verdict rules

- **Checks are pass/fail.** Each acceptance criterion maps to a command and its pass condition, a named scenario on the real surface, or an explicit reason it can only be judged by inspection (for example, visual output, which then needs `visual-reviewer` or user review). Verdicts are `VERIFIED`, `NOT VERIFIED`, or `INCONCLUSIVE`; inconclusive is not a pass.
- **Evidence belongs to one head.** Record the commit each check ran against. Evidence from another head is stale and must be rerun, except a local check whose inputs the new head did not change. This exception never relaxes `/stage-deploy`'s exact-head gates.
- **What blocks.** Block on a failing check at the current head, a violated acceptance criterion or task constraint, a bug a user would hit, documentation the change made wrong, a security or safety defect, a breached authorization or approval gate, or an unresolved blocking finding from a required review. Report a problem the base already has in one line and do not block on it unless the change copies it or newly reaches it. Put style preferences and other improvements that break none of these in follow-ups.
- **Verify once.** Run full verification once, at the code-ready head. After a rebase, conflict resolution, or minor fix, run one focused re-check of what changed at the new head. A wording-only change needs only formatting and link checks. New behavior, a redesign, or a large new diff needs full verification again. This limits extra verification passes; it does not waive the required evaluator re-review after fixes.

### Capability routing

Invoke `/create-verification-skill` for repeated real-surface checks, `/blast-radius` for downstream or contract risk, and `/benchmark-checklist` for performance measurement. Perform optional independent checks sequentially rather than dispatching child workers; Autopilot's required independent evaluator takes precedence. Invoke `/code-review` for each non-trivial review and `/interrogate` for high-risk changes. Run each review once, even though both appear in this list, unless fixes require re-review.

### Exit evidence

Acceptance criteria are verified on the strongest practical surface, relevant checks pass, and limitations are explicit. A compile or unit test alone is not presented as proof of end-to-end behavior when the change requires a real app check.

## Asks You?

Ask the user before expensive or destructive tests lacking authorization or safeguards, or when acceptance criteria are materially ambiguous. Otherwise test against available evidence and report limitations.

## Output

Report acceptance criteria with actual verification evidence and the head it ran against, checks and outcomes, review findings if applicable, and remaining limitations. End with a **Not checked** line naming what was skipped, unavailable, inconclusive, or verified only on a lower-fidelity surface, and why; write `Not checked: none` only when that is true. Carry actionable failures back to Build; carry verified evidence forward to Deploy.

## Best Size

Use to verify one assigned change or coherent task against its acceptance criteria.

## Speed

Run focused tests first. The main agent performs bounded optional checks sequentially and does not delegate a whole stage. Preserve required independent evaluator review and re-review after fixes; avoid other repeated reviews.

## Edge

If the real application/system is unavailable, use the strongest available lower-fidelity surface and state the limitation. Do not advance to Deploy with inadequate acceptance evidence.
