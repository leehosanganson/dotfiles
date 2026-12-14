# Voice guide

Derived from the user's Medium posts (Jun 2025 – May 2026: the Kubestronaut series, the self-hosted LLM post, and the Copilot-to-llama.cpp post). Re-read the newest posts from `https://medium.com/feed/@leehosanganson` when this guide seems out of date.

## Who is writing

A hands-on engineer sharing what they built in their own time, for other people who could build it too. The aim is to show what the latest tech makes possible and how to do it, with enough detail that a reader can try it. Exposure comes from being useful and specific, not from hype.

## Keep (the user's own habits)

- **Start from a real trigger.** A pricing change, an exam, a limit hit, a thing that broke. Say plainly why it mattered to them.
- **Honest constraints.** Name the real setup: "1 16GB GPU", "as a hobbyist", "in my spare time". Do not upgrade the story.
- **Show the working.** Napkin maths with the assumptions written out; before and after; exact config values, model names, versions, scores (for example "41/84, then 67/84, then 81/84").
- **Show what did not work.** The model that looped, the trial that was slower, the rule that was wrong. Then what they changed.
- **Plain verdicts with limits.** "Good enough for small or repetitive tasks", "effective enough for my simple use case". Say who it is not for.
- **Teach.** Walk through how, in order, so a reader can repeat it. Link the repository and the exact files.
- **Light dry humour, used rarely.** Scare quotes like 'rational' or 'inspired'.
- **British spelling** (quantisation, optimise, recognised, behaviour).
- **Relaxed close.** An invitation, not a demand: "If you have the expertise, interest, and patience, I'd recommend giving it a try", "You are welcome to visit my homelab repository".
- **Medium structure:** short intro, `###` headings that say what the section covers, bullets for numbers and settings, a "What's next" or verdict section.

## Avoid (reads as AI-written or as hype)

- Dramatic one-liners and reveals: "It worked beautifully. Until it didn't.", "That's not a typo.", "Here's where things get interesting.", "Here's the thing", "Let that sink in".
- "It's not X, it's Y" contrasts, and lists of three adjectives ("resilient, affordable, and under my control") as a rhetorical device.
- Hype words: game-changer, revolutionise, unlock, supercharge, seamless, robust, cutting-edge, delve, landscape, journey (except the existing series name), "in today's fast-paced world", "the future of".
- Stacked intensifiers: truly, genuinely, incredibly, massively, dramatically, absolutely.
- Superlatives and claims without a number behind them; any number not in the evidence.
- Opening with a rhetorical question or a generic statement about the industry.
- Em dashes as a style tic (more than one or two per post); bold on every other phrase; emoji bullets.
- LinkedIn "broetry" (every sentence on its own line), engagement bait ("Agree?", "Comment YES"), more than three hashtags.
- Summary endings that repeat the post ("In conclusion", "In summary").
- Clickbait titles: no curiosity gap or outrage. A title says what the reader will learn or what was built, ideally with the real number.

## Titles

Descriptive and specific. Good: "Reviewing 800 dependency PRs with a local LLM on one GPU", "How I deploy my own language model at home with Kubernetes and vLLM". Bad: "I let AI review my code. You won't believe what happened."

## Exposure without hype

- Publish while the topic is current and name the current thing (model, tool, version) in the title or first paragraph.
- Make the first two lines of a LinkedIn post say what the reader will learn and the concrete result.
- Link the repository and the Medium post; people share what they can reuse.
- End LinkedIn posts with a genuine question you would want answered, or a pointer to the full write-up.
- Use 3 to 5 relevant Medium tags and at most 3 LinkedIn hashtags.

## Visuals

- A LinkedIn carousel or image set carries one message. Write that message as one sentence first, and cut any slide that does not support it. Aim for 3 to 5 slides: the hook, the how, the evidence (ideally one thing that worked next to one that did not), and the lesson with a question.
- Use at most one named project or product example per carousel, and say what kind of thing it is ("the search database behind my bookmarks app"), because most readers will not know the name. Keep other examples and side findings for the Medium post.
- Charts that are interesting but off the main message go in the Medium post as figures, not in the carousel.
- Every number on a slide must trace to the evidence, like the text.

## Share the idea, not the internals

- Describe how something works in general terms a reader can reuse ("the PR description goes in as clearly marked untrusted text"), not the exact internal names: aliases, folder and file paths, marker strings, environment variable names, permission rules, or schedules.
- Keep only the details that teach something or back up a claim, such as the model, its size, the hardware, and the measured numbers. Link the repository for anyone who wants the rest.
- Never describe a security weakness that is not fixed yet. Say it generally ("tighten the agent's permissions") or fix it before publishing.

## Self-check before showing a draft

1. Every number, version and result is in the evidence or the user's own words.
2. No phrase from the avoid list; at most two em dashes.
3. At least one limit or thing that did not work is stated.
4. A reader could repeat the main steps from the post and the linked files.
5. Read the opening aloud: would the user say it to a colleague? If it sounds like an advert, rewrite it.
