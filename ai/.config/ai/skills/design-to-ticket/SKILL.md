---
name: design-to-ticket
description: >-
  Design a feature with the user and file a ticket once the idea is agreed.
  Use for collaborative product discovery that ends in an issue or work item,
  with honest alternatives and visual mock-ups. Not for brainstorming alone,
  filing an already written ticket, or implementing the feature.
---

## When

Use when the user wants a product partner to take an idea from "would this help?" to a tracked decision. Use `/product-design` for discovery without filing, or `/design-mockup` for pictures alone.

## Strict

- Use the design parts of the supporting skills only. This workflow owns when and where to file. No production changes, clickable prototypes, or separate publication of design files by default.
- Give every option a fair case. Never pad the comparison with a weak alternative or a cosmetic variation. Recommend doing nothing if the existing solution wins.
- File only when the user requested filing, agrees on the idea, and the destination is clear. Respect project permissions, draft-only requests and cancellation. Approval of a picture alone is not agreement to pursue the feature.

## Steps

1. **Find the problem.** Ask for the last time someone hit it if that is unclear. Check the current flow, workarounds and related tickets. Reflect back who struggles, what they do now and what would count as improvement. Separate evidence from assumptions.
2. **Test the idea.** Use `/product-design` to challenge the weakest assumption. What would make this not worth building? Compare the expected benefit with the effort, ongoing cost and new friction. If evidence is thin, suggest a small experiment and say what result would change your advice.
3. **Show real choices.** Aim for two or three different ways to do the same job. Use `/design-mockup` to create and inspect an image for each with the same realistic sample data. Show them together, with a short animation when timing or movement matters. Use OpenPencil for editable `.fig` sources when useful. For a nonvisual feature, show comparable examples of inputs and results.
4. **Make a case for each.** Say who would prefer it, what they give up and under what conditions you would choose it over the others. Recommend one and explain why. Ask what feels right or wrong. Revise the affected visuals and compare again if needed. Agree on the smallest worthwhile outcome, not every screen detail.
5. **File on agreement.** Resolve the tracker and project from the conversation and project guidance. Name the destination and make the filing intent clear when presenting the choice. Check for duplicates and required fields. Prepare the short ticket below and show it alongside the recommendation when the tracker requires a preview. Use `/github-ops` for GitHub Issues or the project's available integration for Factory or another tracker.
6. **Capture the decision.** As soon as the user agrees, create one ticket without a separate draft approval round unless required. Use the project template, an outcome-based title, the problem, agreed direction and why it won. Include a simple success check and list unsettled details as open. Include approved visuals if already shareable; otherwise note what is pending. Do not delay filing for polished assets or mark an incomplete ticket ready to build. Read back the ticket and check its links.
7. **Refine in place.** When refinement continues, update the same ticket under the tracker's edit rules. Add stories, observable acceptance checks, exclusions and failure states. Use the journey and screen guidance from `/frontend-design` and `/design-mockup` for the chosen design. Verify attachments are visible to the intended audience. Do not start implementation.

## Asks You?

Ask short follow-ups as uncertainty arises, not a fixed questionnaire. Ask which tracker and project to use if context is ambiguous. If agreement is unclear, ask directly: "Shall we go with the inline reminder and file it in the team backlog?" Do not ask again when the answer is already clear.

## Output

Show the alternatives and recommendation, then return the verified ticket ID and link, what was agreed and what remains open. If the user decides against the idea, summarize why and stop without filing.

## Best Size

One user problem and one ticket. If the idea spans several jobs, agree which to tackle first.

## Speed

Spend effort on the choice that changes the outcome. Sketch only the key moment for each option. Save full state coverage and detailed specifications for later.

## Edge

- Only one defensible option: explain why and show it against today's experience. If none fit, revisit the problem rather than forcing a pick.
- Rendering unavailable: try the sketch fallback in `/design-mockup`. Disclose any missing visuals. Never present a description as a rendered image.
- Matching ticket found: show it and agree whether to refine it instead of creating a duplicate. After an uncertain write, look up the result before retrying.
- Missing access or integration: provide the ready-to-file text and local artifact paths, state the blocker and do not switch trackers. Never put private data or local paths in a published ticket.
