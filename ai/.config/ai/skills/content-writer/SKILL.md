---
name: content-writer
description: >-
  Draft LinkedIn posts and Medium articles from the user's ideas in their own
  voice, and publish only after explicit approval. Use for creating or revising
  social-platform posts and articles; don't use for general essays, reports, or
  content that isn't intended for LinkedIn or Medium, or for choosing topics
  (use /blog-topic-search).
---

## When

Use to draft, revise, or publish a Medium article or LinkedIn post. Do not use for choosing what to write about (`/blog-topic-search`), general essays, reports, or documentation.

## Strict

- Write in the user's voice as described in [the voice guide](references/voice.md). Read it before every draft or revision.
- The goal is sharing and teaching: show what current tech makes possible and how, with real evidence. No clickbait, exaggeration, or claims beyond the evidence.
- Do not invent a personal story, opinion, number, or result. Use only the user's words, their repositories and documents, and cited sources.
- Do not write about the user's employer or day-job work unless the user explicitly provides it for that post.
- Link sources for externally verifiable claims.
- Drafting does not authorise publishing. Never publish or schedule without explicit approval.

## Steps

1. **Set up in the Obsidian vault** (`~/obsidian`; notes live flat in `~/obsidian/notes/notes/`). Per topic, use `Draft Blog - <Title>.md` (frontmatter `publish-target: medium` and a one-sentence `seo:` description), `Draft LinkedIn Post - <Title>.md` (frontmatter `publish-target: linkedin`), and, when evidence was gathered, `Research - <Title>.md`. Link the notes to each other with `[[wikilinks]]` under a `Related` footer, and add the draft to `Blogs.md`. Reuse existing notes for the same topic and read any research or earlier drafts first.
2. **Gather essentials.** Confirm the topic and the one thing readers should take away, the audience, key points or examples, and the call to action. Ask the user for the personal parts only they know: why they built it, what surprised them, what they would do differently.
3. **Check the evidence.** Confirm every number, version, and result against files, commits, or sources; note any limit or failure worth sharing.
4. **Draft** both platform versions unless the user asks for one:
   - Medium (`Draft Blog`): about 800–1,500 words, matching the user's past posts; a descriptive title, a short intro from the real trigger, `###` headings, the how in order, what did not work, a plain verdict with limits, and what's next with a repository link. Add 3–5 tags.
   - LinkedIn (`Draft LinkedIn Post`): about 100–200 words in normal paragraphs; the first two lines say what the reader will learn and the concrete result; one link; one genuine question or pointer to the full post; at most 3 hashtags.
   - Visuals (optional, or when the user asks): build images or a LinkedIn carousel from real evidence following the voice guide's Visuals section, save them in the vault's `attachments/` folder with their source, and embed them in the drafts.
     Keep the core idea consistent across both.
5. **Self-check** with the checklist in the voice guide, and fix any failures before showing the draft.
6. **Publish only after approval:**
   1. Show the files and summarise what would be published.
   2. Get explicit approval and confirm the platform(s).
   3. Confirm the publishing tool is available and authenticated; if not, give copy-and-paste instructions. Never authenticate for the user. For Medium, use `/medium-publish`, which fills and saves a Medium draft in the browser after the user signs in; the user publishes it.
   4. Publish only the approved content. Rename the notes to `Blog - <Title>.md` and `LinkedIn Post - <Title>.md`, update their wikilinks and `Blogs.md`, and record each URL as `published-url` in the note's frontmatter.
   5. For each published LinkedIn post, append `{"title": "...", "url": "...", "date": "YYYY-MM-DD"}` to `src/data/linkedin.json` in the `leehosanganson/portfolio` repository, using a short title from the opening line. Medium posts need no entry, because the site reads the Medium feed. Show the diff and get approval before committing or pushing; the daily site build picks it up after it merges.

## Asks You?

Ask before drafting if the takeaway, the user's personal motivation, or permission to use a detail is missing; do not fill those gaps with invented text. Ask before publishing, before committing to the portfolio repository, and when a claim cannot be verified. Proceed without asking on structure, wording, and length within the ranges above.

## Output

Draft notes in the vault, plus a short summary: the title, the takeaway, which evidence each key claim rests on, any open questions for the user, and any claims you cut because they were not supported. After publishing: the URLs and the renamed notes.

## Best Size

One topic per set of notes. If a topic needs more than about 1,500 words, propose a series or split out a follow-up post instead of padding or cramming.

## Speed

Reuse the research note and earlier drafts instead of re-gathering evidence. Ask the essential questions in one message. Revise in place rather than creating new versions unless the user asks for alternatives.

## Edge

- **User asks for a punchier or viral version:** tighten the opening and lead with the concrete result, but keep the voice guide's limits on hype; say what you kept out and why.
- **Evidence is thin:** write a shorter post or ask for more; do not stretch.
- **Topic touches private infrastructure details:** leave out hostnames, IPs, secrets, and internal URLs unless the user confirms they are public.
- **Revising an older post:** keep the user's existing wording where it already fits the voice guide.
