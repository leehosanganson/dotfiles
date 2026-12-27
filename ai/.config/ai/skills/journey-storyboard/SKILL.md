---
name: journey-storyboard
description: >-
  Map every user journey of an existing app into a storyboard of real
  screenshots with captions, saved as project context agents reuse for UI/UX
  work, and, when the user's taste is unclear, build a picks page of 3 to 4
  divergent mockups so the user can choose. Use when the user wants to see or
  document the app's user journeys, flows, or storyboard, or before UI work
  when the app's flows or the user's design preferences are unknown. Don't use
  to implement a UI change (use /frontend-design), to match a given reference
  screenshot (Playbook: visual-parity), or to verify a single change with
  screenshots.
---

## When

Use when the user asks how people move through the app, wants a storyboard or journey map with screenshots, or wants UI/UX context captured for later agent work. Also use before a redesign or a new screen when no journey record exists in `docs/ux/`, or when the user's taste (layout, density, tone, colour, type) is unknown and a wrong guess would waste a build. Do not use to build the chosen design (`/frontend-design` after this skill), to compare code designs (`/arena`), to score a finished design against criteria (`/council`), or to take proof screenshots of one change. Journeys of a feature that does not exist yet are written in `/frontend-design`.

## Strict

- Screenshots come from the real running app with safe data: seeded, fake, or a local test account. Never capture production data, secrets, or another person's personal data. Never run destructive actions (delete, pay, send) to reach a screen; mark that frame as assumed instead.
- Mark every frame that has no real screenshot, or whose behavior you inferred from code and did not observe, as `assumed`. Do not present guesses as observed behavior.
- Commit only text: `docs/ux/journeys.json` and `docs/ux/taste.md`. Screenshots and the built storyboard page are generated and git-ignored. Do not commit, push, or publish unless the user or the active workflow authorizes it.
- Mockups for taste checks borrow a layout idea or a kind of app, drawn fresh for this project. Never copy another product's name, logo, artwork, or exact screens.
- A mockup set must differ on named axes. Three versions that differ only in colour are not a choice.
- Record only what the user picked or said. Do not write your own taste into `taste.md`.

## Steps

1. **Read what exists.** Check `docs/ux/` for an earlier `journeys.json` and `taste.md`, and the project's design rules (agent rules file, design skill, style guide). Find how to run the app and any existing screenshot or end-to-end test setup; reuse it.
2. **List the journeys** from evidence: routes or screens, navigation, entry points (first launch, deep link, notification, return visit), and the actors. Write one journey per actor and goal: persona, scenario, trigger, outcome. Cover the happy path first, then first-run, empty, loading, error, and returning states where they exist. Follow [the storyboard guide](references/storyboard.md#journey-inventory).
3. **Capture screenshots.** Drive the real app on the main device size (phone and desktop if both matter) through each frame, with a browser automation script in a scratch location or the project's existing screenshot tests. Wait for a settled state, not a fixed sleep. Save to `docs/ux/screens/<journey>/<nn>-<frame>.png`. Follow [capture rules](references/storyboard.md#capture).
4. **Write the storyboard data** in `docs/ux/journeys.json` using [the schema](references/storyboard.md#data-schema): each frame has a title, a caption of at most two short sentences, the action that leads to the next frame, and the state. Add observed design rules and open questions. Add `docs/ux/screens/` and `docs/ux/storyboard.html` to `.gitignore`.
5. **Build the page.** Run `node <this skill>/scripts/build.mjs docs/ux/journeys.json docs/ux/storyboard.html`. It embeds the screenshots into one file. Fix every warning it prints. Open the page and check a few frames at phone width.
6. **Show it.** If the runtime can publish a private interactive page, publish the built file and give the link; otherwise give the local file path. Ask the user to walk through it and use the per-frame notes and "Copy notes" to send corrections back. Apply corrections to `journeys.json` and rebuild.
7. **Check taste when it is unclear.** If the next step is UI work and `taste.md` does not settle the choices it needs, run the taste check in [the taste guide](references/taste-mockups.md): pick 1 to 3 key screens from the storyboard, build 3 to 4 divergent mockups per screen on named axes, put them on a picks page with pick buttons, notes, lever chips, and "Copy my choices", then record the pasted result in `docs/ux/taste.md`. Repeat with narrower options if the picks conflict.
8. **Point agents at it.** If the project has an agent rules file, propose one line that tells agents to read `docs/ux/journeys.json` and `docs/ux/taste.md` before UI work.

## Asks You?

Ask which journeys matter most when the app has more than about eight, which device sizes matter when that is unclear, and how to get safe test data when no seed, fake API, or test account exists. Ask before any step that needs real credentials. The taste check is itself the question; do not ask the user to describe their taste in words first. Otherwise proceed and list assumptions in the output.

## Output

- `docs/ux/journeys.json`: personas, journeys with frames, observed design rules, open questions, and `assumed` marks.
- `docs/ux/storyboard.html` (git-ignored) built from it, and its published link or local path.
- When a taste check ran: the picks page link or path, and `docs/ux/taste.md` with the date, what was compared, what was picked and rejected, the user's reasons, and the rules that follow.
- A short summary: journeys covered, frames observed vs. assumed, gaps, and the proposed agent-rules line.

## Best Size

One app or one product surface per storyboard, about 3 to 8 journeys of 3 to 8 frames each. For a large app, storyboard the core journeys first and list the rest as open questions. For one screen's look, skip the journey map and run only the taste check. For a single flow change, update only that journey's frames.

## Speed

Reuse existing screenshot tests, seed scripts, and fake APIs before writing new ones. Capture all frames of a journey in one script run. Build the page once per round of corrections, not per frame. Make taste mockups as static HTML with shared parts, not in the real app; keep each mockup to one screen. Stop the taste check once the picks give a clear rule for the next build.

## Edge

- **App will not run locally:** build frames from code and design files, mark them all `assumed`, and say so at the top of the summary.
- **Login, paywall, or hardware needed:** use a test account or a fake if the project has one; otherwise ask, and mark blocked frames `assumed`.
- **Animated or canvas screens:** wait for the app's own settled signal or stable layout before capture; capture the start and end of a key transition as two frames.
- **CLI or terminal app:** use terminal captures or rendered text output as screenshots; the same schema applies.
- **An earlier storyboard exists:** update it in place, keep frame ids stable, and list what changed.
- **Picks conflict across screens:** name the conflict in `taste.md` and run a second, narrower round on that axis only.
- **Page too large to publish:** reduce screenshot size or capture fewer states; the build script warns near the limit.
