---
name: frontend-design
description: >-
  Design and implement distinctive, production-ready web interfaces, components,
  or pages with a deliberate visual direction. For a new feature, also write the
  user journeys and what each screen needs from the server, so that both sides
  can be built at once. Use for frontend UI creation or substantial redesigns;
  don't use for backend-only work or small code fixes that don't affect the
  interface.
---

## When

Use to design or build a page, component, or flow, or for a substantial redesign. Do not use for backend-only work or for small fixes that leave the design as it is. To decide whether and in what form a feature is worth building, use `/product-design` first.

## Strict

- No interface code before the design is written down. An issue or plan holds the user stories with their checks, the way through the screens, and the picked mock-up. A small change needs one picture and one check.
- Follow the project's own design rules, components, and tokens before your own ideas. Add a new pattern only when no existing one fits.
- For a new feature, do not hand over screens without their user journeys and data needs.
- Example data is for design only. Never ship it, and never let the interface pretend that a missing server part works.
- Judge the result from pictures of the running interface, not from the code.
- A difference between the mock-up and the result is repaired or explained, never left for others to find.

## Steps

Steps 1 to 6 are design and steps 7 and 8 are build. When a workflow asks for the design only, stop after step 6.

1. **Direction.** Start from the issue or feature brief: its user stories and the picked mock-up. When an issue for a visible change lacks one of them, make it first with `/product-design` and `/design-mockup`, and add it to the issue. Open the design file too, not only its pictures, and read its exact values with the check script of `/design-mockup`. Identify the interface's purpose, audience, technical constraints, and a clear visual direction. Make specific choices that fit the product rather than defaulting to a familiar template.
2. **Journeys.** For a new or changed flow, write how a person gets from the start to the result, in the project's journey format. If it has none, use plain `Given / When / Then` scenarios. Write what the person does and sees, not selectors or requests. Cover the main path, the first time, and the one or two failures that people will meet. Also write how it feels to use: how the person finds the screen, each step, what answers at once after a press, the way back after a failure, and how they know it is done. Remove steps that are not needed before you style any. Every user story has at least one journey. These are the acceptance tests of the feature, and they stay as regression tests; mark each with its issue, in the project's way.
3. **Screens.** Design each step of the journeys with all of its states: empty, loading, error, no permission, long content, phone width, light and dark. Refine typography, color, layout, spacing, and interaction details as a cohesive system. Use motion and decorative effects only when they support the design; respect reduced-motion preferences.
4. **Rules the next agent can follow.** For a new design or a changed pattern, update the project's style guide, or add a short one if it has none. Keep three compact parts there: a table of each shared part (button, field, row, menu) with its look at rest, on hover, pressed, focused, waiting, and disabled; a "never" list, each line with its reason; and a "left out on purpose" list, so that a missing thing is not mistaken for a gap. State each rule in one place. Name the project's tokens instead of repeating their values, or add a check that both agree.
5. **What the server must supply.** For each screen, list the data it shows, the actions it takes, and the errors it must tell apart. This list is the input for `/architect`.
6. **Agree the look.** For a new feature or a substantial redesign, show pictures of the real or mocked screens, and a film of the main movement (`/design-mockup`), and get the user's agreement, unless the active workflow has delegated it.
7. **Build.** For each part of the mock-up, first name the component and the tokens in the code that make it. Use those; do not paste sizes or colors from the drawing. Build a part from the **New** list as a shared component, and add it to the project's component library in the same change. Implement working, accessible interface code with the project's framework and conventions. Until the server part exists, work against example answers in the agreed shape, kept in tests or development tools only.
8. **Look again.** Take pictures at every size and theme, compare them with the project's best screens, name what is weak, and improve. Then compare with the mock-up: show the same state with the same sample data, window size, and theme, and put drawing and result side by side in one picture. Go through layout, spacing, type, color, parts, and words. Then measure, because a picture hides a few pixels: an automated browser test checks each row of the issue's table of sizes in the running product, with one pixel for rounding. List each difference as repaired or as decided with its reason. When the drawing forgot something that the product needs, correct the drawing too. Keep the final pictures and short films: the pull request needs one for each requirement (`/raise-pr`). Repeat until nothing weak is left to name.

## Asks You?

Ask about unresolved requirements that would materially change the design, and for agreement in step 6. Otherwise decide and list the choices.

## Output

For a design: the journeys, pictures of each screen and state, the updated style guide, and the list of what the server must supply. For a build: working interface code, updated journeys and tests, and pictures of the real result.

## Best Size

One flow, or one page with its states. Split a feature with several independent flows.

## Speed

Match code complexity to the visual direction. The caller keeps the decisions, the journeys, and the user's agreement; drawing and building the screens can be delegated as bounded tasks. When this work is delegated, give new pages, components, or substantial redesigns to `/delegate-to-pi` if pi is installed: its model does design work better than the runtime's own subagents. Keep small UI fixes that do not change the design on the runtime's own subagents. Server work can run at the same time once the interface between both is agreed.

## Edge

- **A fix or restyle without a changed flow:** skip steps 2 and 5, and step 4 unless a shared part changes.
- **The server cannot supply something:** change the design or the interface openly; do not hide the gap in the screen.
- **The project has no way to run journeys:** keep them as text and walk through them by hand; propose a runner as separate work.
