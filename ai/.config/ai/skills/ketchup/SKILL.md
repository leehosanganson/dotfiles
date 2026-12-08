---
name: ketchup
description: Catch the user up, read-only, on what changed in this session since their last message, or since a long-running or supervised run last reported, and list every decision waiting on them with enough context to decide from the reply alone. Use when the user asks to be caught up, asks what happened while they were away, or a supervisor check needs to report. Not for doing the remaining work or auditing a decision trail in depth.
---

## When

Use when the user asks for a catch-up or status, returns from being away, or a supervisor check (`Playbook: supervisor-check`) has something to report. For a full audit of an unattended run's decisions, use `/show-me-your-work`.

## Strict

Stay read-only: do not change code, start jobs, post, or merge. Assume the user remembers their own last message and nothing after it; notifications and contributor reports are not their messages. Check each fact you report against live state (branch, PR, CI, contributor side effects) and say when you correct a recorded claim. Never invent an action item to fill the reply, and never mark something done that still waits on the user.

## Steps

1. Collect what changed since the user's last message: your own work, contributor reports, trail rows from `/show-me-your-work`, and the live state of every PR, check, branch, and contributor this work touched.
2. Find the action items: calls only the user can make, such as a product choice, an approval, a merge, an irreversible step, or access you lack. Include ones raised earlier that still wait. Work you can still do yourself is not an action item.
3. For each item, gather its link or name, what it changes for users, the evidence behind your pick, its risk (even when low), and your pick. Write `unknown` for a needed fact you lack.
4. Write the reply: one opening sentence naming what waits on the user, or that nothing does; then what happened, one short line per thing the user asked for with its state (done, running, failed, or not checked) and any bug found and fixed on the way; then the action items, riskiest first, grouping items that share one call.

## Asks You?

No. The reply itself asks the calls that are waiting, each with your pick.

## Output

Plain words and short sentences. Say what changed for the user, not how; leave out hashes, paths, commands, and counts unless the user needs one to act. Keep what happened under about 100 words and give each action item about 30 words; never drop or shrink items to meet a length. Use a small diagram only when it explains a structure better than text, such as a chain of dependent PRs with their states.

## Best Size

One session or one supervised run.

## Speed

Read the trail's latest rows and live state; do not re-read the whole transcript.

## Edge

If nothing happened and nothing waits on the user, say so in one line and stop. If live state cannot be checked, report the recorded state as unverified.
