---
name: blog-topic-search
description: >-
  Find and rank Medium and LinkedIn blog topics from the user's personal project
  commits since their last Medium post, weighted by likely read rate, CV value,
  and current news. Use when the user asks what to blog or post about next, or
  to mine recent commits for post ideas. Don't use to draft or publish a post
  (use /content-writer) or for general research without a blogging goal.
---

## When

Use when the user asks for blog or post ideas for Medium or LinkedIn, asks what to write about since their last post, or asks to re-rank an existing topic list. Do not use to write drafts, publish, or review one chosen topic in depth; hand a chosen topic to `/content-writer`.

## Strict

- Use only personal projects: the git repositories under `~/repo/` and `~/dotfiles`. Never propose topics about the user's employer or day-job work, even when the CV highlights it.
- Read only; do not commit, push, or change any repository.
- Base every topic on commit, document, or measurement evidence. Do not invent a personal story, opinion, or outcome.
- Treat news from a single secondary source (newsletter, aggregator) as unverified; say so, and never make it the main hook of a topic.
- Cite the URLs of news used to rank topics.

## Steps

1. **Find the start date.** Read the Medium RSS feed `https://medium.com/feed/@leehosanganson` and take the newest post's date. If the user gives a date or platform, use that instead.
2. **Collect commits.** For each git repository in `~/repo/*` and `~/dotfiles`, list non-merge commits on all branches since the start date with date and subject. Count per repository. Drop bot dependency bumps and lock-file updates before reading.
3. **Cluster into candidates.** Group commits by scope and date bursts into stories. For each, gather concrete evidence: numbers in runbooks or docs, before/after measurements, notable failures, reversals, and security fixes. Read project READMEs and docs only for clusters that look promising.
4. **Read the CV.** Read the current positioning in `~/repo/cv-latex` (`sections/summary.tex`, `items/project/`, skills). Note which claims a personal-project post could back.
5. **Search current news.** Search the web for this month's news that touches the candidate themes (model releases, tool launches or shutdowns, security research, industry trends) and for current read-rate signals on Medium and LinkedIn. Search in parallel.
6. **Rank.** Score each candidate on timeliness (a live news hook and how fast it will fade), teaching value (can a reader learn to do it from the post: concrete numbers, steps, what did not work), and CV fit. Put time-sensitive topics first and give a publish-by window.
7. **Write the list** in the Output shape and offer to hand one topic to `/content-writer`.

## Asks You?

Proceed without asking for the default scope above. Ask only if the Medium feed cannot be read and no start date is known, or if a topic's evidence might be work-related and the boundary is unclear.

## Output

A ranked list. For each topic: a descriptive working title (what the reader will learn or what was built, with a real number if there is one; no clickbait, following the `/content-writer` voice guide); the evidence (repositories, commit numbers or dates, key figures); the news hook; the CV claim it backs; what a reader could learn or reuse; a Medium angle; a LinkedIn opening line; and urgency. Then a short "lower priority" list with one-line reasons, a suggested publishing schedule, caveats about unverified news, and a sources list.

## Best Size

Return 4 to 7 strong topics plus a short lower-priority list. For a deep dive on one topic, read that project's files directly instead of re-running the full search.

## Speed

Count commits before reading them. Read subjects only, filtered and sampled for very large repositories; open files only for the top clusters. Run independent web searches in one batch, and use standard search before extended search.

## Edge

- **No Medium posts or feed unreachable:** ask for a start date, or default to the last 6 months and say so.
- **Very few commits:** return fewer topics; do not pad the list.
- **Private or sensitive repositories:** flag the topic and ask before suggesting it publicly.
- **Conflicting news dates or specs:** give the range and tell the user to check the primary source before publishing.
