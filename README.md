# slidesmith

A local, browser-based editor for [reveal.js](https://revealjs.com) presentations. It runs in Docker
and edits the deck in whichever folder you point it at. Decks stay plain reveal.js HTML that opens
without slidesmith.

> Status: Phase 7 of 8. Text editing, free positioning, images, slide management, templates,
> themes, custom CSS, fragments, auto-animate, code, math, speaker notes, SVG animation, shapes,
> AI assistance and export work. See `CLAUDE.md` for the spec and roadmap.

## Requirements

- macOS or Linux, with Docker running (Docker Desktop on macOS)
- `curl`, `bash`
- For development: Node 24+

## Install and run

```sh
git clone <this repo> slidesmith && cd slidesmith
./install.sh                 # symlinks the launcher into ~/.local/bin
slidesmith ~/talks/my-deck   # first run builds the Docker image (a few minutes)
```

The launcher binds the editor to `127.0.0.1` on a free port, opens your browser, and stops the
container on Ctrl+C. Options: `--yes` (create the folder without asking), `--no-open`, `--rebuild` (force a rebuild; the image is rebuilt automatically when the slidesmith sources change, e.g. after `git pull`).

### The inspector

The sidebar on the right (toggle: "Inspector" in the toolbar) has five tabs:

- **Design**: position, size and rotation of the selected element, align, arrange (front/back),
  duplicate, delete, and alt text for images.
- **Animate**: _Object_ sets the selected element's fragment effect, the SVG animations of a
  selected SVG, and shows the slide's build order; _Slide_ has "Auto-animate from previous slide"
  and the slide's transition. "▶ Play slide" plays all steps of the slide.
- **Layers**: the slide's elements from front to back. Click one to select it; drag or use the
  arrows to change what is drawn on top. With an SVG selected, its named groups are listed below.
- **Setup**: deck-wide slide numbers, navigation arrows, progress bar and default transition
  (written into your `Reveal.initialize({...})` call), and the current slide's background
  colour or image. "Number style: Plain" shows the slide number in the theme's colours; it is a
  marked block in `theme/custom.css` that you can adjust in the Custom CSS editor.
- **✨ AI**: change the current slide or write a new one after it from an instruction (see "AI
  features" below).

Number fields apply every click on their arrow buttons (or ArrowUp/ArrowDown) right away;
typed values apply on Enter or when you leave the field.

### Images and arranging

- **Images**: toolbar Image, drag and drop, or paste. PNG, JPEG, GIF, WebP, AVIF and SVG are
  used as they are. **TIFF** files are converted to PNG (only Safari can show TIFF); the
  original stays in `assets/`, and an ImageJ/Fiji calibration (e.g. µm per pixel) sets the
  image scale, so scale bars work right away. An image that already points to a `.tif` shows
  "Convert to PNG" in Design. **PDF** files (e.g. a figure exported from Affinity) are
  converted to SVG, so they stay sharp; for a PDF with several pages you pick one. PDFs keep no
  layer names, so for animating parts of a figure export it as SVG.
- **Option-drag** (Alt on Linux) an object to drag a copy; the original stays in place.
- **Shift while resizing** keeps the aspect ratio. Images and SVGs always keep it; type W/H in
  Design to distort one.

Edit HTML, Custom CSS and the code editor open in the same place. In Edit HTML, **Format** puts
each element on its own line (text inside paragraphs and code stays as it is).

### Templates and themes

- **New slides** come from a template: "+ Slide" (or "Add slide after" / "Add vertical slide below"
  in a slide's ⋯ menu) opens a picker with previews in your deck's theme. Grey text on a new
  slide is a _placeholder_: double-click it and type. Unfilled placeholders don't show when you
  present. Double-click an image box (or drop an image onto it) to fill it.
- **Save as template…** (slide ⋯ menu) stores the slide in `~/.config/slidesmith/templates/`.
  Optionally its text becomes placeholders; its images are embedded, so the template works in
  any deck (they are copied to that deck's `assets/` on insert). Delete templates in the picker.
- **Theme**: the toolbar dropdown switches between the reveal.js themes (undoable).
- **Custom CSS** opens an editor for the deck's `theme/custom.css`; changes are saved after a
  second and show up in the preview right away.

#### Template format

You can also write templates by hand: one `.html` file in `~/.config/slidesmith/templates/` with
exactly one `<section>`:

```html
<section data-template-name="Agenda">
  <h2
    data-placeholder="Title"
    style="position: absolute; left: 120px; top: 80px; width: 1680px"
  ></h2>
  <ul style="position: absolute; left: 120px; top: 260px; width: 1680px">
    <li data-placeholder="First item"></li>
  </ul>
  <div
    data-ss-image-placeholder="Logo"
    style="position: absolute; left: 1560px; top: 860px; width: 240px; height: 120px"
  ></div>
</section>
```

- `data-template-name`: the name in the picker (default: the file name).
- `data-placeholder="Prompt"` on an empty text element: the prompt shown in the editor.
- `data-ss-image-placeholder="Label"` on an empty, positioned `<div>`: an image box.
- Positions are canvas pixels on 1920×1080 and are scaled for decks of another size.
- Images can be data URIs (`data-asset-name="logo.png"` sets the file name in `assets/`).
- Scripts, `on…` attributes and `javascript:` URLs are removed. A file without exactly one
  `<section>` shows up greyed out in the picker, with the reason.

### Steps, code, math and notes

- **Fragments** (step-by-step reveals): select an element and pick an effect under Inspector →
  Animate → Object → "Fragment"; for a list, tick "One by one". Purple numbers on the slide show
  the order. The build order below it lists the steps: reorder them, let two appear together
  ("With previous"), or click a step to see the slide at that point.
- **Auto-animate**: duplicate a slide, move or change things, then tick "Auto-animate from
  previous slide" under Inspector → Animate → Slide. Elements that match are linked with a
  `data-id`; the slide list marks the slide with ↻.
- **Code**: "Code" adds a highlighted code block; double-click it to edit the code, language, line
  numbers and highlight steps (`1|2-3` highlights line 1, then lines 2–3, one click each).
- **Math**: type `$x^2$` in any text for inline math (`\$` for a dollar sign), or use "Math" for
  an equation block with a live preview. Math is stored as LaTeX and rendered by KaTeX (bundled,
  works offline).
- **Speaker notes**: the pane under the slide. While presenting, press **S** for reveal.js's
  speaker view (notes, next slide, timer).

Decks made by slidesmith load the needed reveal.js plugins (highlight, math, notes). For other
decks, slidesmith offers to add them the first time you use one of these features: it copies the
files into `lib/` and adds only the missing entries to your `Reveal.initialize({...})` call.

### SVG figures and animation

Add an `.svg` file like an image (Image button, drag and drop, paste, or an image box of the
"SVG figure + caption" template). The original stays in `assets/`; the drawing is placed inline in
the slide so its groups can be animated. Scripts, event handlers and external references are
removed; everything else (including e.g. Affinity's own attributes) is kept. An SVG that is
already on a slide as a picture gets **Make animatable** in Inspector → Animate.

Name the groups in your drawing program (layer names become ids, e.g. `PGCs`). Then select the
SVG, choose a layer (Inspector → Animate, or click it in Layers → SVG groups) and **+ Add
animation**:

- **Effects**: appear / disappear (fade or zoom), highlight (glow or dim the others), move, scale,
  rotate, colour (fill/stroke), opacity, follow path, loop. For a move, "Drag on canvas…" lets you
  drag the group to its end position.
- **Follow path**: the group follows a path of the SVG or one you draw with **✎ Draw new path**
  (click = corner point, drag = curve, Shift = 45°, Esc, Enter or double-click finishes and keeps
  the path, Backspace removes the last point; Undo removes a finished path). By default the group follows the path's shape from where
  it is (a cluster keeps its arrangement); **Snap onto path** puts its centre on the path, **Turn
  with path** rotates it along. Drawn paths are stored hidden inside the SVG; **Edit points…**
  lets you drag their points and handles (Alt: one handle alone; double-click a point: corner ↔
  smooth).
- **Loop**: pulse, wiggle, blink, float or spin, from its start until the slide is left (or a
  number of cycles).
- **Start**: on click (joins the build order, so it interleaves with text fragments and steps
  backwards in reverse), with / after the previous step, or on slide entry (with a delay).
- **One by one**: animates the group's elements one after another (stagger in ms).

**Across slides**: select the SVG and a layer, then Inspector → Design → "SVG layer on this slide"
sets the group's offset, scale, rotation, opacity, fill and stroke colour for this slide only (or
"Drag on canvas…"; offsets are in the SVG's own units). The stroke colour only changes shapes that
already have a stroke. When the next slide has the same SVG and Animate → Slide → "Auto-animate from previous
slide" is on, the groups morph from one slide to the next (both directions). **Duplicate with end
state** (slide ⋯ menu or Animate tab) adds a copy of the slide that shows how its animations end,
without the steps, with auto-animate on — a good start for the next step of a figure.

▶ next to a step previews it; "▶ Play slide" plays the whole slide (including the morph from the
previous slide). The animations are stored in
`index.html` (a small JSON block per slide) and play in any browser without slidesmith through
the bundled `lib/svg-anim/svg-anim.js` plugin. For decks not made by slidesmith, slidesmith asks
once to add that plugin to `Reveal.initialize({...})`.

### Shapes and drawing

**Shape ▾** in the toolbar adds rectangles (also rounded), squircles, ellipses, triangles,
polygons, stars, lines, arrows and curved arrows, or draws with the **Pen** or **Freehand**. Pick
one, then drag on the slide (Shift: square / 45° lines) or just click for a default size; Esc
cancels.

- **Pen**: click = corner point, drag = curve, click the first point to close the shape; Esc,
  Enter or double-click finishes an open path. **Freehand**: press, draw, release (the stroke is
  smoothed).
- **Design → Shape**: fill and stroke (theme colours follow the deck's theme, plus a colour-blind
  safe palette and any colour), stroke width, dash, opacity, and per shape corner radius,
  smoothing, apex, sides, points/inner radius, arrowheads at both ends, head size and bend.
- Resizing keeps stroke widths, corner radii and arrowheads at their size (Shift keeps the
  proportions). The orange handles on a selected shape change its corner radius or the depth of a
  star; lines have handles for both ends and the bend.
- **Convert to path** turns a shape into a path, and **Edit points…** lets you drag its points and
  handles (double-click a point: corner ↔ smooth).
- **Text**: double-click a shape (or press Enter) and type; colour and alignment are in
  Design → Shape.

Shapes are SVG, so everything in "SVG figures and animation" works for them too: select a shape and
use Inspector → Animate (its layer is "shape"), the per-slide layer state, and auto-animate
morphs between slides. They are plain HTML/SVG with inline styles and look the same without
slidesmith.

### Annotations and scale bars

The **Annotate** part of Shape ▾ has shapes for marking up figures:

- **Curly brace / square bracket**: drag a box; Design → Shape sets the kind (curly, square, round)
  and the side it points to. Drag the orange handle to move a curly brace's tip. Double-click to
  add a label next to the tip.
- **Label callout**: drag from the point you want to annotate to where the text should go, then
  type. The orange handle moves the point; the marker (dot, arrow, none) and an optional frame
  are in Design → Shape.
- **Speech bubble**: a rounded box with a tail; drag the tail's tip.
- **Highlighter**: draw over text or a figure; it stays see-through (Shift: straight stroke).
- **Ring / Hand-drawn ring**: circle something. "Redraw" gives a hand-drawn ring a new shape.
- **Block arrow, double block arrow, chevron**: drag the orange handle to change the shaft and
  head; rotate the shape to point it elsewhere.

**Scale bars**: select a microscopy image (or an inline SVG), Design → Image scale → **Set
scale…**, click both ends of something whose length you know and type it (e.g. `100` `µm`). A
**Scale bar** drawn on the image is then linked to it: type its length (e.g. 50 µm) and the bar
gets the right size; when you resize the image, the bar follows. Dragging a linked bar's end picks
a round value (1, 2, 5, 10…). nm, µm, mm, cm, m and km convert between each other. A scale bar
that isn't on a calibrated image is a plain bar: you size it yourself and its length only sets the
label.

### AI features (optional)

slidesmith uses your Claude subscription through the Claude Agent SDK (no API key):

```sh
claude setup-token
(umask 077; printf '%s' '<token>' > ~/.config/slidesmith/token)
```

Restart slidesmith afterwards. The token is passed to the container as an environment variable.
It is never written to the deck folder, logs or exports. Without it, the ✨ AI tab shows these
steps instead.

AI is only used when you click; every request counts against your Claude plan's usage limits.
One request runs at a time and can be cancelled.

- **Slides** (Inspector → ✨ AI): type an instruction and click **Edit slide** or **New slide
  after**. With an element selected, the instruction focuses on it (remove the "Focus" chip to
  target the whole slide). The suggestion appears on the canvas with a bar above it: **Accept**
  (one undo step), **Reject**, **Refine…** (a follow-up instruction applied to the suggestion) and
  **Show original**. The deck can't be edited while a suggestion is shown.
- **Speaker notes** (notes pane → ✨ AI): Draft from slide, Improve, Shorten or a custom
  instruction. The proposal replaces the editor until you accept or reject it.
- **SVG animations** (Animate tab with an SVG selected → ✨ Suggest animation…): e.g. "make the
  PGCs migrate along the gut to the left one by one". Claude proposes the complete step list for
  that SVG (and new motion paths if needed); ▶ Play slide previews it before you accept.

The model is Opus 5.5 by default; the ✨ AI tab switches to Sonnet 5.5 or Haiku 5.5 (remembered
in the browser, like the recent instructions).

What is sent: the current slide's text and layout (inline SVGs, shapes and embedded images are
replaced by short placeholders and never leave your computer; for animations only the SVG's group
names, sizes and paths), the slide titles of the deck, the theme and the slide size. Speaker notes
are not sent with slide edits. Claude's answer is checked before it is shown: one `<section>`, no
scripts, event handlers or external URLs; figures can be moved, resized or removed but never
changed.

### Export

The deck folder itself already opens offline (`index.html` loads reveal.js from its own `lib/`).
To pass a deck on, use **Export ▾** in the toolbar. Both exports are downloads, the deck is not
changed:

- **Offline folder (.zip)**: one folder with `index.html`, the `lib/` files, theme CSS and assets
  the deck uses. Unused assets and the originals of converted TIFF/PDF files are left out. Decks
  that load reveal.js from a CDN get the bundled copy. Unzip anywhere and open `index.html`.
- **Single HTML file**: styles, scripts, fonts, pictures and media inlined, so it can be mailed
  or put on a USB stick. Math is pre-rendered; code highlighting, speaker notes (S) and SVG
  animations work as in the deck. Above 25 MB the dialog warns (videos make files big).

The dialog lists anything that can't come along: links to the internet (kept, they need a
connection), pictures outside the deck folder, missing files, and in the single file iframes,
external Markdown and background videos. Files that your own scripts load at runtime can't be
detected; add them to the folder by hand.

## Development

```sh
npm install
npx playwright install chromium firefox webkit
npm run dev          # server on :3000 + Vite on :5173, deck folder ./dev-deck
npm test             # unit + HTML round-trip tests
npm run test:e2e     # browser checks (Chromium, Firefox, WebKit)
npm run lint         # ESLint + Prettier + TypeScript
npm run docker:build && npm run test:launcher
```
