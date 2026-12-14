---
name: council
description: >-
  Score a work product from 1 to 10 with a council of independent evaluators who
  play its target users or stakeholders, each giving reasons, and improve it
  round by round until the council agrees it meets the user's criteria. Use when
  the user wants something improved or judged against stated criteria from the
  audience's point of view. Don't use to choose between alternative designs (use
  /arena), to find bugs in a code change (use /code-review), or to pass or fail a
  delegated task.
---

## When

Use when the user wants a draft, document, design, plan, interface, or code change improved against criteria they listed, or wants it scored from the point of view of the people it serves. Also use for a single scoring round when the user asks only for scores. Do not use to pick between two or more candidates (`/arena`), to review a diff for defects (`/code-review`), to grade model or skill behavior (`Playbook: eval`), or when a deterministic check can decide the criterion on its own; run that check instead and keep the council for judgment calls.

## Strict

- Each evaluator runs as a fresh subagent with its own context. It may run and use the product but must not edit the artifact, its source, or shared data, and must use a local, preview, or test environment rather than production or real accounts. It never sees other evaluators' scores, earlier rounds' scores, the author's identity, or the improver's reasoning. Never claim independent evaluators ran if they did not.
- Every evaluator gets the same artifact, the same criteria, and the same scale. Keep the panel and the criteria fixed across rounds so scores stay comparable; change either only with the user's approval and say that earlier rounds are no longer comparable.
- Every score is an integer from 1 to 10 and comes with a reason that cites specific parts of the artifact. Discard and rerun a score without a cited reason.
- Do not soften, average away, or override an evaluator's score. The improver changes the artifact, never the scores.
- Improve only toward the user's criteria and the evaluators' cited reasons. Do not remove required content or the user's own voice or facts to please a persona, and do not invent facts, results, or quotes.
- Evaluation does not authorize publishing, committing, merging, or sending the artifact.

## Steps

1. **Fix the target.** Identify the artifact, the user's criteria, and the agreement bar. Default bar: every evaluator scores every criterion 8 or higher. There is no fixed round cap; decide after each round whether another round is worth it (step 7).
2. **Seat the panel.** Unless the user names evaluators, pick 3 to 5 personas from the artifact's real audience and stakeholders, for example the intended reader, a decision maker who approves it, a skeptical expert, and someone who must use or maintain the result. Give each a one-line profile: who they are, what they need, and what makes them reject things. Cover distinct interests; do not seat near-duplicates.
3. **Prepare real use.** Evaluators judge the product the way the persona meets it, not only its source. Before the round, make it usable: start the app, preview, or CLI and note how to reach it (URL, command, test account, sample data), and list 2 to 4 realistic tasks each persona would try. For a web or desktop interface, evaluators drive it with a browser automation tool (for example Playwright), take screenshots at the sizes their persona uses, and look at them; for a CLI or API, they run the real commands or requests; for a document or post, they read the rendered form on the target surface where possible. Fall back to reading source or text only when the product cannot be run, and say so.
4. **Brief each evaluator.** Send the full artifact or how to reach the running product under a neutral label, the persona's tasks, the persona profile, the criteria, and this scale: 1–3 unusable for this persona, 4–6 serious gaps, 7 acceptable with clear flaws, 8 good, 9 strong, 10 nothing meaningful to improve. Ask for, per criterion, a score, a reason with cited evidence (quoted text, the steps taken, and screenshots or command output from real use), and the single change that would raise it most; then an overall score and the one blocking issue, if any.
5. **Run the round.** Dispatch all evaluators in parallel when the runtime allows; otherwise run them one at a time in separate contexts.
6. **Tally.** Build a table of persona × criterion scores. Mark each score below the bar, and note where evaluators disagree by 3 or more points on the same criterion.
7. **Check agreement.** If every score meets the bar, stop and report. Otherwise decide whether another round is worth it: continue while scores are still rising and the blockers have concrete fixes; stop and report the plateau with the remaining blockers when scores stall, the remaining gaps need the user's information or decision, or further changes would trade one criterion against another.
8. **Improve.** Revise the artifact to address the lowest scores first, using the evaluators' cited reasons and suggested changes. When personas want opposite things, prefer the user's stated criteria and record the trade-off. Keep a short change log per round.
9. **Re-score.** Return to step 3 (restart the product if it changed), then run fresh evaluator instances with the revised artifact and the same panel, criteria, and scale. Watch for regressions: a criterion that drops by 2 or more points needs attention in the next revision.

## Asks You?

Ask before starting if the artifact or the criteria are missing, or if the audience is so unclear that the panel would be guesswork. State the chosen panel, tasks, and bar in one line and proceed without waiting unless the user asked to approve the panel. Ask again when personas want opposite things and the user's criteria do not decide which wins, or when the plateau blockers need information or a decision only the user has.

## Output

- The panel: each persona's one-line profile.
- A score table per round, persona × criterion, with the overall score per persona.
- Each evaluator's reasons for the final round, quoted or tightly summarized, including any remaining blocker.
- The change log for each round.
- For real use: the tasks each persona tried and the key screenshots or command output behind low scores.
- The result: agreed (every score at or above the bar) or stopped (plateau or a needed user decision), with the reason for stopping, the open trade-offs, and blockers.
- The improved artifact, or its location.

## Best Size

One artifact, 2 to 6 criteria, and 3 to 5 evaluators. Split a large artifact into parts that can be judged on their own, or score only the parts the criteria cover. For a single-reader artifact, one persona plus one skeptic is enough.

## Speed

Keep briefs short and identical apart from the persona. Run evaluators in parallel. Start the product once per round and share its address; give each evaluator its own browser session or workspace. Send the whole artifact, not a summary, but only the parts the criteria cover when it is large. Stop at the bar; do not chase 10s. Use cheaper evaluator models when the runtime allows, but keep the same model for every evaluator and every round.

## Edge

- **Scores bunch at 7 to 8 with vague reasons:** the evaluators are being polite. Rerun the round with an explicit request to name the weakest part and what this persona would reject.
- **One persona can never be satisfied without breaking another criterion:** stop improving for that criterion, report the conflict, and ask the user which side wins.
- **The artifact gets longer each round:** check whether scores rose because of length rather than quality; cut padding before the next round.
- **No subagents available:** say so, run each persona in a separate session or pass with no shared notes, and label the result as not independent.
- **The product cannot be run or reached** (missing secrets, no display, a paid service): score from source, text, or existing screenshots, label those scores as not from real use, and tell the user what would allow real use.
- **Evaluators share state** (one database, one logged-in account): give each its own test account or reset data between evaluators so one evaluator's actions do not change what another sees.
- **The user changes criteria mid-run:** treat earlier scores as history only and start a new comparison from the next round.
