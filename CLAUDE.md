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
- Built-in templates ship with the app (e.g. title, section header, bullets, two-column, image + caption, code, quote — confirm the list with the user).
- User templates are loaded from a config folder mounted by the launcher (e.g. `~/.config/slidesmith/templates/`). Define a simple, documented template format.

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
                          # slide-ops.ts (add/duplicate/delete/move slides), history (isomorphic)
  svg-anim/               # matrix + geometry helpers → reveal plugin in Phase 5; dist/svg-anim.js
  server/                 # Fastify app (src/app.ts), deck-files.ts (all disk writes), config, spike-ai.ts
  editor/                 # React + Vite SPA: session/DeckSession.ts (model, history, autosave),
                          # preview/PreviewController.ts (iframe preview + inline editing),
                          # preview/SelectionController.ts (Moveable selection/drag/resize/rotate),
                          # preview/geometry.ts, components/ (Toolbar, SelectionBar, SlideList, …)
scripts/                  # copy-vendor.mjs, dev.mjs, spike-ai.sh, source-hash.sh (image rebuild check)
templates/                # built-in templates (Phase 3)
tests/
  fixtures/               # embryo.svg, decks/*.html (kitchen-sink, minimal, malformed)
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
- **embryo.svg:** the `PGCs` children have no ids; give them stable generated ids at import (e.g. `svgN-PGCs--1`). There is no gut path; motion along the gut needs a path the user draws or the AI proposes.
- **Vendored layout:** `lib/reveal/` (reveal.js `dist/` without `.mjs`/typings) and `lib/katex/dist/` (reveal's math plugin loads `<local>/dist/katex.min.css` etc.; only `woff2` fonts, `auto-render`, `mhchem`). About 4.5 MB, mostly theme CSS with embedded fonts.
- **Server security:** requests are only served for `Host` = `127.0.0.1`/`localhost`/`[::1]` (blocks DNS rebinding); non-GET requests with a foreign `Origin` or `Sec-Fetch-Site: cross-site` get 403 (CSRF); only JSON bodies are parsed. All disk writes go through `deck-files.ts`: paths are resolved inside the deck folder and every component is `lstat`-checked (no writes through symlinks); `index.html` is written atomically (temp file + rename, file mode kept); `lib/` files are copied with `COPYFILE_EXCL` (never overwritten).
- **Saving:** `PUT /api/deck/source {html, baseVersion, force?}`; the version is the SHA-256 of the file bytes. A different on-disk version → 409 and a Reload/Overwrite banner. Writes are serialized server-side.
- **Editor model:** the editor keeps an inert `DOMParser` document as the source of truth; the preview iframe (`srcdoc`) renders a clone with `<base href="/deck/">`, a `data-ss-node` id on every element (mapping back to the model), and a shim after the reveal.js `<script>` that forces `hash:false, fragments:false, transition:'none'` and resolves `window.__slidesmithReady`. Decks loading reveal.js from elsewhere get `/vendor/reveal/` in the preview only. The preview is never serialized.
- **Inline editing:** leaf text blocks (`findEditableBlocks`) become `contenteditable`; edits are cleaned (`cleanEditedHtml`: original attributes restored, browser-added `span`/`font`/trailing `<br>` removed) and committed after 1 s idle, on blur, before undo and on slide change. reveal 6 ignores its shortcuts while a contenteditable has focus. Undo entries: `slide` (one slide's inner HTML, patched in place), `slides` (the `.slides` container, preview rebuilt), `document` (whole file, e.g. adopting bundled reveal.js).
- **Playwright on macOS:** `End` does not move the caret in Firefox/WebKit; tests set the selection directly (`caretNearEnd`).
- **Moveable in the preview:** the UMD build is served as `/preview/moveable.min.js` (Vite plugin, preview only) and injected into the `srcdoc`; `new Moveable(iframeBody)` runs inside the scaled document, so deltas come out in canvas px. Its gesture library only treats events whose type contains "mouse" as mouse input, so selection listens to `mousedown` (capture) and never calls `preventDefault()` (text selection is blocked with `user-select` instead). Selecting and dragging in one press: `dragStart(e)` right after `waitToChangeTarget()` resolves (an extra animation frame loses quick drags in WebKit), and only while the button is still down (otherwise the drag stays active and the element follows the mouse). Moveable's property getters return the *rendered* props, which lag behind the setters, so `SelectionController` compares against the values it last set. Snapping uses `.slides` (exactly width×height) as the canvas, not the slide `<section>`. Moveable's rotation cursor (`alias`, the shortcut arrow on macOS) is replaced by an SVG rotate cursor in the preview CSS. Tests reach the instance as `window.__slidesmithMoveable`.
- **Freeze measuring:** `left/top` = `offsetLeft/Top` − margin (layout values, unaffected by reveal's scale); `width/height` = the resolved computed value for the element's `box-sizing`, rounded **up** so text doesn't re-wrap. Pinning happens in the preview on press; the deck gets freeze + final box in one undo step on release (a click without movement reverts the pin).
- **Theme size limit on media:** every reveal.js theme has `.reveal img, video, iframe { max-width: 95%; max-height: 95% }`, relative to the slide `<section>`, which with `center: false` is only as tall as its flow content (0 px once everything is positioned). Positioned media therefore get `max-width: none; max-height: none` (on insert, `setBox`, and for already positioned media when a slide is frozen); without it images are squashed or vanish.
- **srcdoc + `<base>`:** browsers fetch a srcdoc document's stylesheets/scripts once before applying `<base>` (root-relative 404s), so the preview copy rewrites relative `link[href]`/`script[src]` to `/deck/…`.
- **Assets:** `POST /api/assets` (`application/octet-stream`, file name URI-encoded in `x-slidesmith-filename`): name sanitized, extension allowlist + magic-byte check, written with `wx` via `deckPath()`, same name + same bytes → reused, otherwise `-2`, `-3`…. `.svg` files under `/deck/` are served with `Content-Security-Policy: sandbox; default-src 'none'; …`. `GET /api/deck/version` serves the focus check.
- **e2e:** every editor test fails on an uncaught page error (auto fixture `failOnPageErrors`).
- **Synthetic paste:** only Chromium passes files in a constructed `ClipboardEvent`; the paste e2e step runs in Chromium only.
- **Image rebuilds:** `scripts/source-hash.sh` hashes the build inputs (Dockerfile, package files, root tsconfigs, `packages/` without `node_modules`/`dist`/`test`, `scripts/`, `templates/`; paths + contents, ~0.4 s). The image carries it as label `org.slidesmith.source-hash` (build arg `SLIDESMITH_SOURCE_HASH`, set by the launcher and `npm run docker:build`); the launcher rebuilds when the label differs. If the Dockerfile starts using other files, add them to the script.
- **Docker image:** npm installs both the glibc and musl Claude Code binaries; the Dockerfile removes the musl one (image ~1.1 GB, of which ~380 MB is the CLI).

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
6. **AI assistance** — subscription auth via token, edit/add single slide from an instruction, generate/improve speaker notes, propose SVG animations.
7. **Export** — offline folder export, single-file HTML export (including SVG animation runtime).
8. **Polish** — error handling, docs (README with install/usage), macOS + Linux verification.

## Open decisions (ask the user when they become relevant)
- Built-in template list and user template format (Phase 3; tentative: title, section header, bullets, two-column, image+caption, code, quote, SVG figure+caption, blank; one `.html` file per user template with a `<section>` and `data-placeholder` markers)
- JSON schema details of the `ss-anim` animation format (Phase 5)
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
- 2026-12-03: **Images:** added via picker, drop or paste; stored as `assets/<sanitized original name>` (same name + same content → reused; different content → `-2`, `-3`…); png/jpg/gif/webp/avif/svg. SVG goes in as `<img>` until the Phase 5 inline import. Unused assets are never deleted automatically.
- 2026-12-03: **New slide content:** `<section><h2>New slide</h2></section>` until the Phase 3 template picker. Duplicating renames plain `id`s (`-2`); `data-id` is kept for duplicated slides (auto-animate) and renamed for elements duplicated on the same slide. Deleting a slide needs no confirmation (undoable); the last slide can't be deleted; a stack left with one slide is unwrapped only if the stack `<section>` has no attributes.
- 2026-12-03: **Outside changes:** the editor checks the file version when its tab regains focus and shows the conflict banner right away.
- 2026-12-03: **Auto-rebuild:** the launcher rebuilds the Docker image whenever the slidesmith sources changed since it was built (checksum label), not only on a version change; `--rebuild` forces it.
