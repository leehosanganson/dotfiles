---
name: product-design
description: >-
  Decide whether a feature is worth building, for whom, and in what form, before
  any design detail or code: state the problem, mock up a few different ways to
  solve it, cut the scope, and let the user pick. Use for a new feature or a
  large change to what people can do. Don't use for screen design of an agreed
  feature (use /frontend-design), code design (use /architect), a bug fix, or a
  small change with one obvious form.
---

## When

Use at the start of a feature that changes what people can do, when its value, its form, or its limits are not settled. Do not use when the user has already decided all three; record that decision and move on. Route screen details to `/frontend-design`, data and interfaces to `/architect`, and an unknown visual taste to `/journey-storyboard`.

## Strict

- No production code. Mock-ups are throwaway files in a scratch location, or in a disposable checkout that is never merged. They do not touch the project's working files, so they fit an analysis-only stage.
- The user decides what is built. Do not start the build until they pick a form or have clearly delegated that choice.
- Separate what the user said, what was observed in the product, and what you assume. Do not invent demand, numbers, or quotes.
- "Do not build it" is a valid result. Say so when the value is weak or something that exists already does the job.
- Mock-ups must differ in how the feature works, not only in how it looks. Never copy another product's name, artwork, or exact screens.

## Steps

1. **Name the job.** One sentence each: who has the problem, what they try to do, what happens today, and what is better afterwards. Check the project's vision, product brief, and earlier decisions, and say where the idea fits or conflicts.
2. **Look at what exists.** Try the nearest thing in the running product. When useful, look at how two or three other products solve the job, and note what to learn and what to avoid.
3. **Mock up two or three forms.** Show the one or two screens or steps that matter most, with natural example data. One of them is the smallest thing that would help. For a feature without a screen, mock up what the person sees: a command and its output, a message, or a request and its answer. Keep them rough. For a screen, draw them with `/design-mockup`, one picture per form. The full screens come later, in `/frontend-design`, for the picked form only.
4. **Compare.** For each form: what the person gains, what it costs to build and to keep, what it makes harder, and what would prove that it works. Recommend one.
5. **Cut.** List what the first version does, what comes later, and what will not be built. Move everything that the job does not need out of the first version.
6. **Write the user stories.** For each kind of person the first version serves: as a …, I want to …, so that …, with checks in `Given / when / then` form that somebody can see to be true. Describe the outcome, not the code. Every part of the first version belongs to a story; cut what does not. Add how it feels to use, from the start to the result: how the person finds it, each step, what they see at once, what happens after a failure, and how they know it is done. Write each check so that an automated test can prove it later.
7. **Get the pick.** Show the mock-ups with your recommendation and the open questions only the user can answer. Record the answer in the user's own words.
8. **Put it in the issue.** When the project tracks work in issues, the issue holds the user stories, how it feels to use, and the picked mock-up, in the project's own issue template: pictures of each state, a short film when something moves or opens, and the design file, all from `/design-mockup`. They show the product as it will be after the work. It is ready to build only with all of them. Create or change the issue through `/github-ops`.

## Asks You?

Yes, once: which form to build, together with the few questions that change the result. When the user has delegated the choice, take the recommended form, say so, and go on.

## Output

A feature brief of one page at most: the job, who it is for, the user stories with their checks, the picked form with its mock-up, what the first version does, what it leaves out, how we will know it works, and the user's decision. It is the input for `/frontend-design` and `/architect`.

## Best Size

One feature with one job. Split an idea that serves two jobs. For a small change with one obvious form, one user story with its checks and one picture in the issue or task record replace this skill.

## Speed

Rough beats finished: spend the effort on the differences between the forms. Stop when the pick is clear. Start a mock-up from a copy of the real screen, not from an empty page or an older mock-up.

## Edge

- **The user asked for one exact form:** build that one. Mention another form only when it is clearly better, in one sentence.
- **The user dislikes all forms:** ask what is wrong with the nearest one, change that, and show again. Do not start over with new directions.
- **No screen and no visible result:** write the before and after for the person who operates or calls it, and go to `/architect`.
- **The mock-up shows that the idea does not work:** report it as a result, not as a failure.
