# Storyboard guide

Sources: NN/g on [user journeys vs. user flows](https://www.nngroup.com/articles/user-journeys-vs-user-flows/), [journey mapping](https://www.nngroup.com/articles/journey-mapping-101/), and [storyboards](https://www.nngroup.com/articles/storyboards-visualize-ideas/); GOV.UK on [mapping a user's whole problem](https://www.gov.uk/service-manual/design/map-a-users-whole-problem). Screen-flow libraries such as Mobbin and Page Flows show real apps the same way: one flow per goal, screens in order.

## Terms

- **Journey:** one actor reaching one goal, possibly across several sessions or channels. Has a trigger and an outcome.
- **Flow:** the screens and actions inside the app for part of a journey.
- **Storyboard:** a journey drawn as frames in order. Each frame is one screen state with a short caption. This skill's storyboard is a screenshot storyboard: one row of frames per journey.

## Journey inventory

1. List the actors (first-time visitor, returning user, admin, reviewer). Use the app's own roles; do not invent personas with made-up life stories.
2. For each actor, list goals the app supports. One journey per actor and goal. Write the scenario in one sentence and the trigger (what makes them open the app) and the outcome (what done looks like).
3. Find entry points from code: routes, deep links, notifications, emails, onboarding, share links.
4. For each journey, walk the happy path first. Then add the frames that change what the user sees or must decide: first-run, empty, loading (only when it lasts long enough to notice), error and recovery, permission prompts, and the returning-user view.
5. Note friction and feelings only where you have evidence (an extra step, a dead end, a confusing label, a slow wait). Label inferred feelings as assumed.
6. Order journeys by importance: the one that delivers the app's main value first.

## Capture

- Run the app with safe data. Prefer the project's fake API, seed script, or test fixtures.
- Reuse existing screenshot or end-to-end tests when they already reach the screens. Otherwise write one browser automation script per journey in a scratch location; it is a tool, not project code, unless the user wants it kept.
- Use the main device size. For phones, emulate a named device; for desktop, use about 1440x900. Keep one size per storyboard unless both matter, then make two journeys or two storyboards.
- Wait for a settled state: network idle, animations finished, or the app's own ready signal. Never use a fixed sleep.
- Hide or fake anything personal or time-based that would make the frame confusing (real names, live clocks) when the app allows it.
- File names: `docs/ux/screens/<journey-id>/<nn>-<frame-id>.png`. Keep PNG at device scale 1 or 2; the build warns when the page gets large.

## Data schema

`docs/ux/journeys.json`. Image paths are relative to this file. Ids are short kebab-case and stay stable across updates.

```json
{
  "app": "Gazer",
  "updated": "2026-12-18",
  "device": "iPhone 13",
  "summary": "One sentence on what the app is for.",
  "personas": [
    {
      "id": "learner",
      "name": "Curious learner",
      "goal": "Understand a topic a little each day"
    }
  ],
  "journeys": [
    {
      "id": "daily-brief",
      "title": "Hear today's news and learn one idea",
      "persona": "learner",
      "scenario": "On the morning commute, the learner opens the app to catch up.",
      "trigger": "Opens the app from the home screen",
      "outcome": "One new idea explained back and saved",
      "frames": [
        {
          "id": "home",
          "title": "Home sky",
          "screen": "/",
          "image": "screens/daily-brief/01-home.png",
          "caption": "Topics show as clusters. A gold dot marks a new story.",
          "action": "Tap a gold dot → today's story",
          "state": "happy",
          "feeling": "",
          "notes": "",
          "assumed": false
        }
      ]
    }
  ],
  "rules": [
    {
      "title": "One main action per screen",
      "detail": "The gold round button, usually the mic."
    }
  ],
  "open_questions": ["Does the brief play offline?"]
}
```

Fields:

- Required: `app`, `journeys[].id`, `title`, `frames[].id`, `title`, `caption`.
- `state`: one of `happy`, `first-run`, `empty`, `loading`, `error`, `returning`, `edge`.
- `action`: what the user does here and where it leads, as `Do X → result`. Leave empty on the last frame.
- `feeling` and `notes`: optional; only with evidence. `notes` holds friction or opportunities.
- `assumed: true` when there is no real screenshot or the behavior was inferred. `image` may then be empty.
- `rules`: design rules you observed in the app or that `taste.md` already records. Keep them short.

## Page

`scripts/build.mjs <journeys.json> <out.html>` fills `assets/storyboard-template.html` and embeds every image as a data URI, so the page is one file that works offline or as a published page. The page has:

- A header with the app summary, personas, and journey filter chips.
- Board view: one row per journey, frames joined by arrows, each with step number, title, caption, action, and state badge. Assumed frames show a dashed placeholder.
- Canvas view: the same board on a surface you can drag and zoom, like a design tool.
- A frame view with the large screenshot, all fields, previous and next, and a notes box. "Copy notes" copies every note with its frame id so the user can paste corrections back.
- Light and dark themes.

Do not hand-edit the built page; change `journeys.json` and rebuild.
