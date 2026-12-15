---
name: medium-publish
description: >-
  Turn an approved Obsidian Markdown blog draft into a saved Medium draft: check
  it, preview it, then open Chrome so the user only signs in while a script pastes
  the post, images and captions. Never publishes. Use at the publish step for a Medium
  article after the user approves it. Don't use to write or revise the post
  (use /content-writer) or for LinkedIn.
---

## When

Use when the user has approved a Medium article in their vault (`Draft Blog - <Title>.md`, `publish-target: medium`) and wants it on Medium, or wants to preview how it will look there. Do not use to draft or edit the text (`/content-writer`), to post to LinkedIn, or to change a post that is already public.

## Strict

- The skill only fills and saves a draft in the user's own signed-in browser. Never click Publish or schedule, never type credentials or sign in for the user, and never read or copy the browser profile's cookies.
- Fill a draft (step 4) only after the user approves the content for Medium. A check or preview (`--html`) needs no approval.
- Medium no longer issues API integration tokens, and the user has none; do not ask for one or add an API route.
- Do not change wording while converting. If the check finds a problem in the text, report it and let `/content-writer` fix the note.

## Steps

1. **Check the note.** Run `python3 -I <this skill>/assets/medium_draft.py "<note>"`. It prints the title, subtitle, tags, word count and images, and warns about missing images, missing alt text, placeholders like `[Medium link]`, tables, and nested lists. Fix warnings in the note first.
2. **Preview.** Add `--html <scratch>/preview.html` and look at the page; check headings, code blocks, links, and each image with its caption.
3. **Get approval.** Show the summary and preview, and confirm the user wants it on Medium now.
4. **Fill the draft (user only signs in).** Write the post as JSON with `medium_draft.py "<note>" --json <scratch>/post.json`, then run `node <this skill>/assets/medium_browser.mjs <scratch>/post.json --shots <scratch>/shots` in the background. It opens Chrome with a dedicated profile (`~/.local/share/medium-publish/chrome-profile`, so later runs stay signed in), shows Medium's sign-in page with a redirect to the editor, waits for the user to sign in in any tab, pastes the post through the clipboard, pastes each PNG at its marker, types its caption, and waits for Medium's "Saved". It prints the draft URL, the alt text and tags to add by hand, and keeps the window open until the user closes it. The first run installs a pinned `playwright-core` (pure JavaScript, so it works on NixOS with the system Chrome) under `~/.local/share/medium-publish/node`. Tell the user to sign in, then look at the screenshots to confirm the result.
5. **Hand over:** the draft URL; what is left by hand (alt text on each image, the tags in the publish dialog, a final read); and that nothing was published. After the user shares the public URL, return to `/content-writer` step 6 to rename the notes and record `published-url`.
   - **Fallback without Chrome or a display:** `medium_draft.py "<note>" --copy --open` copies rich text and opens the sign-in page; the user pastes, drags each image in at its `[Insert image: …]` marker, and deletes the marker.

## Asks You?

Ask before step 4, and when the note has warnings the user may want to keep. Do not ask before checking or previewing.

## Output

The check summary and any warnings, the preview path, the saved draft URL with screenshots checked, what is left by hand (alt text, tags, final read), and a plain statement that nothing was published.

## Best Size

One article per run. For a series, run once per note. Very long notes or many images work but take longer to finish in the editor; suggest splitting via `/content-writer`.

## Speed

Run the check and preview together; both take seconds. Run the browser script in the background and wait for its output instead of polling. Do not re-run it to fix a typo, because each run starts a new draft; fix small issues in the open editor.

## Edge

- **Image not found:** the script looks next to the note, then anywhere in the vault by file name. Rename or move the file, or use a full `![alt](https://…)` URL.
- **Alt text and captions:** write `![[file.png|alt text]]`, then a caption on the next line in italics (`*Caption*`). A bare number after `|` is an Obsidian size and is ignored.
- **No clipboard tool or no display:** use `--html`, open the preview, select all, and copy from the browser.
- **Sign-in page does not redirect:** open `https://medium.com/new-story` in the same window after signing in; the script watches every tab.
- **Google blocks sign-in** ("this browser may not be secure"): use Medium's email sign-in link or code in the same window.
- **Window closed before sign-in:** the script stops with a message; run it again.
- **Non-PNG image:** the browser clipboard only takes PNG; convert it in the vault, or insert it by hand at its marker.
- **Pasted formatting looks wrong:** Medium supports two heading sizes, no tables, and no nested lists. The script maps `#`–`###` to the large heading and deeper levels to the small one, turns tables into code blocks, and flattens nested lists.
