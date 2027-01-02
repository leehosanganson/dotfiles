---
name: design-mockup
description: >-
  Show what a product will look like after a feature is built: draft the change
  in the running product, or draw it in an open source, Figma-like design file,
  then put pictures and a short film of the main step in the issue. Use when an
  issue, feature brief, or design needs a mock-up. Don't use to decide what to
  build (use /product-design), to build the screen (use /frontend-design), or to
  film a finished product.
---

## When

Use when the form of a feature is picked, or two or three forms must be compared, and people need to see the result before the work starts. `/product-design` and `/frontend-design` call it for their pictures. Do not use for a repair with one obvious look: a picture of the current screen with a note is enough.

## Pick the way

- **Draft in the product** when it runs and has most of the parts. Change its screens roughly on a branch that is never merged, with sample data. Its parts, colors, and sizes are then right by themselves, and nothing has to be copied from a drawing into code. Follow [Draft](#draft).
- **Draw in a design file** when there is no product yet, the screen needs parts it does not have, or a person wants to move things around. Follow [Draw](#draw).

Two kinds of readers use the result. People need pictures, and a film when something moves, shown in the issue itself. Agents need text: each part with its name in the code, its size, its distance to the next part, and its color name. One screen as text takes less room than its picture, and an agent does not have to guess a size from it. Give both. The text never replaces the pictures.

## Strict

- Sample data only. A design file, its hidden layers, and its pictures are often public: no real names, addresses, keys, or customer text.
- Show the picked behavior truthfully. A film shows only steps that the user stories promise, and the text beside it says that it is a drawing.
- Draw on the project's real screen when there is one, so that size, type, color, and spacing are right. Never copy another product's name, artwork, or exact screens.
- The product's code is the source for everything that exists; the design file is the source only for what is new. Start from the running screen or from the project's base file made from it, never from the drawing of another feature: old drawings carry old mistakes.
- Keep everything the real screen shows. When something should go, list it as a change of the product. A drawing that quietly leaves things out looks calmer than the product can be.
- Repeated parts come from the project's component library, with the name they have in the code. Colors and text sizes are the product's named values (tokens). Anything else is a new part and is listed as one.
- Export pictures, film, and text again after a change; do not retouch a picture.
- Work in a scratch folder. Do not add the design tool to the project's dependencies.
- Look at every exported picture and at pictures from the start, middle, and end of each film before you show them.
- Draw states that can exist. Show the way in, one picture for each promise of the user stories, and a failure. Keep one main button per screen.
- Read the other open issues that change the same screen, and settle a clash before drawing. Mark a picture that a later decision replaced.
- Before the build starts, someone who did not draw it compares the pictures with the user stories and with today's product. Update an old drawing just before its build.

## Draft

1. **Look for the project's command** that writes a user journey from the running product as text, pictures, and film. Use it for the steps below. Without one, take the pictures and the film with the browser tests of the project, and write the change list by hand.
2. **Write down today's journey** before you change anything.
3. **Change the screens** on a branch that is never merged. Skip the server and tidy code; settle where things are and what happens after a press. Include the state that is easy to misunderstand.
4. **Write the journey down again and compare.** The lines that differ are the change list. Remove those that do not belong to the feature, and mark each part that is new to the product.
5. **Put it in the issue:** all screens in order, the film when something moves, then the change list. Store the files as in step 8 of [Draw](#draw). After the build, the same comparison against these files shows what does not match yet.

## Draw

1. **Set up once.** The tool is OpenPencil (MIT licence). It opens and writes Figma's `.fig` files, and its command line works without a window. Follow [the setup and command notes](references/openpencil.md).
2. **List the states.** From the user stories, name the two to four moments that explain the feature: before, after the main action, and the one state that is easy to misunderstand. Choose the sizes that matter, usually a computer and a phone.
3. **Get the starting screen.**
   - A web app that runs: take a copy with [`scripts/snapshot.mjs`](scripts/snapshot.mjs), with sample data and at the size you picked.
   - No screen yet, or not a web app: write a small HTML sketch with natural example data and the product's colors and fonts. A command line or message is a sketch as well: show the command and its output.
4. **Draw.** Import the page as a design file. Before you change anything, put its picture beside the real screen: they must look the same. Change it into the first state, copy that frame for each next state, and change only what differs. Copying matters: the film finds a moving layer by its place in the layer tree. Give frames numbered names, such as `1 Both open`.
5. **Check and export.** Run [`scripts/check.mjs`](scripts/check.mjs) against the product's style file. It names a drawing without shared parts, and each color and text size that the product does not have. Correct each one or list it as new. Then export one picture per state at double size.
6. **Make the film** when something moves, opens, or changes after a press. Describe the steps in a small file and run [`scripts/film.mjs`](scripts/film.mjs). Keep it under ten seconds. It writes an animated picture, which plays inside an issue, and an MP4 file.
7. **Write the change list.** Three short lists beside the pictures: **New** parts and values, **Changed** parts, and **Removed** from the screen. Write "none" where it is so. Add a table of **sizes** for each new or changed part, at every window size you drew: height, inner space, space to the next part, corner, and text size, with the product's names. `check.mjs --sizes` prints it. Give a width only when it is fixed; otherwise write the rule, such as "fills the column". Use the product's spacing steps, and correct the drawing when it has another number. Add the sample data, the window size, and the theme of each picture, so that the builder can show the same screen.
8. **Store and link.** Put the design file, pictures, and film where the project keeps mock-ups, and link them by a fixed version. If the project has no such place, propose a separate branch that is never merged. Add them to the issue through `/github-ops`, open the issue, and see that each picture shows and the film plays.

## Asks You?

No, when the form is picked: draw it and show it. Ask before installing something for the whole computer, and before adding a new storage place to a project.

## Output

One picture for each state and size and a short film when something moves, shown in the issue, with the change list below them and the draft branch or design file linked by a fixed version.

## Best Size

One feature: two to four states and one film. Split a flow with several goals into one film each.

## Speed

Rough is fine while forms are compared: one picture each, no film. Give only the picked form its states and film. Reuse the project's base file and library, not the design file of the last feature.

## Edge

- **No browser automation in the project:** import a saved HTML page or a sketch directly, and skip the film or run the script from a scratch folder that has Playwright.
- **A native or game screen:** place a screenshot as the background of the frame and draw only the new parts on top.
- **Dark and light:** draw one. Add the other only when the feature changes colors.
- **The import looks wrong:** read the known limits in the notes. If one part keeps failing, replace it with a small picture.
- **The tool cannot run:** use pictures of an HTML sketch and say that there is no design file.
- **A person wants to edit it:** the same file opens in OpenPencil's app and in Figma. Take their file back as the new source.
