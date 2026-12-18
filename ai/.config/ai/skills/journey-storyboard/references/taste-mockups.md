# Taste check with divergent mockups

People find it easier to react to options than to describe taste in words. Diverge first (several very different options), then converge (merge the parts the user picks). This follows design-studio and Crazy 8s practice ([NN/g design studio](https://www.nngroup.com/articles/facilitating-design-studio-workshop/)) and word-choice preference tests ([NN/g desirability toolkit](https://www.nngroup.com/articles/microsoft-desirability-toolkit/)).

## When to run

Run it when the next UI step depends on a choice that neither `docs/ux/taste.md`, the project's design rules, nor the user's words settle. Typical gaps: overall layout idea, density and word count, icons vs. labels, colour use, type, tone of copy, motion. Skip it when the choice is already recorded or only one sensible option exists.

## Pick what to compare

- Choose 1 to 3 key screens from the storyboard: the home screen, the main task screen, and the moment of value (result, approval, reward).
- Keep real content from the app on every option: the same titles, numbers, and copy. Only the design changes.
- Decide which round you are in:
  - **Round 1, idea:** how the app works. 4 to 8 options, each borrowing a layout idea from a kind of app (story cards, calm list, tiles, voice first, learning path, answer engine). Say which kind in the caption. Ignore colour and font.
  - **Round 2, style:** the chosen idea in 3 styles that differ on named axes, for example "Quiet words" (serif, text links, few icons), "Icons and colour" (cards, status colour, icon nav), "Big and bold" (one hero item, large type, sticky main action).
  - **Round 3, detail:** one axis only, for example 4 to 8 fonts, icon weights, or colour sets on the same screen.

## Axes

Name the axis values in each option's caption so the user can see what varied:

| Axis        | Ends                                                     |
| ----------- | -------------------------------------------------------- |
| Layout idea | list, cards, tiles, canvas, feed, chat, path             |
| Density     | lots of space ↔ compact                                  |
| Words       | icons only ↔ full labels; show the word count per screen |
| Colour      | mono with one accent ↔ colour codes status               |
| Type        | serif, humanist sans, geometric sans, mono; size scale   |
| Tone        | calm ↔ playful; formal ↔ friendly copy                   |
| Main action | inline ↔ sticky bottom button ↔ floating                 |
| Motion      | none ↔ expressive                                        |

Each option in a set must sit at a clearly different point on at least two axes.

## Picks page

Build one self-contained HTML page. Draw mockups in HTML and CSS inside device frames at the real device size, scaled to fit. Include:

- A title and one line on how to use the page.
- One section per screen or per axis, with options side by side (a scroll strip on narrow screens). Each option has a letter, a name, the axes it uses, and the word count when words are an axis.
- On each option: "Pick this" (one per section) for style rounds, or "Like" and "No" for idea rounds where several can be liked.
- A notes box per section: "What do you like or dislike?"
- Lever chips at the end: Fewer words, More icons, More colour, Bigger sizes, More space, Sticky actions, Calmer, More playful. Add axes the round tested.
- A light/dark toggle when the app supports both.
- "Copy my choices": puts plain text on the clipboard, with a text box fallback when copying is blocked, for example:

```text
Board: B · Icons and colour
Like the status colours; too many cards.

Agent asks you: A · Quiet words

Levers: Fewer words, Sticky actions
```

Save choices in browser storage only as a convenience, inside try/catch; the copied text is the record. Publish it as a private page if the runtime can, otherwise give the local path.

## Record the result

Append to `docs/ux/taste.md` (create it if missing):

```markdown
## 2026-12-18 · Round 2 style · Board, Agent asks you, Ready to approve

- Compared: A Quiet words, B Icons and colour, C Big and bold.
- Picked: B for Board and Ready to approve; A for Agent asks you.
- Rejected: C (too loud for daily use).
- User said: "Like the status colours; too many cards."
- Levers: Fewer words, Sticky actions.
- Rules: Use status colour and icons in lists; keep questions as quiet text; one sticky main action.
```

Rules are the part later agents follow; write them as short, testable statements. When a later round changes an earlier rule, mark the old rule as replaced, with the date. If picks conflict, write the conflict down and run a narrower round on that axis.
