# OpenPencil notes

Checked with version 0.19.0 in December 2026. The tool is young, so test a new version on one screen before you rely on it. `openpencil <command> --help` is right when these notes are not.

## Setup

Install into a scratch folder, with a fixed version and without install scripts:

```sh
mkdir -p "$SCRATCH/openpencil" && cd "$SCRATCH/openpencil"
npm init -y && npm install --ignore-scripts @open-pencil/cli@0.19.0
export PATH="$SCRATCH/openpencil/node_modules/.bin:$PATH"
```

The film also needs `ffmpeg` on `PATH` and Playwright. Start the scripts in a folder that has Playwright, or name it in `PLAYWRIGHT_DIR`. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use a browser that is installed already.

## From page to design file

```sh
node <this skill>/scripts/snapshot.mjs http://localhost:3000/tickets page.html 1180x820
openpencil import page.html -o feature.fig --variables --no-icon-names
openpencil tree feature.fig --depth 5
```

For a page behind a sign-in, import `snapshot` from the script in a Playwright script or test, and write its answer to `page.html`. A plain HTML sketch needs no snapshot.

Layers take their names from the `id` or `class` in the HTML, so a sketch with clear names is easier to change.

## Changing the design

`eval` runs a script with Figma's plugin interface. `-w` saves the file.

```sh
openpencil eval feature.fig -w --json --stdin < states.js
```

```js
const page = figma.currentPage;
const first = page.children[0];
first.name = "1 Two plants";
const second = first.clone();
page.appendChild(second);
second.name = "2 Fern done";
second.x = first.width + 80;
second.y = 0;
second.findOne((n) => n.name === "fern").opacity = 0;
page.children.map((n) => n.name + " " + n.id).join("\n");
```

- Hide a layer with `opacity = 0`. Do not remove or reorder layers in a later state, because the film matches them by their place.
- A new part belongs in the first state as well, hidden, before you copy it.
- Draw a new icon with `figma.createNodeFromSvg(...)`.
- Set `layoutPositioning = 'ABSOLUTE'` before you move a layer inside an automatic layout.
- Text does not always wrap again after `resize`; set its width and height for the number of lines you want.

## Check the drawing, and read its values

```sh
node <this skill>/scripts/check.mjs feature.fig --tokens src/styles/base.css --new "#c6d7f8,24px"
node <this skill>/scripts/check.mjs feature.fig --tokens src/styles/base.css --values "1 Two plants"
node <this skill>/scripts/check.mjs feature.fig --tokens src/styles/base.css --sizes "1 Two plants" --parts "Card,Title,Water now"
```

The first command fails when the drawing has no shared parts, or a color or text size that the style file does not name. `--new` allows the values that the issue lists as new. The third command prints a table of sizes for the issue: name the layers, or write their text, from top to bottom or left to right; it takes the first layer that fits. Inner space shows only for a layer with automatic layout; otherwise read it from the space to the next row. The second command gives a builder each layer of one frame with its place, size, and the names of its values. It reads custom properties with a hex color, also inside `light-dark()`, and text sizes in `rem` or `px`; it does not compute `color-mix()` and does not look inside shared parts.

## Pictures

```sh
openpencil export feature.fig --node <frame id> -s 2 -o 1-before.png
```

## Film

```json
{
  "file": "feature.fig",
  "name": "feature",
  "touch": false,
  "fonts": { "Inter": "fonts/Inter.woff2" },
  "steps": [
    { "frame": "1 Two plants", "hold": 1.2, "press": [320, 85] },
    { "frame": "2 Fern done", "hold": 1.2, "move": 0.32 }
  ]
}
```

```sh
node <this skill>/scripts/film.mjs film.json .
```

`press` is where the pointer presses at the end of that state, in the pixels of the frame. `move` is the time of the change, in seconds. `touch` shows a finger mark without an arrow. Name each font of the design in `fonts`; a missing font shows as letters with small feet.

## Known limits

- Native checkboxes, CSS masks, and cut shapes do not import. `snapshot.mjs` turns them into small pictures, so they cannot be recolored in the design.
- The import does not know window or container sizes. `snapshot.mjs` keeps only the rules that apply at the size you picked.
- A film shows movement between states. It does not run the product, so it proves nothing about how the feature works.
- GitHub shows an animated WebP inside an issue. A linked MP4 file is only a link there.
