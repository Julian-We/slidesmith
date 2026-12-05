# slidesmith

A locally run web app for creating and editing reveal.js presentations (https://revealjs.com).
It runs in a Docker container and edits presentations in whichever host folder the user points it at.
Single user, local only — no accounts, no multi-user features.

## Working agreement (read first)

- **Never guess on product or architecture decisions.** If something isn't settled in this file, ask the user before implementing it. Present 2–3 options with trade-offs and a recommendation.
- Work in **phases** (see Roadmap). For each phase: propose a short plan → wait for approval → implement → run tests → summarize what changed and how to try it → stop for review.
- When the user makes a new decision, record it under "Decisions log" at the bottom of this file.
- Keep this file current: if a convention, command, or structure changes, update it in the same change.

## Product summary

| Area | Decision |
|---|---|
| Interface | Browser-based editor served by the container on localhost, with live reveal.js preview |
| Authoring | Visual editor with **free positioning** (drag/resize elements on the slide canvas), slide **templates/layouts**, and **AI assistance** |
| AI scope | (1) add or edit a single slide from a natural-language instruction, (2) generate/improve speaker notes, (3) propose SVG group animations from an instruction. No whole-deck generation for now. |
| SVG animation | Import SVG files and animate their sub-groups (`<g id="…">`) — see "SVG import & animation" |
| Storage format | Standard **reveal.js HTML** (`index.html` in the deck folder) that opens in reveal.js without slidesmith |
| Hand edits | Rare. The app may normalize HTML formatting, but must **never drop content** it doesn't understand (unknown elements, attributes, classes, inline styles, custom CSS/JS) |
| Saving | Autosave to disk + in-app undo/redo history |
| Templates | Built-in starter set + user templates from a config folder |
| Export | (1) deck folder with vendored reveal.js + assets that works offline, (2) single self-contained HTML file (everything inlined) |
| Host OS | macOS and Linux |
| Launcher | `slidesmith <folder>` CLI script on the host |

### Required reveal.js features from day one
- Horizontal **and vertical** (nested) slides
- Built-in themes + custom theme / custom CSS
- Fragments and auto-animate transitions
- Syntax-highlighted code blocks (highlight plugin) and math (math plugin with **KaTeX**, vendored; configure the plugin's local path so it never loads from a CDN)
- Speaker notes (`<aside class="notes">`)

## Architecture constraints

### Docker & folders
- The app runs entirely inside a container. The host needs only Docker and the `slidesmith` launcher script.
- `slidesmith <folder>`:
  - resolves the folder to an absolute path (creates it if missing, after confirmation),
  - bind-mounts it into the container at a fixed path (e.g. `/deck`),
  - picks a free port, binds it to **127.0.0.1 only**, starts the container, and opens the browser,
  - on Linux runs the container with `--user "$(id -u):$(id -g)"` so files written to the folder are owned by the user; on macOS (Docker Desktop) verify ownership behaves correctly,
  - stops/removes the container cleanly on exit (Ctrl+C).
- If the folder is empty, the app offers to create a new deck; if it contains an `index.html` reveal deck, it opens it.
- The app must only write inside the mounted deck folder (plus its own config volume). Never write outside it.
- reveal.js and all plugins are **vendored/pinned** (no CDN at runtime) so the app and exported decks work offline. Pinned: reveal.js **6.0.2**, KaTeX **0.19.1** (exact versions in `package.json`; copied by `scripts/copy-vendor.mjs`).

### Deck folder layout (confirmed)
```
my-deck/
  index.html          # the reveal.js presentation (source of truth)
  assets/             # images and other media added via the editor
  theme/custom.css    # optional user CSS
  lib/                # pinned reveal.js + plugins + KaTeX + svg-anim runtime (~4.5 MB),
                      # so index.html opens offline from disk without slidesmith
```
- **No `.slidesmith/` folder.** Any metadata the app needs lives in `index.html`.
- The server copies missing `lib/` files from its vendored copy when it creates a deck or when the user adopts the bundled reveal.js. It never overwrites existing files (upgrade policy: see Open decisions).

### Visual editor with free positioning
- reveal.js scales a fixed-size slide canvas (`width`/`height` config). Free positioning must use coordinates relative to that canvas (absolute positioning inside the slide) so layouts scale correctly in presentation mode.
- Default canvas: **1920×1080 (16:9)**; reveal config `width: 1920, height: 1080, center: false`. Positioned elements use `position:absolute; left/top/width` in canvas pixels (whole px); images and other media also store `height`, text elements keep `height: auto` so they grow with their text. Rotation is `transform: rotate(Ndeg)`; stacking order is `z-index` (never DOM order, which decides fragment and reading order). May become a per-deck setting later.
- slidesmith edits inline `style` attributes as text and only touches the declarations it owns (`position, left, top, width, height, transform, z-index`, plus `max-width/max-height: none` on positioned media); everything else in the attribute stays byte for byte.
- Edited slides must still be valid reveal.js markup; fragments, auto-animate (`data-auto-animate`, `data-id`), and notes must survive editing.

### HTML round-tripping
- Parse `index.html` into a DOM, edit the DOM, serialize back. Do not regenerate the whole file from an internal model in a way that loses unknown markup.
- Add round-trip tests: load fixture decks containing custom markup → save → assert nothing semantic was lost.

### AI integration (Claude via the user's Pro subscription)
- Use the **Claude Agent SDK** authenticated with the user's Claude subscription — no Anthropic API key. The user generates a token on the host with `claude setup-token`; it reaches the container as `CLAUDE_CODE_OAUTH_TOKEN`.
- The token is stored in the user's host config (e.g. `~/.config/slidesmith/`), passed in by the launcher, and **never** written to the deck folder, logs, or exported files.
- AI calls are used as a text transformer: send the current slide's HTML (and deck theme/context) plus the instruction, get back slide HTML or notes. Disable all agent tools (no shell, no file access, no web) for these calls.
- Validate/sanitize AI output before inserting it (well-formed HTML, no `<script>`, stays within one `<section>`). Show it as a preview the user accepts or rejects; accepted changes go on the undo stack.
- Usage counts against the user's subscription limits: no background or automatic AI calls; only on explicit user action. Handle rate-limit/auth errors with a clear message in the UI.

### SVG import & animation
Typical use: a scientific illustration (e.g. an embryo drawn in Affinity) where named groups such as `PGCs` (a cluster of cells) are animated step by step during the talk.

**Import**
- The user adds an `.svg` file to a slide. The original file is kept in `assets/`; the SVG is **inlined** into the slide's HTML so its groups can be addressed (an `<img>` tag can't be animated per group).
- Sanitize on import: remove `<script>`, event-handler attributes, and external references; keep everything else (including editor-specific namespaces such as `affinity:` attributes) untouched.
- Prefix the SVG's ids per inlined instance (e.g. `svg1-PGCs`) so that several SVGs on a page can't collide, while showing the original ids in the UI. The prefix must be stable so the same SVG on consecutive slides keeps matching ids (needed for cross-slide animation).
- SVGs from design tools often wrap content in transform matrices (Affinity adds an outer `matrix(...)` group). All positions, paths, and motions must be computed in the correct coordinate system (account for nested transforms, e.g. via `getCTM()`), not in raw attribute values.
- The inlined SVG is a normal positioned element in the free-positioning editor (move/resize as a whole).

**Animation targets**
- Any `<g>` with an id, and optionally the individual child elements of a group (e.g. each cell inside `PGCs`), so effects can be **staggered** ("one by one").

**Animation types** (all required)
- Appear / disappear / highlight (fade, opacity, outline/glow)
- Transform & style: move to a position, scale, rotate, change fill/stroke color or opacity
- Motion along a path: either a path that already exists in the SVG or one the user draws in the editor
- Looping / continuous: e.g. pulsing or wiggling while the slide is shown

**Triggers** (all required)
- **On click (steps)**: integrates with reveal.js fragment order, so SVG steps and text fragments interleave on one slide; stepping backwards reverses the animation.
- **On slide entry**: plays automatically when the slide becomes visible (with optional delay).
- **Across slides**: the same SVG on consecutive slides; groups morph from their state on slide N to slide N+1 (auto-animate style). Moving backwards reverses.

**Editor UI**
- When an SVG is selected, show a **layer tree** of its groups (by original id, expandable to children). Selecting a layer highlights it on the canvas.
- A side **animation panel** lists the selected group's animation steps: type, trigger, duration, easing, delay, stagger. Steps can be reordered, previewed, and deleted. Changes go on the undo stack.
- "Play slide" preview button runs the slide's full animation sequence in the editor.

**AI**
- The AI receives the SVG's group structure (ids, hierarchy, bounding boxes, existing paths) plus the instruction (e.g. "make the PGCs migrate along the gut to the left one by one") and returns animation steps in the app's animation format — not raw JS. The user previews and accepts/rejects them as with slide edits.

**Storage & portability**
- Animation definitions must be stored in the deck's `index.html` (e.g. as data attributes or a JSON block) so they survive round-tripping, and the deck must still play its animations **without slidesmith** — in the offline folder export and the single-file export.
- Simple fade/step effects should map onto native reveal.js fragments where possible; path motion, looping, and cross-slide morphs use the **`svg-anim` runtime**: our own zero-dependency reveal.js plugin built on the **Web Animations API** (no GSAP, whose licence restricts no-code animation tools), shipped in `lib/svg-anim/`.
- Animation definitions are stored as one `<script type="application/json" class="ss-anim">` block per `<section>`. Only slidesmith writes these blocks, from schema-validated data; AI output must still never contain `<script>`.
- Click steps: the runtime uses hidden placeholder fragments (`<span class="fragment" data-fragment-index="n" data-svg-step="…">`) so SVG steps interleave with text fragments; backwards = `animation.reverse()`/seek.

### Templates
- **Built-in templates** (`templates/NN-name.html`, number = order): Title, Section header, Title + bullets, Two columns, Image + caption, Quote, Code, SVG figure + caption, Blank. All **positioned** (`left/top/width` on 1920×1080; scaled to other canvas sizes on insert).
- **User templates** live in `~/.config/slidesmith/templates/`, mounted read-write at `/config/templates` (the only writable place besides the deck). The editor can save a slide as a template there.
- **Format:** one `.html` file per template containing exactly one `<section>`; optional `data-template-name` (else the file name). Text placeholders: `data-placeholder="Prompt"` on an empty text element (prompt shown only in the editor). Image placeholder: empty `<div data-ss-image-placeholder="Image">` with a positioned box. Images in user templates are embedded as data URIs and moved to `assets/` on insert. Templates are sanitized on load (no `<script>`, `on*`, `javascript:` URLs).
- New decks' `custom.css` hides empty placeholders in the presentation (`[data-placeholder]:empty { display: none }`).

### Export
- **Folder export**: copy the deck with vendored reveal.js, plugins, theme, and assets into a target folder; opening `index.html` from disk must work offline.
- **Single-file export**: one HTML file with JS, CSS, fonts, and images inlined (data URIs). Warn when the result gets very large.

## Tech stack

**Stack (approved 2026-12-02):** TypeScript everywhere.
- **Runtime:** Node 24 LTS (Docker image `node:24-bookworm-slim`); npm workspaces.
- **Backend:** Fastify 5 + `@fastify/static`; bundled with esbuild into `packages/server/dist/`.
- **Frontend:** React 19 + Vite 8. The editor edits the **real reveal.js DOM in a same-origin iframe** (the editor is the preview); **Moveable** for drag/resize/rotate handles, with pointer deltas divided by `Reveal.getScale()`.
- **Deck model:** `@slidesmith/deck-core`. It parses `index.html` into a DOM with standard DOM APIs (browser `DOMParser`, or jsdom/parse5 in Node), the editor edits that DOM in place, and `serializeDeck()` writes it back. Undo/redo stores per-slide HTML snapshots.
- **SVG animation:** `@slidesmith/svg-anim` (Web Animations API, zero dependencies, IIFE global `SlidesmithSvgAnim`).
- **AI:** `@anthropic-ai/claude-agent-sdk` `query()` with `tools: []`, `settingSources: []`, `maxTurns: 1`, `persistSession: false`; token only via the `CLAUDE_CODE_OAUTH_TOKEN` env var.
- **Tests:** Vitest (unit, round trips under jsdom); Playwright (Chromium, Firefox, WebKit) for anything that needs real layout; bash integration test for the launcher; ShellCheck.
- **Lint/format:** ESLint (typescript-eslint) + Prettier; TypeScript 6.0 `strict` + `noUncheckedIndexedAccess` (typescript-eslint does not support TS 7 yet).

**Commands**
| Task | Command |
|---|---|
| Install | `npm install` (then once: `npx playwright install chromium firefox webkit`) |
| Dev (server :3000 + Vite :5173, deck in `./dev-deck`) | `npm run dev` |
| Build everything (+ vendor copy into `build/vendor`) | `npm run build` |
| Unit tests | `npm test` |
| Browser tests (builds first; Playwright, 3 browsers) | `npm run test:e2e` (one browser: `npx playwright test --project=chromium`) |
| Lint + format check + typecheck | `npm run lint` |
| Shell lint (needs `shellcheck`) | `npm run lint:sh` |
| Docker image | `npm run docker:build` (tag `slidesmith:<version>`) |
| Launcher integration test (needs Docker) | `npm run test:launcher` |
| Run launcher from the repo | `bin/slidesmith [--no-open] [--yes] [--rebuild] <folder>` |
| Install launcher | `./install.sh` (symlink into `~/.local/bin`) |
| Opt-in AI check (one subscription call) | `npm run spike:ai` |

**Repo structure**
```
bin/slidesmith            # launcher (bash 3.2-compatible)
install.sh                # symlinks the launcher into ~/.local/bin
Dockerfile                # multi-stage; runtime runs as non-root, read-only root fs
packages/
  deck-core/              # parse/serialize, slide listing, DOM snapshots, style.ts (inline-style
                          # text editing), layout.ts (boxes, freeze, z-order, align, duplicate),
                          # slide-ops.ts (add/duplicate/delete/move slides), templates.ts (parse,
                          # instantiate, slide→template, image placeholders), theme.ts (theme +
                          # custom.css links), sanitize.ts, reveal-init.ts (enable plugins: acorn +
                          # text edits), reveal-config.ts (Setup options in the init script),
                          # format.ts (indented insertion, Format), fragments.ts, notes.ts, code.ts, math.ts, auto-animate.ts,
                          # anim-schema.ts (ss-anim format + validation), svg-import.ts (sanitize,
                          # prefix ids, per-copy defs, layer tree), svg-anim-model.ts (steps ↔
                          # JSON block, placeholders, native fades), svg-layers.ts (layer state,
                          # motion paths, end state), shapes.ts (shape markup, parameters, style,
                          # text, rendering), shape-geometry.ts (pure geometry incl. annotations),
                          # scale.ts (image calibration, scale bars), path-data.ts (M/L/C/Z
                          # anchors, freehand fit),
                          # history (isomorphic)
  svg-anim/               # runtime reveal plugin (IIFE global SlidesmithSvgAnim → dist/svg-anim.js):
                          # state.ts (pure state sequence, runs, timings), runtime.ts (Web Animations
                          # per slide), plugin.ts (reveal events + editor API), matrix/geometry
  server/                 # Fastify app (src/app.ts), deck-files.ts (all deck writes, resolveInside),
                          # pdf.ts (PDF → SVG with poppler),
                          # template-files.ts (built-in + user templates), config, spike-ai.ts
  editor/                 # React + Vite SPA: session/DeckSession.ts (model, history, autosave),
                          # preview/PreviewController.ts (iframe preview + inline editing),
                          # preview/SelectionController.ts (Moveable selection/drag/resize/rotate),
                          # preview/geometry.ts, preview/thumbnail.ts (template thumbnails, placeholder
                          # CSS), preview/rich.ts (highlight + KaTeX after patches), preview/badges.ts
                          # (step badges, step preview), preview/svg-tools.ts (surfaces, pen,
                          # freehand, shape draw, point handles, path points, offset drag),
                          # katex.ts, image-import.ts (TIFF → PNG, accept lists),
                          # session/merge-hint.ts, components/ (Toolbar, ShapeMenu, PdfPageDialog,
                          # SlideList, TemplatePicker, SaveTemplateDialog, CssEditor, HtmlEditor,
                          # NotesPane, CodePanel, MathDialog, PluginDialog, …; inspector/: Inspector,
                          # DesignTab, AnimateTab, BuildOrderList, LayersTab, SetupTab, SvgAnimPanel,
                          # SvgLayerTree, SvgLayerPanel, ShapePanel, ScaleGroup, TiffGroup, fields)
scripts/                  # copy-vendor.mjs, dev.mjs, spike-ai.sh, source-hash.sh (image rebuild check)
templates/                # built-in templates (NN-name.html)
tests/
  fixtures/               # embryo.svg, decks/*.html (kitchen-sink, minimal, malformed),
                          # make-files.ts (generated TIFF/PDF test files)
  e2e/                    # Playwright specs + spike pages + static server;
                          # e2e/editor/ runs the real built server with a temp deck folder per test
  launcher/run.sh         # launcher integration test
```
Unit tests live next to each package in `packages/*/test/*.test.ts`.

**Code style / conventions**
- ESM everywhere; relative imports without extensions (`moduleResolution: bundler`).
- Workspace packages export TypeScript source (`exports: ./src/index.ts`); bundlers (Vite, esbuild, Vitest) compile them. No per-package emit step.
- Exact dependency pins (`.npmrc` `save-exact=true`).
- Server binds to `127.0.0.1` by default; only the container sets `HOST=0.0.0.0` (the launcher publishes on 127.0.0.1).
- Never log or persist `CLAUDE_CODE_OAUTH_TOKEN`; `HOME` in the container is on a tmpfs.
- Prettier formatting (single quotes, width 100); run `npm run format`.

### Technical notes (verified in Phase 0)
- **Serializer quirks handled in `serializeDeck()`:** (1) the HTML parser drops one leading newline in `<pre>`/`<textarea>`/`<listing>` and the serializer doesn't write it back, so it is re-added before serializing (otherwise every save loses a newline); (2) anything written after `</html>` (even a newline) is moved into `<body>` by the parser, so nothing but top-level comments is written there.
- **Allowed normalization:** the parser repairs invalid markup (e.g. `<div>` inside `<p>`, a missing `<tbody>`), as every browser does. Text and elements are kept and the result is stable after the first save. An unescaped `</section>` inside `<code>` closes the section in real browsers too.
- **reveal.js 6 scaling:** always `transform: translate(-50%,-50%) scale(S)` on `.slides` (never `zoom`); the scale is rounded to 2 decimals.
- **Moveable** rounds resize results to whole canvas pixels.
- **SVG transforms:** a CSS transform on an SVG element *replaces* its `transform` attribute, so animation keyframes are explicit `matrix()` values = `translate(Δ) · base` with `transform-box: view-box; transform-origin: 0 0`. Use `getCTM()` (relative to the root `<svg>`), never `getScreenCTM()`.
- **Firefox** includes strokes in `getBoundingClientRect()` for SVG elements (Chromium/WebKit don't). For geometry, use `getBBox()` + CTMs, not client rects.
- **Shared SVG ids (Phase 5a spike, `tests/e2e/svg-spike.spec.ts`):** with the same SVG on several slides, `url(#…)`/`href="#…"` resolve to the *first* element with that id in the document; once reveal hides that slide (`display:none`, beyond `viewDistance`) gradients/clip paths/markers stop rendering in Chromium and Firefox. Referenced definitions therefore get per-copy ids (`…--c2`); group ids (animation targets) stay shared across slides. Native reveal fragments on transformed `<g>` keep their position (opacity only: fade-in/out). CSS `filter: drop-shadow()` on SVG groups doesn't render in WebKit: glow uses an SVG `<filter>` (added by the runtime) whose `feFlood` `flood-opacity` is animated.
- **embryo.svg:** the `PGCs` children have no ids; give them stable generated ids at import (e.g. `svgN-PGCs--1`). There is no gut path; motion along the gut needs a path the user draws or the AI proposes.
- **Vendored layout:** `lib/reveal/` (reveal.js `dist/` without `.mjs`/typings) and `lib/katex/dist/` (reveal's math plugin loads `<local>/dist/katex.min.css` etc.; only `woff2` fonts, `auto-render`, `mhchem`). About 4.5 MB, mostly theme CSS with embedded fonts.
- **Server security:** requests are only served for `Host` = `127.0.0.1`/`localhost`/`[::1]` (blocks DNS rebinding); non-GET requests with a foreign `Origin` or `Sec-Fetch-Site: cross-site` get 403 (CSRF); only JSON bodies are parsed. All disk writes go through `deck-files.ts`: paths are resolved inside the deck folder and every component is `lstat`-checked (no writes through symlinks); `index.html` is written atomically (temp file + rename, file mode kept); `lib/` files are copied with `COPYFILE_EXCL` (never overwritten).
- **Saving:** `PUT /api/deck/source {html, baseVersion, force?}`; the version is the SHA-256 of the file bytes. A different on-disk version → 409 and a Reload/Overwrite banner. Writes are serialized server-side.
- **Editor model:** the editor keeps an inert `DOMParser` document as the source of truth; the preview iframe (`srcdoc`) renders a clone with `<base href="/deck/">`, a `data-ss-node` id on every element (mapping back to the model), and a shim after the reveal.js `<script>` that forces `hash:false, fragments:false, transition:'none', autoAnimate:false` and resolves `window.__slidesmithReady`. Decks loading reveal.js from elsewhere get `/vendor/reveal/` in the preview only. The preview is never serialized. reveal's auto-animate is off in the preview: after a structure patch it would animate from the removed old slide (empty computed styles) and throw inside `Reveal.slide()`. Session change listeners are isolated (`emit` catches and re-throws asynchronously), so a failing preview patch can't skip the autosave.
- **Inline editing:** leaf text blocks (`findEditableBlocks`) become `contenteditable`; edits are cleaned (`cleanEditedHtml`: original attributes restored, browser-added `span`/`font`/trailing `<br>` removed) and committed after 1 s idle, on blur, before undo and on slide change. reveal 6 ignores its shortcuts while a contenteditable has focus. Undo entries: `slide` (one slide's inner HTML, patched in place), `slides` (the `.slides` container, preview rebuilt), `document` (whole file, e.g. adopting bundled reveal.js).
- **Playwright on macOS:** `End` does not move the caret in Firefox/WebKit; tests set the selection directly (`caretNearEnd`).
- **Moveable in the preview:** the UMD build is served as `/preview/moveable.min.js` (Vite plugin, preview only) and injected into the `srcdoc`; `new Moveable(iframeBody)` runs inside the scaled document, so deltas come out in canvas px. Its gesture library only treats events whose type contains "mouse" as mouse input, so selection listens to `mousedown` (capture) and never calls `preventDefault()` (text selection is blocked with `user-select` instead). Selecting and dragging in one press: `dragStart(e)` right after `waitToChangeTarget()` resolves (an extra animation frame loses quick drags in WebKit), and only while the button is still down (otherwise the drag stays active and the element follows the mouse). Moveable's property getters return the *rendered* props, which lag behind the setters, so `SelectionController` compares against the values it last set. Snapping uses `.slides` (exactly width×height) as the canvas, not the slide `<section>`. Moveable's rotation cursor (`alias`, the shortcut arrow on macOS) is replaced by an SVG rotate cursor in the preview CSS. Tests reach the instance as `window.__slidesmithMoveable`.
- **Freeze measuring:** `left/top` = `offsetLeft/Top` − margin (layout values, unaffected by reveal's scale); `width/height` = the resolved computed value for the element's `box-sizing`, rounded **up** so text doesn't re-wrap. Pinning happens in the preview on press; the deck gets freeze + final box in one undo step on release (a click without movement reverts the pin).
- **Theme size limit on media:** every reveal.js theme has `.reveal img, video, iframe { max-width: 95%; max-height: 95% }`, relative to the slide `<section>`, which with `center: false` is only as tall as its flow content (0 px once everything is positioned). Positioned media therefore get `max-width: none; max-height: none` (on insert, `setBox`, and for already positioned media when a slide is frozen); without it images are squashed or vanish.
- **srcdoc + `<base>`:** browsers fetch a srcdoc document's stylesheets/scripts once before applying `<base>` (root-relative 404s), so the preview copy rewrites relative `link[href]`/`script[src]` to `/deck/…`.
- **Assets:** `POST /api/assets` (`application/octet-stream`, file name URI-encoded in `x-slidesmith-filename`): name sanitized, extension allowlist (images + `tif/tiff/pdf` originals) + magic-byte check, written with `wx` via `deckPath()`, same name + same bytes → reused, otherwise `-2`, `-3`…. `.svg` files under `/deck/` are served with `Content-Security-Policy: sandbox; default-src 'none'; …`. `GET /api/deck/version` serves the focus check.
- **e2e:** every editor test fails on an uncaught page error (auto fixture `failOnPageErrors`).
- **Synthetic paste:** only Chromium passes files in a constructed `ClipboardEvent`; the paste e2e step runs in Chromium only.
- **Image rebuilds:** `scripts/source-hash.sh` hashes the build inputs (Dockerfile, package files, root tsconfigs, `packages/` without `node_modules`/`dist`/`test`, `scripts/`, `templates/`; paths + contents, ~0.4 s). The image carries it as label `org.slidesmith.source-hash` (build arg `SLIDESMITH_SOURCE_HASH`, set by the launcher and `npm run docker:build`); the launcher rebuilds when the label differs. If the Dockerfile starts using other files, add them to the script.
- **Templates (Phase 3):** the server has no DOM parser: it lists template files as text (`GET /api/templates`; built-ins from `SLIDESMITH_BUILTIN_TEMPLATES_DIR`, user templates from `SLIDESMITH_TEMPLATES_DIR`, `.html` only, lstat-checked) and on save only refuses `<script` / requires `<section`. The editor parses and sanitizes (`parseTemplate` → `sanitizeFragment`) before showing or inserting anything. Template file names: NFC, letters/digits/`._ -`, max 80 chars; same name → 409 unless `overwrite`. Dev and e2e use `dev-templates/` / a temp folder, never `~/.config`.
- **Template thumbnails:** one srcdoc iframe per card with the deck's head stylesheets (absolute `/deck/…` URLs, or `/vendor/reveal/` for external reveal) and no reveal.js; the section is forced visible on a 1920×1080 `body.reveal-viewport` scaled with `transform`. The picker buttons carry `aria-label` = template name (otherwise the iframe title becomes part of the accessible name).
- **Placeholders:** the prompt is CSS only (`:empty::before { content: attr(data-placeholder) }`, `PLACEHOLDER_CSS` in the preview and thumbnails) and never written into the text. `custom.css` of new decks hides `[data-placeholder]:empty`; the editor overrides it with `display: revert !important`. Sidebar titles of unfilled template slides show the prompt in parentheses.
- **Custom CSS:** `GET/PUT /api/deck/custom-css` (version = SHA-256, 409 on conflict, atomic write, creates `theme/`). The preview reloads the stylesheet by cache-busting the link (`?ss-v=N`, preview only). Theme rules use `.reveal h1` etc., so user CSS needs at least that specificity to win (a bare `h1 {}` loses).
- **Plugins (Phase 4):** `enablePlugins()` finds exactly one `Reveal.initialize(...)` in a classic inline script (acorn), refuses ES modules, `new Reveal`, several calls, non-literal configs, spreads and a non-array `plugins`, and inserts `plugins`/`katex` entries as text in the existing style (indentation, trailing commas). Plugin `<script>`s go after the last reveal script before the init script; the highlight stylesheet (monokai) after the theme link. The session dry-runs on a clone before calling `ensureLib` (nothing is copied for decks it can't edit). `RevealMath` without `.KaTeX` is MathJax: no `katex` option is added then.
- **Verified:** the speaker view (notes plugin), KaTeX (`local: 'lib/katex'`) and highlight work from `file://` in Chromium, Firefox and WebKit, with no requests leaving the machine.
- **Preview rendering:** the plugins render once at start-up (KaTeX asynchronously, possibly after ready). `rich.ts` repeats it for patched slides: `getPlugin('highlight').highlightBlock()` (after `data-trim`) and `renderMathInElement` with reveal's KaTeX defaults + `config.katex`. Highlight steps (`data-line-numbers="1|2"`) are not stepped through in the editor: the clones the plugin appends are removed. A text block with rendered math gets its source back (`innerHtmlOf` + `stamp`) when editing starts and is re-rendered on stop. Code is stored as text (`textContent`, escaped in the file); code with markup is read-only in the code panel.
- **Preview readiness:** the shim posts `{type: 'slidesmith-preview-ready', token}` to the editor once `Reveal.initialize` resolves; the editor never waits for the iframe's `load` event (it waits for every image/font, and one request that never finishes, e.g. an iCloud-offloaded file read through Docker, kept the preview "loading" forever and edits only showed after a reload). After 10 s without the message the error banner shows, but a late message still finishes the rebuild; edits made meanwhile trigger one more rebuild (`loading` flag, separate from the shown state).
- **Preview loading race:** changes that arrive while a rebuild is loading (e.g. enabling plugins, then inserting a code block) set `staleWhileLoading`, and the preview rebuilds once more when ready (the srcdoc copy was taken before the change).
- **Fragments:** step order follows reveal's `sortFragments` (indexed first, ascending, gaps closed; then unindexed in document order) plus one step per extra code highlight step (clones start at the code block's index). `setFragmentOrder` writes 0-based indices on all fragments of the slide, or removes them all when the order equals document order. Effect `fade-in` = plain `fragment` class. Badges and the step preview (`data-ss-future`, dimmed) live in a layer on `.reveal`, editor only.
- **Auto-animate:** "from previous slide" = this and the previous leaf slide both have `data-auto-animate` and this one has no `data-auto-animate-restart`. Turning it on/off adds restart attributes where needed so neighbouring pairs keep their behaviour; matching top-level elements (same tag + text, same media `src`, or inline SVGs with the same `data-ss-svg` prefix) get a shared `data-id` (`ss-aa-N`); an unmatched SVG would be faded in as a whole by reveal.js. Duplicate with end state pairs them even when auto-animate was already on. It is a `slides` history entry (two sections change).
- **Notes pane:** contenteditable in the editor page; existing elements are mapped back with `data-ss-node` like preview text blocks, so `cleanEditedHtml` keeps their attributes. Paste is plain text. `data-notes` (attribute on the section) is edited as text through a `slides` entry, because `editSlide` only compares the slide's inner HTML. Chromium/WebKit serialize `<` in attribute values as `&lt;`.
- **Inspector:** right sidebar (open/closed and the last tab in `localStorage`); Edit HTML, Custom CSS and the code panel replace it while open. Section attributes (background, `data-transition`) are `slides` history entries like `data-notes`. Layers lists flow children first (document order), then positioned ones by z-index; restacking a flow slide freezes it in the same undo step (`SelectionController.restack` → `setZOrder`).
- **Setup options:** `reveal-config.ts` reuses the acorn helpers of `reveal-init.ts`; it replaces a literal value or appends `name: value` in the existing style (quotes, indentation). Non-literal values are shown disabled; decks whose init script can't be edited get the reason. The preview shows slide numbers, controls and progress as configured (transitions stay off).
- **custom.css blocks:** Setup → Number style adds/removes a block delimited by `/* slidesmith: slide number … */` … `/* end slidesmith: slide number */` (`custom-css.ts`); nothing else in the file is touched, a block without its end marker is refused. The file is re-read right before writing (version check), and the edit is not on the undo stack (like the CSS editor). The `.slide-number` sits outside the scaled `.slides`, so its sizes are screen pixels.
- **Formatting:** `insertChildIndented` uses the whitespace already between a parent's children, or the parent's indentation + 2 spaces (an empty `<section></section>` gets its closing tag on its own line). `formatSlide` only re-indents elements whose children are all block-level elements (any element directly in a slide), never text blocks, `pre`/`code`/`svg`/`math`/`script`/`style`/`template`; idempotent. Built-in templates are excluded from Prettier (`.prettierignore`) so tags stay on one line.
- **SVG import (Phase 5a):** `.svg` files (picker, drop, paste, image placeholder) are uploaded to `assets/` and inlined by `importSvg` (sanitize → viewBox ensured, width/height removed → ids prefixed `svgN-…`, children of named groups get `group--n`, `<style>` rules scoped to `[data-ss-svg="svgN"]`); `data-ss-svg` = prefix, `data-ss-src` = original file. The same `src` on another slide reuses the prefix (cross-slide matching); a second copy on the same slide, or duplicating the element, gets a new prefix. Duplicating a slide keeps SVG ids and gives referenced definitions per-copy ids (`uniquifySvgDefs`). "Make animatable" (Animate tab, `<img src="….svg">`) fetches the file and keeps style/class/alt (→ `aria-label`). Deleting an SVG prunes steps whose target is gone.
- **Animation model:** `svg-anim-model.ts` keeps three sources in sync: the JSON block (runtime steps, always in play order), one hidden placeholder `<span class="fragment" data-svg-step>` per click run (its `data-fragment-index` is the click position, shared with text fragments) and native fades (`class="fragment"`/`fade-out` on a group: a lone click fade/appear/disappear without duration/delay/easing/each). Native ↔ runtime conversions keep the step's place in the build order. Build-order reorders call `syncAnimOrder`. Native step ids are `native:<targetId>`.
- **svg-anim runtime:** a pure state sequence (`state.ts`: `sequence[k]` = states after k steps; the first appear/disappear of an element decides whether it starts hidden) plus per-element "hold" animations (`fill: forwards`) of the current state; a run plays its changed elements on top and is replaced by holds when done; backwards = the same animations `reverse()`d. Transforms are `translate·rotate·scale` about the bbox centre (parent space) × the element's own matrix; `move.by` is mapped from root units into the parent space (probe `<g>` for root→viewport, so `preserveAspectRatio` counts). Colours animate `fill`/`stroke` on the shapes inside the target. Consecutive entry steps form one run (each timed from slide entry). Coming back to a slide shows the state for its visible placeholders at once. Uses `fragmentshown/hidden`, `slidechanged`, `ready`.
- **Fragments in the preview:** with `fragments: false` reveal.js adds `visible` to every fragment only once, at start-up; `patchSlide`/`patchStructure`/`patchAttributes` re-add it (`showFragments`), otherwise fragments edited after load are invisible in the editor and Play can't reveal them.
- **Pictures outside the deck folder** (`/Users/…`, `file:`, `../`, see `isOutsideDeckUrl`) work from `file://` but not in slidesmith (the container only sees the deck folder). For SVGs the Animate tab explains this and "Choose SVG file…" copies the file into `assets/` and inlines it. Make animatable gives SVGs in the normal flow `width`/`height` attributes (natural size), because an inline SVG without a size fills the slide width.
- **Editor previews:** the shim adds `svgAnim: { manual: true }`; decks without the plugin get `/vendor/svg-anim/svg-anim.js` in the preview only. `SlidesmithSvgAnim.editor` (`runs/show/play/reset`) drives the build-order step preview (SVG states included), ▶ per step, **Play slide** (`html.ss-playing`: later fragments at opacity 0, steps played in order, reset at the end or on any change) and the Move-step canvas drag (window capture listener; drag shown with the CSS `translate` property in the parent's units, committed as root units; re-attached after every change). The build order calls `showStep(null)` after every change, so it only resets SVG states that a step preview set (`stepPreview`); Play ends the drag mode. Badges of click runs sit on the target group.
- **svg-anim in decks:** new decks load `lib/svg-anim/svg-anim.js` + `SlidesmithSvgAnim`. Other decks get it from `enablePlugins(doc, ['svgAnim'])` (separate from the code/math/notes set) through the plugin dialog on the first "Add animation" or runtime conversion; its script path is deck-relative, not under the reveal folder.
- **Loops (Phase 5b spike, `tests/e2e/loop-spike.spec.ts`):** a looping animation with `composite: 'add'` composes over the replace-mode hold transform in all three browsers, but additive *opacity* below the base is clamped in Firefox and WebKit, so **blink** replaces the opacity (keyframes computed from the current state). Loops are re-created after every hold change (`set()`/runs) so they stay on top, keeping their `currentTime`; they stop when stepping back past their step or leaving the slide. Wiggle/spin/pulse pivot on the centre of the content *as shown at that step* (`displayedBox`: children's step + layer transforms applied, recursively), not the original bbox: after a "one by one" path the cells of a group have moved while the group itself hasn't.
- **Motion paths:** a path step samples the path (64 points by length) into keyframes in root SVG units (`path.getCTM()` relative to the root probe). Relative = displacement `p(t) − p(0)`; snap = the element's centre (layer + earlier steps) goes onto `p(t)`; orient adds the tangent angle minus the start angle. `state.ts` gets the end change through `Resolver.pathDelta`. Drawn paths: `<path id="svgN-ss-path-k" data-ss-motion-path fill="none" visibility="hidden">` at the end of the root SVG (`addMotionPath`); unused ones are pruned with their last step (`pruneMotionPaths`). `motionPaths()` lists drawn paths, then named shapes (not generated `--n` ids).
- **Root `<svg>` CTM:** browsers disagree on what an `<svg>`'s own `getCTM()` includes (Firefox leaves out its viewBox), so `parentCtm()` measures a root-level parent's space with a temporary child `<g>`.
- **Layer state (cross-slide):** `writeLayerState` (deck-core) writes `transform` (measured in the preview by `SlidesmithSvgAnim.editor.layerTransform`: needs the bbox), `opacity`, per-shape inline `fill` (stroke-only shapes skipped) and `stroke` (only shapes with a computed stroke: the editor measures them in the preview as indices into `layerShapes()`, the same order on both sides; without a measurement, strokes declared on the shape or a parent count), keeping originals in `data-ss-orig-transform/-opacity/-fill/-stroke` and the state in `data-ss-state`; the identity state restores the markup byte for byte. The runtime composes step states onto the layer state (`compose`) and computes everything from the originals (`measureElement`; the original fill/stroke is measured by temporarily restoring the inline value). The runtime's morph also follows `autoAnimate: false`. Morph: on `slidechanged` between an auto-animate pair (later slide without restart), shared ids animate from the previous slide's displayed state (layer + finished steps) to the new one, with `data-auto-animate-duration/-easing` or the config defaults, then the entry run plays. Play slide runs the same morph (`editor.playMorph`).
- **Duplicate with end state:** the editor measures `editor.endLayers(previewSection)` (state after the last step, baked with `toLayer`) and each transform on the shown slide (it navigates there first: hidden slides have no layout), then `applyEndState` on the duplicate: layer states, native fade-outs → opacity 0, SVG fragments/steps/placeholders removed, text fragments shown (fade-outs keep playing), auto-animate on. One `slides` undo entry.
- **Canvas tools** (`preview/svg-tools.ts`): pen, point editing (own `M/L/C` path data only) and offset drag draw an overlay `<g data-ss-tool-overlay>` into the preview SVG and listen on the preview window in the capture phase (before selection). Client px → root units via the SVG's box, `clientWidth` (reveal's zoom) and a probe CTM (viewBox + preserveAspectRatio); an SVG rotated as a whole isn't supported. One tool at a time (`canvasTool.kind`); panels re-attach them after every change (`revision`), like the move-step drag. Keys (Enter/Esc/Backspace) are caught on both windows. The pen finishes on Esc, Enter or double-click and keeps the path (two points or more), as in drawing apps; double-clicks are also detected by time + distance of the presses, because a slight hand movement during the first press makes it a curve drag and the browser then doesn't count a double-click.
- **Docker image:** npm installs both the glibc and musl Claude Code binaries; the Dockerfile removes the musl one (image ~1.1 GB, of which ~380 MB is the CLI).
- **Shapes (Phase 5c-1, `shapes.ts`):** `<div data-ss-shape='{"v":1,"type":…}'>` (positioned, `left/top/width/height`) holding `<svg data-ss-svg="svgN" viewBox="0 0 w h">` (1 unit = 1 canvas px, `overflow: visible` for the outer half of strokes and heads) with `<g id="svgN-shape">` (the animation target, style inline: fill/stroke/stroke-width/opacity/dash) and its body `<path>`, plus an optional `div[data-ss-shape-text]` (flex-centred HTML text, an editable block even when empty; created on the first double-click/Enter, removed again when left empty, without an undo step). Theme colours are `var(--r-…, white-theme fallback)` in inline style (CSS variables don't work in SVG presentation attributes); the svg-anim runtime resolves `var()` in layer colours to computed colours before using them in keyframes. Geometry is regenerated from the parameters on every box change (`renderShape`, called by `setBox` and live during Moveable resizes), so stroke widths, radii and heads keep their size; `path` shapes scale their own path data. Lines store `from`/`to` (box coords) + `bend` (perpendicular offset of the quadratic control point; the curve's middle is at half of it), their box is the curve's bounds + `LINE_PAD`; they get end-point and bend handles instead of Moveable resize/rotate. Arrowheads are extra paths in the group (`data-ss-head="fill"`: filled with the stroke colour; `"stroke"`: stroked), never `<marker>`s (shared-id problem); the line is shortened under a head. Layer states colour filled heads with the layer *stroke*, and re-rendered heads keep it. Dash patterns scale with the stroke width. Only `M/L/C/Z` is written (`path-data.ts`), so every closed shape can be converted to a path and point-edited (the box is re-fitted to the points). Shapes on auto-animate pairs are matched by SVG prefix (`shape:<prefix>`), duplicating a shape re-prefixes its SVG (`duplicateElement` handles nested inline SVGs).
- **Annotation shapes (Phase 5c-2, `shape-geometry.ts`):** new `data-ss-shape` types `brace` (`kind` curly/square/round, `dir` = the side the tip points to, `tipAt`; geometry built in a canonical "points left" frame and mapped per direction, so text stays upright), `label` (the box is the text; leader from the nearest box-edge point to `target` as a `path[data-ss-leader]` in the group plus a marker head; `frame` none/outline/filled, the filled frame's colour is the body path's own inline fill), `bubble` (rounded rect with the tail inserted into the straight segment of the edge facing `target`), `highlight` (path data like `path`, padded box, `mix-blend-mode: multiply` on its SVG, opacity on the group), `ring` (clean ellipse or `sketch` = open, irregular, overshooting loop from a mulberry32 `seed`) and `block-arrow` (`kind` single/double/chevron, `shaft` fraction, `headLen` px; direction by rotation). `label` and `bubble` targets keep their distance from the nearest edge when the box is resized (`followBox`). Brace text is outside next to the tip (`outsideTextProps`, rewritten by `renderShape`); a label always keeps its text (`data-placeholder="Label"`, never pruned). `fitFreehand` turns a two-point stroke into a straight line (Shift with the highlighter). Parameter handles share one helper (`paramHandles` in `PreviewController.syncShapeHandles`): previewed with `setShapeParams` on the preview element, committed once on release. `patchAttributes` also re-renders the inside of shapes (their SVG depends on the box), which fixed size changes from the Design fields.
- **Scale bars (`scale.ts`):** an image or inline SVG is calibrated with `data-ss-scale='{"v":1,"key":"s1","unit":"µm","width":…}'` = the real width of its whole box (so it survives resizes); Set scale… measures two points on the slide (`startMeasure`, canvas px) and stores `value · boxWidth / distance`; a flow slide is frozen first in the same undo step (`SelectionController.setScale`). A `scalebar` shape (bar = box, thickness = H; generated label `div[data-ss-scale-label]`, not editable, `"50\u00a0µm"`) links by `ref` = key (not the element id, so slide copies keep working; `duplicateElement` re-keys a copied calibration). `DeckSession.editSlide` runs `syncScaleBars(section)` after every slide mutation; `applyGeometry` first turns a hand-resized linked bar's new length into a 1–2–5 value. Bars drawn on a calibrated element link automatically (`findCalibratedUnder`); linked bars only get left/right handles and follow a resized image live in the preview. Metric units convert (nm…km); other units must match.
- **TIFF / PDF import (`image-import.ts`):** only Safari renders TIFF, so the editor decodes the first page with the `tiff` package (8-bit as is; 16-bit/float stretched min→max over the colour samples; palette, WhiteIsZero, alpha), draws it on a canvas and uploads a PNG next to the kept `.tif`. ImageJ/Fiji calibration (`ImageJ=` description with `unit=micron|µm|nm|mm|…`, XResolution = px per unit; `imagejScale` in `scale.ts`) becomes `data-ss-scale`. An existing `<img src="….tif">` gets Design → "TIFF image" → Convert to PNG (box kept). PDFs: the `.pdf` is uploaded, then `POST /api/assets/pdf-to-svg {path, page?}` (`server/src/pdf.ts`) runs `pdfinfo` (pages; several pages without `page` → `{pages}`, the editor asks with `PdfPageDialog`) and `pdftocairo -svg -f N -l N` via `execFile` (no shell, 60 s limit, output in a `mkdtemp` folder under the container's tmpfs `/tmp`), stored through `saveAsset` as `<name>.svg` / `<name>-pN.svg` and inserted as `<img>` (crisp; Make animatable works, but PDFs carry no layer names). Without poppler (local dev on macOS) the route answers 501 with an explanation; the Docker image installs `poppler-utils`, the launcher test checks a conversion. `.pdf` under `/deck/` is served with the sandbox CSP like SVG. Test files are generated (`tests/fixtures/make-files.ts`), not binary fixtures.
- **Option/Alt-drag duplicate:** `dragStart`/`dragGroupStart` with `inputEvent.altKey` put preview-only ghosts (clones without `data-ss-node`, `data-ss-ghost`, no pointer events) at the original places and a copy cursor (`html.ss-copy-drag`); on release `DeckSession.duplicateMoved` duplicates the originals (`duplicateElement`: new SVG prefixes, rekeyed calibration) and gives the copies the dropped boxes, one undo step (with the pending freeze); the copies are selected. A drag without movement just removes the ghosts.
- **Aspect ratio:** media (`img/svg/video/canvas/iframe`) always keep their ratio; everything else while Shift is down. Shift is also read from `mousedown`/`mousemove` modifier state in the preview, so it works when the editor page has the keyboard focus.
- **Number fields:** `NumberField` commits typed values on Enter/blur and every arrow-button/ArrowUp/Down step at once (step = `input` event without `inputType` in Chromium/WebKit, `insertReplacementText` in Firefox). Steps run inside `withMergeHint('field:<label>')` (`session/merge-hint.ts`), which `DeckSession` uses as the merge key for `slide`/`slides` history entries without their own, so a run of clicks is one undo step. Fields follow outside value changes (previous-prop state), so callers no longer re-mount them with value keys (that dropped focus and the spinner's auto-repeat).
- **Shape handles after a click:** a Moveable gesture hides parameter handles; `gesture(false)` re-attaches them even when nothing changed (clicking an already selected shape used to lose the callout/radius handle until the next change).
- **Canvas tool surfaces:** `svg-tools.ts` tools work on a `Surface` (client px → local units + an SVG for the overlay): `svgSurface` (an inline SVG's root units, 5b), `slideSurface` (a temporary overlay `<svg data-ss-tool-surface>` over `.slides`, canvas px; used to draw new shapes and for line handles) and `boxSurface` (a shape's own SVG, rotation included; radius/star handles and point editing). Drawing tools take over the mouse (capture listeners on the preview window, crosshair) until they finish; the toolbar keeps the same "Shape ▾" label while a tool is active (a wider button re-flowed the toolbar and moved the slide under the pointer). Shape parameter handles are re-attached after every change and hidden during Moveable gestures; point editing on a path shape follows its re-rendered element and ends when the selection changes.

## Testing & quality
- Unit tests for HTML parsing/serialization and round-tripping (highest priority — this is where data loss would happen).
- Integration test: launcher → container → open a fixture deck → edit → autosave → file on disk is correct.
- Export tests: exported folder and single file open and render offline (headless browser check).
- Manual test instructions at the end of every phase.

## Roadmap (phased; confirm each phase's plan before starting)
0. **Stack proposal & project skeleton** — decide stack, Docker image, launcher script, repo layout, test setup.
1. **Thin end-to-end MVP** — `slidesmith <folder>` opens the browser; create/open a deck; list slides; edit text of a slide; live preview; autosave to `index.html`; undo/redo.
2. **Visual editor** — free positioning (drag/resize), images into `assets/`, horizontal + vertical slide management (add, reorder, delete).
3. **Templates & themes** — built-in templates, user templates, built-in themes, custom CSS.
4. **reveal.js features** — fragments, auto-animate, code highlighting, math, speaker notes editor, presenter view.
5. **SVG import & animation** — inline import + sanitizing, layer tree, animation panel, on-click/on-entry/cross-slide triggers, all animation types, runtime plugin that works without slidesmith.
   - 5a: inline import + sanitizing + stable id prefixes, layer tree, animation panel, `svg-anim` runtime, on-click/on-entry triggers, appear/disappear/highlight + move/scale/rotate/colour/opacity, Play slide, "SVG figure + caption" template.
   - 5b: motion along paths (existing + drawn with a Bézier pen tool, shared with 5c), looping effects, cross-slide morphs, "Duplicate with end state".
   - 5c: **Shapes & drawing tools**. Shapes are SVG, so they animate with the Phase 5 system. Later candidates: connectors, boolean shape operations.
     - 5c-1: rectangle (corner radius), squircle, ellipse, triangle, polygon, star, line and arrows (straight/curved, arrowheads); Bézier pen (open/closed) + freehand; text inside shapes; Design-tab styling (fill/stroke with theme colours, stroke width/dash, radius and other parameters, opacity; strokes keep their width on resize); convert to path + point editing.
     - 5c-2 (own plan): curly braces/brackets, callouts, highlight marker/ring, scale bar, block arrows.
6. **AI assistance** — subscription auth via token, edit/add single slide from an instruction, generate/improve speaker notes, propose SVG animations.
7. **Export** — offline folder export, single-file HTML export (including SVG animation runtime).
8. **Polish** — error handling, docs (README with install/usage), macOS + Linux verification.

## Open decisions (ask the user when they become relevant)
- Per-deck slide size setting (later)
- `lib/` upgrade policy when slidesmith's pinned reveal.js version changes (overwrite our own `lib/` files? ask)

## Decisions log
- 2026-12-01: Initial product decisions captured above.
- 2026-12-01: Added SVG import with per-group animation (all animation types; on-click, on-entry and cross-slide triggers; layer tree + side panel UI; AI can propose animations). Test fixture: an embryo illustration with a `PGCs` cell group.
- 2026-12-02: **Stack:** TypeScript everywhere: Node 24 + Fastify, React + Vite + Moveable, shared `deck-core` DOM library, Vitest + Playwright (option A of three; rejected Python/FastAPI because it means two HTML parsers, and SvelteKit because it has fewer editor libraries).
- 2026-12-02: **Default slide size:** 1920×1080 (16:9).
- 2026-12-02: **Deck folder layout:** `index.html`, `assets/`, `theme/custom.css`, `lib/` (vendored reveal.js/plugins/KaTeX/svg-anim). No `.slidesmith/` folder.
- 2026-12-02: **Install/distribution:** clone the repo + `./install.sh` (symlink into `~/.local/bin`); the launcher builds the Docker image locally on first run / version change. No published image for now.
- 2026-12-02: **Math:** KaTeX (vendored).
- 2026-12-02: **SVG animation engine:** Web Animations API + our own zero-dependency `svg-anim` reveal plugin (not GSAP: licence; not anime.js: extra dependency).
- 2026-12-02: **Animation storage:** one `<script type="application/json" class="ss-anim">` block per `<section>`.
- 2026-12-02: **Templates:** list and format decided in Phase 3.
- 2026-12-02: **Phase 1 text editing:** inline on the slide in the live reveal.js preview (contenteditable text blocks); the preview iframe is the editing surface.
- 2026-12-02: **Per-slide HTML source editor** (CodeMirror 6) included from Phase 1 as an escape hatch, also the only way to add slides before Phase 2.
- 2026-12-02: **Decks not made by slidesmith** (reveal.js from a CDN or another path): offer once to switch to the bundled reveal.js (copy `lib/`, rewrite only the reveal `<link>`/`<script>` tags; undoable). Until accepted, only the preview swaps in the bundled copy in memory. A "keep as is" answer is remembered in the browser, not written to the deck.
- 2026-12-02: **Default theme for new decks:** reveal.js `white`.
- 2026-12-03: **Flow → free positioning:** the first drag on a slide freezes the whole slide: every top-level element becomes `position:absolute` exactly where it rendered (one undo step). Slides never dragged keep their flow HTML.
- 2026-12-03: **Selection model:** click selects (drag from anywhere on the element, handles to resize/rotate); double-click or Enter edits text; Esc goes back to selection. Selectable: top-level children of a slide (not notes/script/style/template/nested sections).
- 2026-12-03: **Slide sidebar:** text list with drag-to-reorder (into/out of vertical stacks), keyboard moves, Add / Add vertical / Duplicate / Delete. Thumbnails deferred to Phase 8.
- 2026-12-03: **Phase 2 extras:** snap guides, z-order + duplicate, multi-select (with align), rotation.
- 2026-12-03: **Images:** added via picker, drop or paste; stored as `assets/<sanitized original name>` (same name + same content → reused; different content → `-2`, `-3`…); png/jpg/gif/webp/avif/svg (TIFF/PDF since 2026-12-05, converted). SVG goes in as `<img>` until the Phase 5 inline import. Unused assets are never deleted automatically.
- 2026-12-03: **New slide content:** `<section><h2>New slide</h2></section>` until the Phase 3 template picker. Duplicating renames plain `id`s (`-2`); `data-id` is kept for duplicated slides (auto-animate) and renamed for elements duplicated on the same slide. Deleting a slide needs no confirmation (undoable); the last slide can't be deleted; a stack left with one slide is unwrapped only if the stack `<section>` has no attributes.
- 2026-12-03: **Outside changes:** the editor checks the file version when its tab regains focus and shows the conflict banner right away.
- 2026-12-03: **Auto-rebuild:** the launcher rebuilds the Docker image whenever the slidesmith sources changed since it was built (checksum label), not only on a version change; `--rebuild` forces it.
- 2026-12-03: **Templates:** built-ins Title, Section header, Title + bullets, Two columns, Image + caption, Quote, Code, Blank (SVG figure in Phase 5); positioned layout; format as in "Templates" above; picker with live thumbnails in the deck's theme replaces the fixed "New slide".
- 2026-12-03: **Save as template:** from the slide ⋯ menu into `~/.config/slidesmith/templates/` (mounted read-write); text can become placeholders; images embedded as data URIs.
- 2026-12-03: **Themes:** dropdown with the 14 reveal.js themes (undoable) + in-app `theme/custom.css` editor with live preview (own CodeMirror undo). Custom theme = base theme + custom.css.
- 2026-12-03: **Plugins in decks:** new decks load highlight, math (KaTeX, `local: 'lib/katex'`) and notes. Existing decks: slidesmith parses the inline `Reveal.initialize({...})` script (acorn) and inserts only the missing plugin entries/options as text, everything else byte for byte (undoable); unusual init scripts get manual instructions instead.
- 2026-12-03: **Math:** inline `$…$` in any text (rendered in the preview, LaTeX source shown while editing a block) plus a positioned "Math" display block edited in a dialog with live preview.
- 2026-12-03: **Fragments:** selection-bar "Fragment" dropdown (effects + "list items one by one"), step-number badges on the canvas, and a "Build order" side panel to reorder steps (Phase 5 adds SVG steps to it).
- 2026-12-03: **Speaker notes:** resizable, collapsible pane under the slide; basic formatting (paragraphs, bold, italic, lists) kept as HTML in `<aside class="notes">`.
- 2026-12-03: **Inspector sidebar** (replaces the selection bar): collapsible right sidebar with tabs Design (position/size/rotation, align, alt text), Animate (Object: fragment effect, one by one, build order / Slide: auto-animate, transition), Layers (z-order list) and Setup. Edit HTML, Custom CSS and the code panel open in the same place. Phase 5 adds the SVG layer tree and animation steps to Layers/Animate.
- 2026-12-03: **Setup tab:** slide numbers, controls & progress bar, deck default transition + speed (reveal options in the init script); per-slide background colour/image; per-slide transition in Animate → Slide.
- 2026-12-03: **HTML formatting:** everything slidesmith inserts goes on its own line with the slide's indentation; Edit HTML gets a "Format" button (one element per line, text inside text blocks never re-wrapped).
- 2026-12-03: **Slide names:** a slide without a heading is listed as a muted "Untitled" (unfilled template titles keep showing their prompt).
- 2026-12-03: **Slide number style:** Setup → "Number style": Plain (theme text colour/font, no box) or Box (reveal default). Plain is a marked block in `theme/custom.css`; new decks start with Plain. slidesmith may add/remove its own marked blocks in `custom.css` (nothing else).
- 2026-12-03: **Phase 5 delivery:** two parts. 5a: inline SVG import + sanitizing + stable id prefixes, layer tree, animation panel, `svg-anim` runtime, on-click + on-entry triggers, appear/disappear/highlight + move/scale/rotate/colour, Play slide, works without slidesmith. 5b: motion paths (existing + drawn), looping effects, cross-slide morphs.
- 2026-12-03: **`ss-anim` format:** an ordered step list (`{"version": 1, "steps": [...]}`), each step self-contained (id, target, trigger, type, parameters); click steps carry their fragment index so they interleave with text fragments.
- 2026-12-03: **Cross-slide morphs (5b):** groups are edited directly on the canvas per slide (stored as attributes on that slide's SVG copy); the runtime morphs groups whose state differs between consecutive slides. "Duplicate with end state" creates the next slide with the animations applied.
- 2026-12-03: **SVG insert:** `.svg` files are always inlined (original kept in `assets/`); existing `<img src="….svg">` get a "Make animatable" action.
- 2026-12-03: **Shapes & drawing tools** added as Phase 5c (after 5b; the Bézier pen tool is built in 5b for motion paths and reused). Storage details (one `<svg>` per shape vs. a drawing layer, point editing) to be decided when planning 5c.
- 2026-12-03: **Phase 5a defaults approved:** click order lives on the placeholder fragments (no `fragment` field in steps); click fade in/out without stagger → native reveal fragment on the group; `move.by` in root SVG user units; runtime inactive in the editor preview except Play/step preview; ids keep their prefix across duplicated slides.
- 2026-12-03: **Phase 5b decisions:** motion paths are relative by default (each element follows the path's shape from where it is, so clusters keep their arrangement) with a per-step "Snap onto path" option; paths drawn with the pen tool are stored as hidden `<path>` elements inside that SVG (same handling as existing paths, editable, reused by 5c); the pen tool includes point editing (anchors + handles); SVG groups morph between consecutive slides when "Auto-animate from previous slide" is on (same duration/easing). Loop presets (pulse, wiggle, blink, float, spin), per-slide group state as real SVG attributes, and "Duplicate with end state" (steps applied, steps removed, auto-animate on) as in the 5b plan.
- 2026-12-04: **Layer stroke colour:** "SVG layer on this slide" also sets a stroke colour (user request); it applies only to shapes that already have a stroke, so unstroked shapes don't get an outline.
- 2026-12-05: **Pen tool keys:** Esc finishes the motion path and keeps it (like Affinity), same as Enter/double-click; cancelling = Backspace the points or Undo.
- 2026-12-05: **Phase 5c decisions:** one positioned element per shape (`<div data-ss-shape>` with its own animatable `<svg>` and optional HTML text), not a shared drawing layer; parametric resize (geometry regenerated from parameters, strokes/radii/heads keep their size; on-canvas handles; "Convert to path" for point editing); theme colours stored as `var(--r-…)` so shapes follow theme switches, plus a fixed Okabe–Ito palette and a custom picker; delivered in two parts (5c-1 basic shapes, lines/arrows, pen/freehand, styling, text; 5c-2 braces, callouts, highlight marker/ring, scale bar, block arrows).
- 2026-12-05: **Phase 5c-1 defaults approved:** toolbar "Shape ▾" popover (drag to draw, Shift = 1:1 / 45°, click = default size, Esc cancels); stroke centred on the outline; arrowheads as paths filled with the stroke colour (no markers); closed shapes default to the theme accent fill without stroke, lines/paths to the theme text colour with a 4 px stroke, arrows to a triangle head; shape text in the theme background colour, centred; free resize (Shift locks the ratio); lines get end-point and bend handles; geometry changes between slides switch instantly (colours morph via layer states). Out of scope: connectors, boolean operations, font controls for shape text, gradients.
- 2026-12-05: **Phase 5c-2 decisions:** callouts in both forms (label with a leader line to a target point, and a speech/annotation bubble with a pointer tail); scale bars calibrated to an image (measure a known distance once, bars drawn on it get their length from the typed value and follow resizes) plus manual bars; highlight as a translucent highlighter stroke and a ring, clean or hand-drawn per shape. Git remote `origin` = `git@github.com:Julian-We/slidesmith.git`.
- 2026-12-05: **Editing extras (after 5c-2 review):** Option/Alt-drag duplicates objects (Keynote/Affinity style); Shift always locks the aspect ratio while resizing, and media keep their ratio anyway (distort via W/H fields); number-field arrow buttons apply every click (one undo step per run). **PDF import:** converted to SVG with poppler in the container (`<img>`, page picker for several pages, original `.pdf` kept). **TIFF import:** converted to PNG in the editor (original `.tif` kept), ImageJ calibration sets the image scale automatically; existing TIFF images get "Convert to PNG". Scale bar labels take the bar's fill colour.
- 2026-12-05: **Phase 5c-2 defaults approved:** "Annotate" section in Shape ▾; braces point via a direction setting (not rotation) with a draggable curly tip and optional outside label; label callouts move as a whole (tip via its handle), marker dot/arrow/none, frame none/outline/filled; highlighter yellow 28 px, 45 % opacity, multiply; ring vermillion 6 px with Hand-drawn + Redraw (stored seed); block arrows single/double/chevron with shaft/head handles, direction by rotation; scale bar thickness = box height, label below/above/hidden, linked by a calibration key, hand-resizing snaps to 1–2–5 values; Convert to path also for open generated shapes. Out of scope: non-metric unit systems, calibration from image metadata, callout tips pinned while the label moves, connectors.
