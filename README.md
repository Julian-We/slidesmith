# slidesmith

A local, browser-based editor for [reveal.js](https://revealjs.com) presentations. It runs with
the Node on your computer (or, if you prefer, in Docker: see "Running in Docker") and edits the
deck in whichever folder you point it at. Decks stay plain reveal.js HTML that opens without
slidesmith.

Features: slides you drag, resize and rotate freely; text, images (also TIFF and PDF), code with
highlighting, KaTeX math and speaker notes; templates and themes; fragments and auto-animate;
SVG figures whose named groups animate step by step, along paths and across slides; shapes,
arrows, callouts and scale bars; optional AI help through your Claude subscription; export as an
offline folder, a single HTML file or a PDF. See `CLAUDE.md` for the spec and roadmap.

## Requirements

- macOS or Linux with Node 24+ (macOS: `brew install node`)
- Optional: poppler for PDF import (`brew install poppler`; Linux: `poppler-utils`)
- Optional: Docker, to run slidesmith in a container instead (tested with Docker Desktop on macOS
  and Docker Engine on Linux)
- `bash`, `curl`, `git`
- A current Chrome/Edge, Firefox or Safari (tested with Playwright's Chromium, Firefox and WebKit)

## Quick start

```sh
git clone <this repo> slidesmith && cd slidesmith
./install.sh                 # symlinks the launcher into ~/.local/bin
slidesmith ~/talks/my-deck   # the first run builds slidesmith (a minute or two)
```

1. The browser opens slidesmith for the folder. It's empty, so type a title and click **Create
   deck**: `index.html`, `lib/`, `assets/` and `theme/custom.css` appear in the folder.
2. Double-click text on the slide to edit it; drag things to move them, the handles resize and
   rotate. Everything is saved to `index.html` as you go (the toolbar says "Saved").
3. Add slides with **New slide** under the slide list (pick a template), pictures with **Image**
   (or drop them on the slide), and **Shape**, **Code** or **Math** from the toolbar. The toolbar
   buttons are icons: hover one (or tab to it) to see its name. The slide list on the left shows
   thumbnails; the buttons above it switch to titles only. Drag slides there to reorder them.
4. **Present** shows the deck from the current slide; press **S** there for the speaker view.
5. Press **Ctrl+C** in the terminal when you're done. The folder is a normal reveal.js deck: open
   `index.html` in a browser, even without slidesmith and offline.

The launcher binds the editor to `127.0.0.1` on a free port, opens your browser, and stops the
editor on Ctrl+C. slidesmith is built into `~/Library/Caches/slidesmith/` (Linux:
`~/.cache/slidesmith/`, about 800 MB) and rebuilt by itself when the slidesmith sources change,
e.g. after `git pull`. Options: `--yes` (create the folder without asking), `--no-open`,
`--rebuild` (force a rebuild), `--docker` (see below), `--version`, `--help`.

### Running in Docker

slidesmith can also run in a container, which walls it off from the rest of your computer (see
"Privacy and security"). It needs Docker Desktop (macOS) or Docker Engine (Linux) running:

```sh
slidesmith --docker ~/talks/my-deck          # once; the first run builds the image (a few minutes)
echo docker > ~/.config/slidesmith/runtime   # always (delete the file to go back)
```

`--native` runs without Docker for one run even when the file says `docker`. On macOS, Docker
Desktop runs a Linux virtual machine that keeps several GB of memory while it runs; limit it in
Docker Desktop → Settings → Resources (3 GB is plenty for slidesmith) and turn on Resource Saver,
which stops the machine when no container is running.

### Updating and uninstalling

- **Update:** `git pull` in the slidesmith folder. The next `slidesmith <folder>` rebuilds
  slidesmith (or, in Docker mode, the image) by itself.
- **Uninstall:** remove the launcher link (`rm ~/.local/bin/slidesmith`), the build
  (`rm -rf ~/Library/Caches/slidesmith`, Linux `~/.cache/slidesmith`), Docker images if you used
  Docker mode (`docker image ls slidesmith` lists them; `docker image rm slidesmith:<version>`),
  and if you like the config folder `~/.config/slidesmith/` (your token, saved templates and the runtime choice). Your
  decks are untouched.

### Keyboard shortcuts

`⌘` on macOS, `Ctrl` on Linux.

| Keys                               | Action                                                       |
| ---------------------------------- | ------------------------------------------------------------ |
| `⌘Z` / `⇧⌘Z` (`Ctrl+Y`)            | Undo / redo                                                  |
| `⌘S`                               | Save now (it also saves by itself)                           |
| Double-click or `Enter`            | Edit the selected element's text                             |
| `Esc`                              | Stop editing text; again: clear the selection                |
| Arrow keys (`⇧`: 10 px)            | Move the selection by 1 px                                   |
| `Delete` / `Backspace`             | Delete the selection                                         |
| `⌘D`                               | Duplicate the selection                                      |
| `⌘]` / `⌘[` (`⇧`: to front / back) | Bring forward / send backward                                |
| `⌥`-drag (`Alt` on Linux)          | Drag a copy                                                  |
| `⇧` while resizing / drawing       | Keep the aspect ratio / 45° lines                            |
| Slide list: `⌥`+arrows, `Delete`   | Move the slide (up, down, into or out of a stack), delete it |
| While presenting: `S`, `F`, `Esc`  | Speaker view, full screen, overview (reveal.js)              |

Single keys open panels and start tools (not while you type, and not with `⌘`/`Ctrl`/`Alt`):

| Keys      | Action                                                                  |
| --------- | ----------------------------------------------------------------------- |
| `1`–`5`   | Design, Animate, Layers, Setup, AI (the same key again hides the panel) |
| `6`–`8`   | Theme designer, Custom CSS, Edit HTML                                   |
| `T` / `I` | Text box / Image                                                        |
| `S`       | Shape menu                                                              |
| `R` `O`   | Rectangle, Ellipse (drag on the slide, or click for the default size)   |
| `L` `A`   | Line, Arrow                                                             |
| `P` / `F` | Pen / Freehand                                                          |
| `M` / `K` | Math / Code                                                             |

To change them, click the **slidesmith** name → **Keyboard shortcuts…**: click a key, press the
new one (`Backspace` removes it, `Esc` cancels); a key that's already in use asks first. The other
shapes and annotations can get keys there too. **Reset to defaults** undoes all changes. Your keys
are remembered in the browser; the tooltips and the Shape menu show the current ones.

### Appearance

Click the **slidesmith** name at the left of the toolbar → Appearance: **System** (follows your
computer's light/dark setting, the default), **Light** or **Dark**. The choice is remembered in the
browser. It only changes the editor; slides, thumbnails, exports and the PDF look the same.

### The inspector

The column on the right has an icon bar along its edge: Design, Animate, Layers, Setup and AI, then
the theme designer, Custom CSS and Edit HTML. Click an icon (or press its key, see above) to show
that panel; the icon at the bottom (or "Inspector" in the toolbar) hides the panel and leaves only
the icon bar. Drag the column's inner edge to make it wider (the slide list's edge works the same,
and its thumbnails grow with it); double-click an edge to go back to the default width. Widths are
remembered in the browser. Click a section heading to fold it (remembered too); ⓘ next to a
heading shows a short explanation. Design and Animate start with a line naming what you're
editing (e.g. "Image · cells.png", or the slide when nothing is selected).

- **Design**: position, size and rotation of the selected element, align, arrange (front/back),
  duplicate, delete, and alt text for images.
- **Animate**: "Play slide" plays all steps of the slide. Below it: the selected element's
  fragment effect (and the SVG animations of a selected SVG), the slide's build order,
  "Auto-animate from previous slide" and the slide's transition.
- **Layers**: the slide's elements from front to back. Click one to select it; drag or use the
  arrows to change what is drawn on top. With an SVG selected, its named groups are listed below.
- **Setup**: the slide size (16:9, 16:10, 4:3, A4 landscape, 1:1, portrait 9:16 or custom;
  also chosen when you create a deck; changing it scales positioned elements, pictures and
  shapes keep their proportions, text sizes stay), deck-wide slide numbers, navigation arrows,
  progress bar and default transition (written into your `Reveal.initialize({...})` call), and
  the current slide's background colour or image. "Number style: Plain" shows the slide number in
  the theme's colours; it is a marked block in `theme/custom.css` that you can adjust in the
  Custom CSS editor (undoable).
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

- **New slides** come from a template: "New slide" (or "Add slide after" / "Add vertical slide below"
  in a slide's ⋯ menu) opens a picker with previews in your deck's theme. Grey text on a new
  slide is a _placeholder_: double-click it and type. Unfilled placeholders don't show when you
  present. Double-click an image box (or drop an image onto it) to fill it.
- **Save as template…** (slide ⋯ menu) stores the slide in `~/.config/slidesmith/templates/`.
  Optionally its text becomes placeholders; its images are embedded, so the template works in
  any deck (they are copied to that deck's `assets/` on insert). Delete templates in the picker.
- **Editing templates**: in the picker, **Edit** opens one of your templates on the canvas,
  **Edit a copy** does the same with a copy of a built-in (built-ins themselves don't change),
  and **New template** starts from a blank slide. The canvas then shows only the template, in
  your deck's theme and slide size, with all the usual tools; changes are saved to the template
  file automatically and Undo works as usual. Make text a placeholder in Inspector → Design →
  Placeholder (with its prompt), add an empty picture box with **Image placeholder**, and rename
  the template in the bar above the slide. **Done** goes back to the deck, which isn't changed
  (pictures you add are stored in its `assets/` and embedded in the template). Theme, slide size,
  export and other deck settings wait until you're back; SVG animation steps can't be part of a
  template.
- **Theme**: the toolbar dropdown switches between the reveal.js themes (undoable).
- **Design…** opens the theme designer next to the slide: colours (background, text, headings,
  links, selection), fonts for body, headings and code, text sizes, heading style and a
  background gradient or picture, on top of the base theme. Changes show on your slides at once
  and are undoable; blank fields keep the theme's value, and **Reset to base theme** removes
  everything the designer set. Fonts: ten bundled open-licence fonts (Source Sans 3, Inter,
  Lato, Montserrat, Open Sans, Fira Sans, League Gothic, Merriweather, Roboto Slab, Fira Code;
  copied into the deck's `lib/fonts/` when you pick one, so the deck works offline), system
  fonts (look different on other computers) or your own font file (**Add font file…**: woff2,
  woff, ttf or otf, stored in `assets/`; make sure its licence allows embedding). The design is
  a marked block in `theme/custom.css`; your own CSS later in the file still wins (the panel
  says when).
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
- Positions are canvas pixels on 1920×1080, or on the size in `data-template-size="1440x1080"`
  (written when you save a slide from a deck of another size), and are scaled to the deck.
- Images can be data URIs (`data-asset-name="logo.png"` sets the file name in `assets/`).
- Scripts, `on…` attributes and `javascript:` URLs are removed. A file without exactly one
  `<section>` shows up greyed out in the picker, with the reason.

### Steps, code, math and notes

- **Fragments** (step-by-step reveals): select an element and pick an effect under Inspector →
  Animate → "Fragment"; for a list, tick "One by one". Purple numbers on the slide show
  the order. The build order below it lists the steps: reorder them, let two appear together
  ("With previous"), or click a step to see the slide at that point.
- **Auto-animate**: duplicate a slide, move or change things, then tick "Auto-animate from
  previous slide" under Inspector → Animate → Auto-animate. Elements that match are linked with
  a `data-id`; the slide list marks the slide with ↻.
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
already have a stroke. When the next slide has the same SVG and Animate → "Auto-animate from
previous slide" is on, the groups morph from one slide to the next (both directions).
**Duplicate with end state** (slide ⋯ menu or Animate tab) adds a copy of the slide that shows
how its animations end, without the steps, with auto-animate on — a good start for the next step
of a figure.

▶ next to a step previews it; "Play slide" plays the whole slide (including the morph from the
previous slide). The animations are stored in
`index.html` (a small JSON block per slide) and play in any browser without slidesmith through
the bundled `lib/svg-anim/svg-anim.js` plugin. For decks not made by slidesmith, slidesmith asks
once to add that plugin to `Reveal.initialize({...})`.

### Shapes and drawing

**Shape** in the toolbar adds rectangles (also rounded), squircles, ellipses, triangles,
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

The **Annotate** part of the Shape menu has shapes for marking up figures:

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

Restart slidesmith afterwards. The token is passed to the server (in Docker: the container) as an
environment variable.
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
  that SVG (and new motion paths if needed); Play slide previews it before you accept.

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
To pass a deck on, use **Export** in the toolbar. The deck itself is never changed:

- **Offline folder (.zip)**: one folder with `index.html`, the `lib/` files, theme CSS and assets
  the deck uses. Unused assets and the originals of converted TIFF/PDF files are left out. Decks
  that load reveal.js from a CDN get the bundled copy. Unzip anywhere and open `index.html`.
- **Single HTML file**: styles, scripts, fonts, pictures and media inlined, so it can be mailed
  or put on a USB stick. Math is pre-rendered; code highlighting, speaker notes (S) and SVG
  animations work as in the deck. Above 25 MB the dialog warns (videos make files big).
- **PDF (print)**: opens the slides as pages in a new tab (reveal.js's print layout) and then
  the browser's Print dialog; choose "Save as PDF". Pages have the slide size. Choose one page
  per slide (all build steps shown, SVG animations at their end) or one page per build step (an
  animated SVG changes from page to page), and optionally the speaker notes on a page after each
  slide. Chrome and Edge give the best result; set Margins to "None" and turn on "Background
  graphics" if backgrounds are missing. Allow pop-ups if the browser blocks the new tab.

The dialog lists anything that can't come along: links to the internet (kept, they need a
connection), pictures outside the deck folder, missing files, and in the single file iframes,
external Markdown and background videos. Files that your own scripts load at runtime can't be
detected; add them to the folder by hand.

### What slidesmith writes into your deck

Everything stays standard reveal.js HTML. slidesmith adds only what it needs, and plain reveal.js
ignores all of it:

- `data-ss-*` attributes on elements it manages (shapes, inline SVGs, scale bars, placeholders),
  and `data-id` / `data-auto-animate` for auto-animate.
- One `<script type="application/json" class="ss-anim">` block per slide with SVG animations,
  played by `lib/svg-anim/svg-anim.js`.
- `lib/` with the pinned reveal.js, KaTeX and svg-anim files (plus `lib/fonts/` for bundled
  fonts the theme uses, each with its licence), and `lib/versions.json`, which records what
  slidesmith copied. When a newer slidesmith brings newer files, a banner offers
  **Update lib/…**; nothing changes until you click it, files you edited by hand are kept unless
  you tick them, and Undo restores the old files while the editor is open.
- `assets/` for pictures and your font files, and `theme/custom.css`, in which slidesmith only
  edits its own marked blocks (`/* slidesmith: … */`: slide number style, theme designer).
- Inline `style` positions (`position: absolute; left/top/width…`) for things you moved.

Markup it doesn't know (custom elements, attributes, classes, scripts) is kept as it is.

### Privacy and security

- The editor is only reachable from your own computer (`127.0.0.1`); requests from other web
  pages are refused.
- By default the server runs as you, without a container around it. slidesmith itself writes
  only inside the deck folder (every path is checked, never through symbolic links) and the
  templates folder, and the AI calls run with all of Claude's tools switched off. Claude Code's
  working files go into a temporary folder that is deleted on exit, never your `~/.claude`.
- Docker mode (`--docker`) adds a wall: the container sees only the deck folder and
  `~/.config/slidesmith/templates/`, runs without root and with a read-only file system.
- Nothing leaves your computer unless you click an ✨ AI button; see "AI features" for what is
  sent. The token stays in `~/.config/slidesmith/token` and is passed to the server as an
  environment variable; it is never written to the deck, the logs or exports.

## Troubleshooting

- **"Node.js is not installed" / "Node … is too old"**: install Node 24 or newer
  (`brew install node` / `brew upgrade node`), or use Docker mode.
- **"building slidesmith failed"**: the first build downloads packages (needs the internet) and
  about 800 MB of disk; run again to retry, or with `--rebuild` to start over.
- **PDF import unavailable**: install poppler (`brew install poppler`; Linux: `poppler-utils`).
- **"Docker is not running"** (Docker mode): start Docker Desktop (macOS) or the service
  (`sudo systemctl start docker`), or run without `--docker`.
- **"no permission to use Docker"** (Docker mode, Linux): add yourself to the `docker` group
  (`sudo usermod -aG docker "$USER"`, then log out and in) or use rootless Docker.
- **The container can't access the folder** (Docker mode, macOS): Docker Desktop shares `/Users`,
  `/Volumes`, `/private` and `/tmp` by default; a folder elsewhere must be added under
  Settings → Resources → File sharing.
- **SELinux** (Docker mode; Fedora, RHEL): the launcher relabels the deck folder and the templates folder
  (`:z`) so the container may use them; other folders aren't touched.
- **"Saving failed"**: the banner says why (no permission, disk full, folder moved or deleted).
  slidesmith retries by itself and saves as soon as the problem is fixed; **Retry** tries at once.
- **Files in iCloud Drive** (Docker mode) with "Optimize Mac Storage" may be offloaded: Docker
  can't download them, so images or the deck don't load or save ("input/output error"). Keep
  decks you work on downloaded ("Keep Downloaded" in Finder) or outside iCloud Drive.
- **"slidesmith has stopped"** banner: the terminal was closed or Ctrl+C was pressed. Download
  unsaved changes from the banner if it offers that, then run `slidesmith <folder>` again (it
  opens a new tab).
- **"this folder is already open"**: slidesmith runs once per folder; the message has the
  address of the open editor.
- **"index.html was changed outside slidesmith"**: another program changed the file. Reload from
  disk to take its version, or overwrite it with what slidesmith shows.
- **AI**: without a token the ✨ AI tab shows the setup steps. "Usage limit" messages come from
  your Claude plan and say when it resets.
- **Export warnings**: see "Export" above; they list what can't be included.
- **"lib/ has older slidesmith files"**: slidesmith was updated since the deck was made. Update
  to get fixes in the deck's runtime (e.g. SVG animations in PDFs); Setup → "Deck files (lib/)"
  shows the status any time.
- **More detail**: `SLIDESMITH_LOG=debug slidesmith <folder>` logs every request in the terminal.

## Development

```sh
npm install
npx playwright install chromium firefox webkit
npm run dev          # server on :3000 + Vite on :5173, deck folder ./dev-deck
npm test             # unit + HTML round-trip tests
npm run test:e2e     # browser checks (Chromium, Firefox, WebKit)
npm run lint         # ESLint + Prettier + TypeScript
npm run docker:build && npm run test:launcher   # native mode always, Docker mode if it's running
```

GitHub Actions (`.github/workflows/ci.yml`) runs all of these on Ubuntu for every push and pull
request.

The editor's icons are from [Lucide](https://lucide.dev) (`lucide-react`, ISC licence).
