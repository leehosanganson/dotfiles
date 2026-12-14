# Eval

**Trigger:** Deciding whether a change to a skill, playbook, agent definition, trigger description, or model assignment should be kept, from observed agent behavior rather than review alone.

The main agent owns the experiment design: preregister, blind, run, then synthesize. Scale the design to the decision, and spend model calls only where they can change it.

**Cost tiers.** Pick the lowest tier that can decide:

1. **Deterministic checks, always.** Run the stack's structural checks (references, frontmatter, router registration, links, vendor neutrality) and its offline tests on every change. They need no model calls.
2. **Live evals, before merging a behavior change.** Run them when a change alters what triggers a skill or playbook, how work is routed, a contributor contract, or the model ladder or role tiers. Skip them for wording, formatting, or structure fixes that tier 1 covers, and say so.
3. **Judge panels, only for subjective quality** that deterministic checks cannot decide.

**Blinding:**

- Nothing the candidate sees (directory, file, or prompt) names the experiment: avoid words such as eval, test, judge, experiment, rubric, score, compare, benchmark, candidate, or arena.
- The candidate prompt reads like an organic user request: the goal, not the meta. Do not ask the candidate which skills or principles it applied; grade that from what it actually read and did.
- Use project-shaped names a user might pick. Do not tell a candidate that other candidates exist.
- A judge knows it is judging but sees outputs only under sanitized labels, never model names. Comparing two variants, one judge scores both sets in one pass on one scale; for pairwise judging, swap the order across two passes, count flips as ties, and check whether winners are simply longer.

**Steps:**

1. **Preregister.** Before running, freeze the variant, the tasks, the deterministic checks, the exclusion rule, and the threshold for keeping the variant, and record them as the first `/show-me-your-work` rows. Pair the variant with an unmodified control arm on identical task and model cells. Add a negative-control task when the change could over-trigger or bloat unrelated work. For a multi-part change, run an ablation (minimal subset or leave-one-out) so dead clauses do not ride along. Write a rubric of three to six criteria only for subjective dimensions, and keep checks and rubric away from candidates.
2. **Set up sanitized environments.** Give each candidate its own working directory with the variant in place and the context an organic task would have, such as a project skeleton and the skills it would naturally load.
3. **Pilot once.** Run the baseline on one task to rule out ceiling or floor effects before scaling up.
4. **Run.** Use the runtime's eval adapter where one exists; adapters live in each runtime's configuration directory and document how they load the variant and the control. When an adapter can measure only the installed configuration, run the arms one after the other with nothing else changed, and report that limitation. Run at least two independent trials per cell when stochastic variance could flip the verdict, report the spread or the pass rate across all trials, and call gaps inside the noise inconclusive. Contributors that only dispatch, poll, or collect results run on the cheapest tier (`/delegate`).
5. **Grade deterministically first.** Score behavior from transcripts and outputs: which skills and files were actually loaded, which tools ran, and whether the task's own checks passed. Add one blinded judge, preferably from a different model family than the candidates (for example, a `--read-only` run through `/delegate-to-pi`), only when tier 3 applies.
6. **Verify adherence from transcripts, not self-report.** Confirm the treatment arm loaded the variant and the control arm never read sibling variants, other runs, or history that reveals the variant. Read only transcripts from this experiment's workspace. Report totals over all assigned runs before any slice that drops failures.
7. **Read every output yourself** and compare with the judge's verdict; disagreement means a biased judge or an ambiguous rubric. Synthesize.

**Boundary:** Evals spend model calls; stay within the cost tier the change needs and any budget the user set. Never weaken a check or relax the threshold after seeing results.

**Reply:** the variant, the cost tier and why, the preregistered checks and threshold, per-cell results with spread, the judge's verdict if run, your synthesis, and a recommendation to keep, trim, or reject the variant.
