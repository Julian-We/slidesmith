/**
 * The live reveal.js preview, which is also the editing surface.
 *
 * The preview is a copy of the deck DOM loaded into an iframe (`srcdoc`, same origin) with:
 * - `<base href="/deck/">`, so the deck's relative URLs (lib/, assets/, theme/) resolve,
 * - the bundled reveal.js swapped in (in memory only) if the deck loads it from elsewhere,
 * - a small shim that forces editor-friendly reveal options (no URL hash, all fragments visible,
 *   no transitions) and signals when reveal.js is ready,
 * - Moveable (drag/resize/rotate handles) for the selection controller,
 * - a `data-ss-node` id on every element, mapping it back to the element in the deck DOM.
 *
 * A click selects a top-level element of the slide (SelectionController); a double-click or Enter
 * makes the text block under it contenteditable. Text edits are cleaned and written to the deck
 * DOM after a short pause, on blur, and before undo/navigation. The preview is never serialized.
 */
import { isImportableImage } from '../image-import';
import {
  blockHandle,
  braceTip,
  braceTipAt,
  shapeHasText,
  type BlockArrowKind,
  type ShapeParams,
  bendPoint,
  bendThrough,
  createFromPreset,
  createPathShape,
  createHighlightShape,
  fitFreehand,
  isShape,
  lineEndsOnCanvas,
  maxRadius,
  parsePath,
  readBox,
  readShape,
  setLineEnds as setLineEndsOp,
  setShapeParams as setShapeParamsOp,
  shapeGroup,
  shapeText,
  SHAPE_PRESETS,
  SHAPE_TEXT_ATTR,
  type ShapePresetId,
  cleanEditedHtml,
  layerShapes,
  closestSlide,
  CUSTOM_CSS_PATH,
  IMAGE_PLACEHOLDER_ATTR,
  findEditableBlocks,
  isCodeBlock,
  isMathBlock,
  findRevealAssets,
  getSlideAt,
  getSlidesContainer,
  innerHtmlOf,
  NODE_ID_ATTR,
  positionableChildren,
  revealCoreScript,
  rewriteRevealAssets,
  serializeDeck,
  slidePath,
  fragmentSteps,
  readAnim,
  runsOf,
  isAutoAnimateFromPrevious,
  listSlides,
  type LayerState,
  type SvgMeasure,
} from '@slidesmith/deck-core';
import type Moveable from 'moveable';
import type { DeckSession, SessionChange } from '../session/DeckSession';
import { clientToCanvas } from './geometry';
import { PLACEHOLDER_CSS } from './thumbnail';
import { BADGE_CSS, FUTURE_ATTR, StepBadges } from './badges';
import { hasRenderedMath, renderMath, renderRich } from './rich';
import { SelectionController, type PreviewHost, type SelectionInfo } from './SelectionController';
import {
  boxSurface,
  dragOffset,
  editPathPoints,
  pointHandles,
  slideSurface,
  startFreehand,
  startPen,
  startShapeDraw,
  startMeasure,
  svgSurface,
  type CanvasTool,
  type Pt,
} from './svg-tools';

export const COMMIT_DELAY_MS = 1000;
const READY_TIMEOUT_MS = 10_000;
const SELECTABLE_ATTR = 'data-ss-selectable';
const MOVEABLE_URL = '/preview/moveable.min.js';
/** Size of a shape inserted with a click instead of a drag (canvas px). */
const CLICK_SIZE: Partial<Record<ShapePresetId, [number, number]>> = {
  squircle: [240, 240],
  ellipse: [240, 240],
  polygon: [240, 240],
  star: [240, 240],
  brace: [60, 300],
  bracket: [60, 300],
  bubble: [320, 160],
  ring: [300, 200],
  'sketch-ring': [300, 200],
  'block-arrow': [320, 140],
  'double-arrow': [360, 140],
  chevron: [200, 140],
};

/** Keys reveal.js may still handle while nothing is being edited (slide navigation). */
const NAV_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

interface RevealApi {
  slide(h: number, v?: number): void;
  sync(): void;
  layout(): void;
  on(event: string, cb: (e: { currentSlide: Element }) => void): void;
  getCurrentSlide(): Element | undefined;
  getScale(): number;
  getConfig(): { width?: number | string; height?: number | string };
}

/** `SlidesmithSvgAnim.editor` (packages/svg-anim/src/plugin.ts). */
interface SvgAnimEditorApi {
  runs(section: Element): { id: string; trigger: 'click' | 'entry' }[];
  show(section: Element, lastRunId: string | null | undefined): void;
  play(section: Element, runId: string): Promise<void>;
  reset(section: Element): void;
  endLayers?(section: Element): Record<string, LayerState>;
  layerTransform?(el: Element, layer: LayerState): string;
  playMorph?(
    previous: Element,
    section: Element,
    timing?: { duration: number; delay: number; easing: string },
  ): Promise<void>;
}

type PreviewWindow = Window & {
  Reveal?: RevealApi;
  Moveable?: typeof Moveable;
  SlidesmithSvgAnim?: { editor?: SvgAnimEditorApi };
  __slidesmithReady?: Promise<void>;
};

/** The runtime for decks that don't load it yet (preview only; Play and step previews). */
const SVG_ANIM_URL = '/vendor/svg-anim/svg-anim.js';
const PLAYING_CLASS = 'ss-playing';
/** Marks the preview slide that shows an AI suggestion (value: edit | new). */
const SUGGESTION_ATTR = 'data-ss-suggestion';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const READY_MESSAGE = 'slidesmith-preview-ready';

/**
 * Runs inside the preview, right after reveal.js is loaded and before the deck initializes it.
 * Reports to the editor when reveal.js is ready (`token` identifies the rebuild). The editor
 * doesn't wait for the iframe's `load` event: that waits for every image and font, and a request
 * that never finishes (e.g. a file iCloud offloaded, read through Docker) would block it forever.
 */
const shim = (token: number) => `(function () {
  // Plugins reject with the script's error event when a file can't load (server stopped, preview
  // replaced mid-load). The preview has its own error state, so this is only a console warning.
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    if (r instanceof Event && r.type === 'error') {
      e.preventDefault();
      var t = r.target;
      console.warn('slidesmith preview: a deck file did not load', t && (t.src || t.href));
    }
  });
  var R = window.Reveal;
  if (!R || typeof R.initialize !== 'function') return;
  var init = R.initialize.bind(R);
  var resolveReady;
  window.__slidesmithReady = new Promise(function (resolve) { resolveReady = resolve; });
  R.initialize = function (config) {
    var options = Object.assign({}, config || {}, {
      hash: false, history: false, fragments: false, transition: 'none', autoAnimate: false,
      backgroundTransition: 'none', autoSlide: 0, touch: false, help: false, overview: false,
      svgAnim: Object.assign({}, (config && config.svgAnim) || {}, { manual: true })
    });
    var result = init(options);
    Promise.resolve(result).then(function () {
      resolveReady();
      try { window.parent.postMessage({ type: '${READY_MESSAGE}', token: ${token} }, '*'); } catch (e) {}
    });
    return result;
  };
})();`;

/**
 * Cursor for the rotation handle: a clockwise circular arrow, black with a white outline so it is
 * visible on any slide. (Moveable's default, `cursor: alias`, is the shortcut arrow on macOS.)
 */
const ROTATE_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="-2 -2 28 28" fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#fff" stroke-width="5"><path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5"/><path d="M20 3.5v5h-5"/></g><g stroke="#000" stroke-width="2"><path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5"/><path d="M20 3.5v5h-5"/></g></svg>`;
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(ROTATE_ICON)}") 12 12, grab`;

const CUSTOM_CSS_URL = `/deck/${CUSTOM_CSS_PATH}`;

const EDITOR_CSS = `
[${SELECTABLE_ATTR}] { cursor: default; }
[${SELECTABLE_ATTR}], [${SELECTABLE_ATTR}] * { -webkit-user-select: none; user-select: none; }
[contenteditable="true"], [contenteditable="true"] * { -webkit-user-select: text; user-select: text; }
[${SELECTABLE_ATTR}]:hover { outline: 2px dashed rgba(37, 99, 235, 0.45); outline-offset: 2px; }
[contenteditable="true"] { cursor: text; outline: none !important; box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.9); }
.moveable-control-box { z-index: 3000 !important; }
/* Template placeholders: the prompt is shown only here (custom.css may hide empty ones). */
${PLACEHOLDER_CSS}
${BADGE_CSS}
html.${PLAYING_CLASS} [${FUTURE_ATTR}] { opacity: 0 !important; }
html.${PLAYING_CLASS} .reveal .slides section .fragment { transition: opacity 0.4s ease; }
html.${PLAYING_CLASS} .moveable-control-box { display: none !important; }
svg[data-ss-svg] [data-ss-layer-hl] { outline: 3px solid rgba(124, 58, 237, 0.9); outline-offset: 2px; }
svg[data-ss-svg] [data-ss-move-target] { cursor: move; outline: 3px dashed rgba(124, 58, 237, 0.9); outline-offset: 2px; }
svg[data-ss-svg] [data-ss-path-hl] { visibility: visible !important; fill: none !important; stroke: #1e88e5 !important; stroke-width: 2px !important; stroke-dasharray: 6 4; vector-effect: non-scaling-stroke; }
html[data-ss-pen], html[data-ss-pen] * { cursor: crosshair !important; }
html.ss-copy-drag, html.ss-copy-drag * { cursor: copy !important; }
.moveable-control-box .moveable-rotation-control,
.moveable-control-box.moveable-view-rotation-dragging,
.moveable-control-box.moveable-view-rotation-dragging * { cursor: ${ROTATE_CURSOR} !important; }
`;

export type PreviewState =
  { kind: 'loading' } | { kind: 'ready' } | { kind: 'error'; message: string };

export class PreviewController implements PreviewHost {
  private idToDeck = new Map<string, Element>();
  private deckToId = new WeakMap<Element, string>();
  private nextId = 0;
  /** The block being edited (contenteditable). */
  private editing: HTMLElement | null = null;
  /** The block with uncommitted text changes. */
  private active: HTMLElement | null = null;
  private commitTimer: ReturnType<typeof setTimeout> | null = null;
  private loadToken = 0;
  private unsubscribe: () => void;
  private state: PreviewState = { kind: 'loading' };
  /** The deck changed while a rebuild was loading: rebuild again once it is ready. */
  private staleWhileLoading = false;
  /** A rebuild is waiting for reveal.js (also while the "did not start" error is shown). */
  private loading = false;
  /** An AI suggestion is rendered in the preview (instead of or after the current slide). */
  private suggestionShown = false;
  readonly selection: SelectionController;
  onState: (state: PreviewState) => void = () => {};
  onSelection: (info: SelectionInfo) => void = () => {};
  /** Image files dropped or pasted into the preview (canvas point for drops). */
  onImageFiles: (files: File[], at?: { x: number; y: number }) => void = () => {};
  /** Open the image file picker (double-click on an image placeholder). */
  onChooseImage: () => void = () => {};
  /** Double-click / Enter on a code block (deck element). */
  onEditCode: (pre: Element) => void = () => {};
  /** Double-click / Enter on a math block (deck element). */
  onEditMath: (el: Element) => void = () => {};
  /** Bumped when theme/custom.css was saved, to reload it in the preview. */
  private customCssRevision = 0;
  readonly badges = new StepBadges(this);
  private playToken = 0;
  private playing: Element | null = null;
  /** Dragging the target of a move step on the canvas (ends with `editMoveStep(null)`). */
  private moveEdit: { stepId: string; end: () => void } | null = null;
  /** Pen, point editing or layer drag on the canvas (one at a time). */
  private canvasTool: (CanvasTool & { kind: 'pen' | 'points' | 'layer' | 'shape' }) | null = null;
  /** Parameter handles of the selected shape (radius, star depth, line ends). */
  private shapeHandleTool: CanvasTool | null = null;
  /** The shape tool waiting for the canvas (toolbar state); null when none. */
  onShapeTool: (id: ShapePresetId | 'pen' | 'freehand' | 'highlight' | null) => void = () => {};
  /** Panel/tool hotkeys typed while the preview has the focus (true = handled). */
  onHotkey: (e: KeyboardEvent) => boolean = () => false;
  /** The SVG state shown comes from a build-order step preview. */
  private stepPreview = false;
  /** Play slide started (true) or ended (false). */
  onPlaying: (playing: boolean) => void = () => {};

  constructor(
    private readonly iframe: HTMLIFrameElement,
    readonly session: DeckSession,
  ) {
    this.selection = new SelectionController(this);
    this.selection.onChange = (info) => {
      this.onSelection(info);
      const el = this.pointsShape;
      if (el && !(info.count === 1 && info.elements[0] === el)) this.endCanvasTool('points');
      this.syncShapeHandles();
    };
    this.unsubscribe = session.onChange((change) => this.handleChange(change));
  }

  dispose() {
    this.unsubscribe();
    if (this.commitTimer) clearTimeout(this.commitTimer);
    this.selection.detach();
  }

  // ---- PreviewHost ----
  document(): Document | null {
    return this.iframe.contentDocument;
  }

  window(): PreviewWindow | null {
    return this.iframe.contentWindow as PreviewWindow | null;
  }

  private get reveal(): RevealApi | undefined {
    return this.window()?.Reveal;
  }

  canvasSize() {
    const config = this.reveal?.getConfig() ?? {};
    const n = (v: unknown, d: number) => (typeof v === 'number' && v > 0 ? v : d);
    return { width: n(config.width, 960), height: n(config.height, 700) };
  }

  /** `theme/custom.css` was saved: load it again in the preview (no rebuild). */
  reloadCustomCss() {
    this.customCssRevision++;
    const doc = this.document();
    if (!doc) return;
    const seq = this.themePreviewSeq;
    let pending = 0;
    const loaded = () => {
      if (--pending > 0) return;
      // The saved file now shows what the live theme preview showed (unless it changed again).
      if (seq === this.themePreviewSeq) this.previewThemeCss(null);
      for (const l of this.styleListeners) l();
    };
    for (const link of Array.from(doc.querySelectorAll<HTMLLinkElement>('link[href]'))) {
      const url = new URL(link.href, window.location.href);
      if (url.pathname !== CUSTOM_CSS_URL) continue;
      url.searchParams.set('ss-v', String(this.customCssRevision));
      pending++;
      link.addEventListener('load', loaded, { once: true });
      link.addEventListener('error', loaded, { once: true });
      link.setAttribute('href', url.pathname + url.search);
    }
    if (!pending) {
      pending = 1;
      loaded();
    }
  }

  private themePreviewSeq = 0;
  private styleListeners = new Set<() => void>();

  /**
   * Show theme CSS in the preview before it is saved (theme designer): a preview-only `<style>`
   * after the deck's stylesheets, removed once the saved custom.css has loaded. URLs must be
   * absolute (`/deck/…`, `/vendor/…`). null removes it.
   */
  previewThemeCss(css: string | null) {
    if (css !== null) this.themePreviewSeq++;
    const doc = this.document();
    if (!doc) return;
    let style = doc.querySelector<HTMLStyleElement>('style[data-ss-theme-preview]');
    if (css === null) {
      style?.remove();
    } else {
      if (!style) {
        style = doc.createElement('style');
        style.setAttribute('data-ss-theme-preview', '');
      }
      // Last in the head, so it wins over the theme and the saved block.
      doc.head.appendChild(style);
      style.textContent = css;
    }
    for (const l of this.styleListeners) l();
  }

  /** Called after the preview's theme styles changed (live preview, custom.css reloaded). */
  onStylesChanged(listener: () => void): () => void {
    this.styleListeners.add(listener);
    return () => this.styleListeners.delete(listener);
  }

  /** Computed values of CSS custom properties on the preview's root (theme designer). */
  themeValues(names: readonly string[]): Record<string, string> | null {
    const doc = this.document();
    const win = doc?.defaultView;
    if (!doc || !win) return null;
    const cs = win.getComputedStyle(doc.documentElement);
    return Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n).trim()]));
  }

  editingBlock(): HTMLElement | null {
    return this.editing;
  }

  private readyWaiters: (() => void)[] = [];

  /** Resolves once the preview is not rebuilding (right away when it isn't). */
  private whenReady(): Promise<void> {
    if (!this.loading) return Promise.resolve();
    return new Promise((resolve) => this.readyWaiters.push(resolve));
  }

  private setState(state: PreviewState) {
    this.state = state;
    if (state.kind !== 'loading' && !this.loading) {
      for (const w of this.readyWaiters.splice(0)) w();
    }
    this.onState(state);
    for (const l of this.styleListeners) l();
  }

  getState(): PreviewState {
    return this.state;
  }

  private handleChange(change: SessionChange) {
    this.applyChange(change);
    if (change.kind !== 'text') this.followShapePoints();
    this.syncShapeHandles();
  }

  private applyChange(change: SessionChange) {
    if (change.kind !== 'text') this.stopPlaying();
    // A rebuild copies the deck when it starts; edits made while it loads would patch the old
    // iframe document and be lost, so they trigger one more rebuild instead.
    if (this.loading && change.kind !== 'navigate' && change.kind !== 'text') {
      if (change.kind === 'rebuild') void this.rebuild();
      else this.staleWhileLoading = true;
      return;
    }
    switch (change.kind) {
      case 'text':
        this.badges.update();
        return;
      case 'slide':
        this.patchSlide(change.path, change.focus);
        return;
      case 'attrs':
        this.patchAttributes(change.elements);
        return;
      case 'structure':
        this.patchStructure(change.path);
        return;
      case 'rebuild':
        void this.rebuild();
        return;
      case 'navigate':
        this.stopEditing();
        this.selection.select([]);
        this.goTo(change.path);
        return;
    }
  }

  /** No editing on the canvas: read-only deck, an AI suggestion is shown, or the server is gone. */
  private blocked(): boolean {
    const snap = this.session.getSnapshot();
    return snap.readOnly || snap.locked || snap.connection === 'lost';
  }

  // ---- AI suggestions ----

  /**
   * Show an AI suggestion (a detached slide element) on the canvas instead of the current slide
   * (`edit`) or as a new slide after it (`new`); null shows the deck again. The suggestion is
   * stamped like deck content, so badges, Play slide and the step preview work on it, but it is
   * never selectable (the session is locked meanwhile, and nothing maps back to the deck).
   */
  showSuggestion(suggestion: { section: Element; mode: 'edit' | 'new' } | null) {
    const doc = this.session.doc;
    if (!doc) return;
    if (this.suggestionShown) {
      this.suggestionShown = false;
      this.patchStructure(this.session.getSnapshot().currentPath);
    }
    if (!suggestion) return;
    this.stopPlaying();
    this.moveEdit?.end();
    this.moveEdit = null;
    this.endCanvasTool();
    this.stopEditing();
    this.selection.select([]);
    const path = this.session.getSnapshot().currentPath;
    const deckSection = getSlideAt(doc, path);
    const current = deckSection && this.previewOf(deckSection);
    const reveal = this.reveal;
    if (!current || !reveal) return;
    let target: HTMLElement;
    if (suggestion.mode === 'edit') target = current;
    else {
      target = current.ownerDocument.createElement('section');
      current.after(target);
    }
    for (const a of Array.from(suggestion.section.attributes)) {
      if (/^data-(?:background|transition|auto-animate)/.test(a.name)) {
        target.setAttribute(a.name, a.value);
      }
    }
    target.innerHTML = innerHtmlOf(suggestion.section);
    try {
      this.stamp(suggestion.section, target);
    } catch {
      this.patchStructure(path);
      return;
    }
    this.suggestionShown = true;
    target.setAttribute(SUGGESTION_ATTR, suggestion.mode);
    showFragments(target);
    renderRich(this.window(), target);
    reveal.sync();
    const [h = 0, v] = path;
    if (suggestion.mode === 'edit') this.goTo(path);
    else if (path.length > 1) reveal.slide(h, (v ?? 0) + 1);
    else reveal.slide(h + 1);
    this.badges.update(suggestion.section);
  }

  /**
   * Measurements of an inline SVG of the current slide for the AI summary: boxes and path samples
   * in root SVG units (viewBox space), through CTMs relative to a probe in the root.
   */
  svgMeasure(svg: Element): SvgMeasure | null {
    const root = this.previewOf(svg) as unknown as SVGSVGElement | null;
    if (!root || typeof root.createSVGPoint !== 'function') return null;
    const probe = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
    root.appendChild(probe);
    const rootCtm = (probe as SVGGElement).getCTM();
    probe.remove();
    if (!rootCtm) return null;
    const inv = rootCtm.inverse();
    const toRoot = (el: SVGGraphicsElement) => {
      const m = el.getCTM();
      if (!m) return null;
      const t = inv.multiply(m);
      return (x: number, y: number): [number, number] => [
        t.a * x + t.c * y + t.e,
        t.b * x + t.d * y + t.f,
      ];
    };
    const graphics = (deckEl: Element) =>
      this.previewOf(deckEl) as unknown as SVGGraphicsElement | null;
    return {
      bbox: (deckEl) => {
        const el = graphics(deckEl);
        if (!el || typeof el.getBBox !== 'function') return null;
        try {
          const b = el.getBBox();
          const map = toRoot(el);
          if (!map || (!b.width && !b.height)) return null;
          const pts = [
            map(b.x, b.y),
            map(b.x + b.width, b.y),
            map(b.x, b.y + b.height),
            map(b.x + b.width, b.y + b.height),
          ];
          const xs = pts.map((p) => p[0]);
          const ys = pts.map((p) => p[1]);
          const x = Math.min(...xs);
          const y = Math.min(...ys);
          return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
        } catch {
          return null; // not rendered
        }
      },
      samples: (deckEl) => {
        const el = graphics(deckEl) as unknown as SVGGeometryElement | null;
        if (!el || typeof el.getTotalLength !== 'function') return null;
        try {
          const len = el.getTotalLength();
          const map = toRoot(el);
          if (!map || !len) return null;
          return Array.from({ length: 12 }, (_, i) => {
            const p = el.getPointAtLength((len * i) / 11);
            return map(p.x, p.y);
          });
        } catch {
          return null;
        }
      },
    };
  }

  // ---- building ----
  private stamp(deckRoot: Element, previewRoot: Element) {
    const deckEls = [deckRoot, ...Array.from(deckRoot.querySelectorAll('*'))];
    const previewEls = [previewRoot, ...Array.from(previewRoot.querySelectorAll('*'))];
    if (deckEls.length !== previewEls.length) throw new Error('Preview and deck out of sync');
    deckEls.forEach((el, i) => {
      let id = this.deckToId.get(el);
      if (!id) {
        id = String(this.nextId++);
        this.deckToId.set(el, id);
      }
      this.idToDeck.set(id, el);
      previewEls[i]!.setAttribute(NODE_ID_ATTR, id);
    });
  }

  async rebuild(): Promise<void> {
    const doc = this.session.doc;
    if (!doc) return;
    this.commit();
    this.editing = null;
    this.selection.detach();
    const token = ++this.loadToken;
    this.suggestionShown = false;
    this.staleWhileLoading = false;
    this.loading = true;
    this.setState({ kind: 'loading' });
    this.idToDeck.clear();

    const copy = doc.cloneNode(true) as Document;
    if (copy.documentElement && doc.documentElement) {
      this.stamp(doc.documentElement, copy.documentElement);
    }

    const head =
      copy.head ?? copy.documentElement.insertBefore(copy.createElement('head'), copy.body);
    const base = copy.createElement('base');
    base.setAttribute('href', '/deck/');
    head.prepend(base);
    const style = copy.createElement('style');
    style.textContent = EDITOR_CSS;
    head.append(style);

    const assets = findRevealAssets(copy);
    if (this.session.getSnapshot().revealStatus === 'external') {
      rewriteRevealAssets(assets, '/vendor/reveal/');
    }
    // Browsers fetch a srcdoc document's stylesheets and scripts once *before* applying
    // <base>, which requests them from the site root (404). Absolute URLs avoid that.
    // (Preview copy only; the deck keeps its relative URLs.)
    for (const el of Array.from(copy.querySelectorAll('link[href], script[src]'))) {
      const attr = el.localName === 'link' ? 'href' : 'src';
      const value = el.getAttribute(attr)!;
      if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(value)) continue; // absolute, root-relative, fragment
      const url = new URL(value, `${window.location.origin}/deck/`);
      if (url.pathname === CUSTOM_CSS_URL && this.customCssRevision) {
        url.searchParams.set('ss-v', String(this.customCssRevision));
      }
      el.setAttribute(attr, url.pathname + url.search + url.hash);
    }
    const core = revealCoreScript(assets);
    if (!core) {
      this.loading = false;
      this.setState({
        kind: 'error',
        message: 'The deck does not load reveal.js with a <script> tag.',
      });
      return;
    }
    const shimScript = copy.createElement('script');
    shimScript.textContent = shim(token);
    core.after(shimScript);
    if (!this.blocked()) {
      const moveable = copy.createElement('script');
      moveable.setAttribute('src', MOVEABLE_URL);
      shimScript.after(moveable);
    }
    if (!this.session.getSnapshot().plugins.svgAnim) {
      const runtime = copy.createElement('script');
      runtime.setAttribute('src', SVG_ANIM_URL);
      shimScript.after(runtime);
    }

    const ready = this.waitForReady(token);
    this.iframe.srcdoc = serializeDeck(copy);
    const slow = setTimeout(() => {
      if (token === this.loadToken && this.state.kind === 'loading') {
        this.setState({ kind: 'error', message: 'reveal.js did not start in the preview.' });
      }
    }, READY_TIMEOUT_MS);
    const ok = await ready;
    clearTimeout(slow);
    if (!ok || token !== this.loadToken) return;
    this.loading = false;
    this.installListeners();
    this.markSelectable();
    this.selection.attach();
    this.goTo(this.session.getSnapshot().currentPath);
    renderRich(this.window(), this.document()?.querySelector('.reveal .slides') ?? null);
    this.badges.update(this.currentDeckSlide());
    this.setState({ kind: 'ready' });
    if (this.staleWhileLoading) {
      this.staleWhileLoading = false;
      void this.rebuild();
    }
  }

  /**
   * Resolves true when the preview of rebuild `token` reports that reveal.js is ready (even after
   * the timeout error, which it then replaces), or false once a newer rebuild started.
   */
  private waitForReady(token: number): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        window.removeEventListener('message', onMessage);
        clearInterval(superseded);
        resolve(ok);
      };
      const onMessage = (e: MessageEvent) => {
        const data = e.data as { type?: unknown; token?: unknown } | null;
        if (e.source !== this.iframe.contentWindow || data?.type !== READY_MESSAGE) return;
        if (data.token === token) done(token === this.loadToken);
      };
      const superseded = setInterval(() => {
        if (token !== this.loadToken) done(false);
      }, 500);
      window.addEventListener('message', onMessage);
    });
  }

  previewOf(deckEl: Element): HTMLElement | null {
    const id = this.deckToId.get(deckEl);
    if (!id) return null;
    return (
      this.iframe.contentDocument?.querySelector<HTMLElement>(`[${NODE_ID_ATTR}="${id}"]`) ?? null
    );
  }

  deckOf(previewEl: Element): Element | undefined {
    const id = previewEl.getAttribute(NODE_ID_ATTR);
    return id ? this.idToDeck.get(id) : undefined;
  }

  /** Mark the selectable elements of all slides (hover outline). */
  private markSelectable(root?: Element) {
    if (this.blocked()) return;
    const doc = this.session.doc;
    const container = doc && getSlidesContainer(doc);
    if (!container) return;
    const sections = root ? [root] : Array.from(container.querySelectorAll('section'));
    for (const section of sections) {
      for (const el of positionableChildren(section)) {
        this.previewOf(el)?.setAttribute(SELECTABLE_ATTR, '');
      }
    }
  }

  private patchSlide(path: number[], focus?: { element: Element; at: 'start' | 'end' }) {
    const doc = this.session.doc;
    const deckSection = doc && getSlideAt(doc, path);
    const previewSection = deckSection && this.previewOf(deckSection);
    if (!deckSection || !previewSection) {
      void this.rebuild();
      return;
    }
    this.active = null;
    this.editing = null;
    previewSection.innerHTML = innerHtmlOf(deckSection);
    this.stamp(deckSection, previewSection);
    showFragments(previewSection);
    renderRich(this.window(), previewSection);
    this.markSelectable(deckSection);
    this.reveal?.sync();
    this.goTo(path);
    this.selection.refresh();
    this.badges.update(deckSection);
    if (focus) {
      const target = this.previewOf(focus.element);
      if (target) this.startEditing(target, undefined, false, focus.at);
    }
  }

  /** Copy changed attributes (inline styles after moving) from the deck to the preview. */
  private patchAttributes(elements: Element[]) {
    for (const el of elements) {
      const preview = this.previewOf(el);
      if (!preview) continue;
      for (const name of ['style', 'class', 'src', 'alt']) {
        const value = el.getAttribute(name);
        if (value === null) preview.removeAttribute(name);
        else if (preview.getAttribute(name) !== value) preview.setAttribute(name, value);
      }
      // Shapes regenerate their SVG with their box (and scale bars their length and label).
      if (isShape(el)) {
        for (const name of ['data-ss-shape', 'data-id']) {
          const value = el.getAttribute(name);
          if (value === null) preview.removeAttribute(name);
          else preview.setAttribute(name, value);
        }
        const html = innerHtmlOf(el);
        if (preview.innerHTML !== html && preview !== this.editing?.parentElement) {
          preview.innerHTML = html;
          this.stamp(el, preview);
        }
      }
      if (preview.classList.contains('fragment')) preview.classList.add('visible');
    }
    this.selection.updateRect();
    this.badges.update();
  }

  /** Re-render all slides after a structure change, without reloading reveal.js. */
  private patchStructure(path: number[]) {
    this.suggestionShown = false;
    const doc = this.session.doc;
    const deckContainer = doc && getSlidesContainer(doc);
    const previewContainer = deckContainer && this.previewOf(deckContainer);
    if (!deckContainer || !previewContainer || !this.reveal) {
      void this.rebuild();
      return;
    }
    this.stopEditing();
    this.selection.select([]);
    try {
      previewContainer.innerHTML = innerHtmlOf(deckContainer);
      this.stamp(deckContainer, previewContainer);
      showFragments(previewContainer);
    } catch {
      void this.rebuild();
      return;
    }
    renderRich(this.window(), previewContainer);
    this.markSelectable();
    this.reveal.sync();
    this.goTo(path);
    this.badges.update(this.currentDeckSlide());
  }

  goTo(path: number[]) {
    const reveal = this.reveal;
    if (!reveal) return;
    const doc = this.session.doc;
    const target = doc && getSlideAt(doc, path);
    // A stack itself is not a slide: show its first vertical slide.
    const isStack = target?.querySelector(':scope > section');
    reveal.slide(path[0] ?? 0, path.length > 1 ? path[1] : isStack ? 0 : undefined);
  }

  // ---- events ----
  private installListeners() {
    const doc = this.iframe.contentDocument;
    const win = this.window();
    const reveal = this.reveal;
    if (!doc || !win || !reveal) return;
    reveal.on('slidechanged', (e) => {
      this.stopEditing();
      this.selection.select([]);
      const deckSlide = this.deckOf(e.currentSlide);
      const path = deckSlide && slidePath(deckSlide);
      if (path) this.session.setCurrentPath(path);
      this.badges.update(deckSlide ?? null);
    });
    reveal.on('resize', () => {
      this.selection.updateRect();
      this.badges.update();
    });

    // mousedown, not pointerdown: Moveable's gesture library only treats events whose type
    // contains "mouse" as mouse drags when we hand it the press via dragStart().
    // Modifier state from the mouse too: the Shift key may have been pressed while another
    // window (the editor page) had the focus.
    doc.addEventListener('mousemove', (e) => this.selection.setShift(e.shiftKey), true);
    doc.addEventListener('mousedown', (e) => this.selection.setShift(e.shiftKey), true);
    doc.addEventListener('mousedown', (e) => this.onPointerDown(e), true);
    doc.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    doc.addEventListener('input', (e) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[contenteditable="true"]');
      if (!el) return;
      if (this.active && this.active !== el) this.commit();
      this.active = el;
      if (this.commitTimer) clearTimeout(this.commitTimer);
      this.commitTimer = setTimeout(() => this.commit(), COMMIT_DELAY_MS);
    });
    doc.addEventListener('focusout', (e) => {
      if (e.target === this.editing) this.stopEditing();
    });
    // Capture phase on the window: runs before reveal.js's keyboard handler.
    win.addEventListener('keydown', (e) => this.onKeyDown(e), true);
    win.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.selection.setShift(false);
    });
    doc.addEventListener('paste', (e) => {
      const el = (e.target as Element | null)?.closest?.('[contenteditable="true"]');
      if (!el) {
        const files = imageFiles(e.clipboardData);
        if (files.length) {
          e.preventDefault();
          this.onImageFiles(files);
        }
        return;
      }
      e.preventDefault();
      const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\s*\r?\n\s*/g, ' ');
      doc.execCommand('insertText', false, text);
    });
    doc.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    doc.addEventListener('drop', (e) => {
      e.preventDefault();
      const files = imageFiles(e.dataTransfer);
      const section = this.currentDeckSlide();
      const preview = section && this.previewOf(section);
      if (!files.length || !preview) return;
      // Dropped onto an image placeholder: fill it.
      const target = this.selection.positionableFor(e.target as Element);
      if (target?.hasAttribute(IMAGE_PLACEHOLDER_ATTR)) {
        this.selection.select([target]);
        this.onImageFiles(files);
        return;
      }
      this.onImageFiles(files, clientToCanvas(preview, e.clientX, e.clientY, this.scale()));
    });
    doc.addEventListener('click', (e) => {
      if ((e.target as Element | null)?.closest?.('a[href]')) e.preventDefault();
    });
  }

  private scale(): number {
    return this.reveal?.getScale() ?? 1;
  }

  private onPointerDown(e: MouseEvent) {
    if (e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest('.moveable-control-box')) return; // a resize/rotate handle
    if (this.editing) {
      if (this.editing.contains(target)) return; // placing the caret / selecting text
      this.stopEditing();
    }
    if (this.blocked()) return;
    const el = this.selection.positionableFor(target);
    if (!el) {
      this.selection.select([]);
      return;
    }
    // No preventDefault(): it would suppress the mouse events Moveable listens to. Text
    // selection while dragging is prevented with CSS (user-select) instead.
    if (e.shiftKey) {
      this.selection.toggle(el);
      return;
    }
    if (!this.selection.getSelected().includes(el)) this.selection.select([el], e);
  }

  private onDoubleClick(e: MouseEvent) {
    const target = e.target as Element;
    if (this.editing?.contains(target) || target.closest('.moveable-control-box')) return;
    const el = this.selection.positionableFor(target);
    if (el?.hasAttribute(IMAGE_PLACEHOLDER_ATTR)) {
      this.selection.select([el]);
      this.onChooseImage();
      return;
    }
    const section = this.currentDeckSlide();
    if (!el || !section) return;
    // `el` is the deck element (positionableFor maps preview → deck).
    if (this.openSpecialEditor(el)) {
      if (!this.selection.getSelected().includes(el)) this.selection.select([el]);
      return;
    }
    if (isShape(el)) this.prepareShapeText(el);
    const blocks = findEditableBlocks(section).filter((b) => el === b || el.contains(b));
    const previews = blocks.map((b) => this.previewOf(b)).filter((p): p is HTMLElement => !!p);
    const block = previews.find((p) => p.contains(target)) ?? previews[0];
    if (!block) return;
    if (!this.selection.getSelected().includes(el)) this.selection.select([el]);
    this.startEditing(block, { x: e.clientX, y: e.clientY });
  }

  private onKeyDown(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (e.key === 'Shift') this.selection.setShift(true);
    if (mod && (key === 'z' || key === 'y' || key === 's')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.commit();
      if (key === 's') void this.session.saveNow();
      else if (key === 'y' || e.shiftKey) this.session.redo();
      else this.session.undo();
      return;
    }
    if (this.editing) {
      this.onEditingKey(e);
      return;
    }
    if (this.onHotkey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (this.handleSelectionKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // Keep reveal.js to slide navigation (no overview, blackout, fullscreen… while editing).
    // A canvas tool's own key listener (registered later on this window) still needs Esc, Enter
    // and Backspace when the tool was started with the focus on the slide (a hotkey), so only
    // the propagation to reveal.js (on the document) is stopped then.
    if (!NAV_KEYS.has(e.key) || mod) {
      if (this.canvasTool) e.stopPropagation();
      else e.stopImmediatePropagation();
    }
  }

  /** Keys for the selection (also called for keys typed in the editor window). */
  handleSelectionKey(e: KeyboardEvent): boolean {
    const sel = this.selection;
    if (!sel.getSelected().length) return false;
    const mod = e.metaKey || e.ctrlKey;
    const step = e.shiftKey ? 10 : 1;
    switch (e.key) {
      case 'ArrowLeft':
        sel.nudge(-step, 0);
        return true;
      case 'ArrowRight':
        sel.nudge(step, 0);
        return true;
      case 'ArrowUp':
        sel.nudge(0, -step);
        return true;
      case 'ArrowDown':
        sel.nudge(0, step);
        return true;
      case 'Delete':
      case 'Backspace':
        sel.remove();
        return true;
      case 'Escape':
        sel.select([]);
        return true;
      case 'Enter':
        sel.editText();
        return true;
    }
    if (mod && e.key.toLowerCase() === 'd') {
      sel.duplicate();
      return true;
    }
    if (mod && (e.key === ']' || e.key === '[')) {
      const forward = e.key === ']';
      sel.zOrder(e.shiftKey ? (forward ? 'front' : 'back') : forward ? 'forward' : 'backward');
      return true;
    }
    return false;
  }

  // ---- text editing ----

  startEditing(
    block: HTMLElement,
    point?: { x: number; y: number },
    selectAll = false,
    at: 'start' | 'end' = 'end',
  ) {
    if (this.blocked()) return;
    if (this.editing && this.editing !== block) this.stopEditing();
    // Rendered math goes back to its LaTeX source while the block is edited.
    const deckBlock = this.deckOf(block);
    if (deckBlock && hasRenderedMath(block)) {
      block.innerHTML = innerHtmlOf(deckBlock);
      this.stamp(deckBlock, block);
    }
    this.editing = block;
    this.selection.setEditing(true);
    block.setAttribute('contenteditable', 'true');
    block.setAttribute('spellcheck', 'true');
    const doc = block.ownerDocument;
    const sel = doc.getSelection();
    const keepSelection = point && sel && sel.rangeCount > 0 && block.contains(sel.anchorNode);
    block.focus({ preventScroll: true });
    if (keepSelection) return; // a double-click selected a word: keep it
    const range = doc.createRange();
    const fromPoint = point && caretRangeAt(doc, point.x, point.y);
    if (fromPoint && block.contains(fromPoint.startContainer)) {
      range.setStart(fromPoint.startContainer, fromPoint.startOffset);
      range.collapse(true);
    } else {
      range.selectNodeContents(block);
      if (!selectAll) range.collapse(at === 'start');
    }
    sel?.removeAllRanges();
    sel?.addRange(range);
  }

  stopEditing() {
    const block = this.editing;
    if (!block) return;
    this.commit();
    this.editing = null;
    const deckBlock = this.deckOf(block);
    const shape = deckBlock?.hasAttribute(SHAPE_TEXT_ATTR) ? deckBlock.parentElement : null;
    if (block.isConnected) {
      block.removeAttribute('contenteditable');
      block.removeAttribute('spellcheck');
      block.ownerDocument.getSelection()?.removeAllRanges();
      const win = this.window();
      if (win) renderMath(win, block);
    }
    this.selection.setEditing(false);
    // A shape's text that stayed empty goes again.
    if (shape) this.session.pruneShapeText(shape);
    this.syncShapeHandles();
  }

  openSpecialEditor(el: Element): boolean {
    if (this.blocked()) return false;
    if (isCodeBlock(el)) {
      this.onEditCode(el);
      return true;
    }
    if (isMathBlock(el)) {
      this.onEditMath(el);
      return true;
    }
    return false;
  }

  gesture(active: boolean) {
    if (active) {
      this.shapeHandleTool?.end();
      this.shapeHandleTool = null;
    }
    if (active) this.badges.hide();
    else this.badges.update();
    // A click on a selected shape is a gesture without a change: bring its handles back.
    if (!active) this.syncShapeHandles();
  }

  private onEditingKey(e: KeyboardEvent) {
    const el = this.editing!;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.stopEditing();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (el.localName === 'li') this.splitListItem(el);
      else this.stopEditing();
      return;
    }
    if (e.key === 'Backspace' && el.localName === 'li' && !(el.textContent ?? '').length) {
      const deckLi = this.deckOf(el);
      if (deckLi?.previousElementSibling?.localName === 'li') {
        e.preventDefault();
        this.active = null;
        this.editing = null;
        this.session.removeListItem(deckLi);
      }
    }
  }

  /** Write the pending inline edit (if any) to the deck DOM. */
  commit() {
    if (this.commitTimer) clearTimeout(this.commitTimer);
    this.commitTimer = null;
    const el = this.active;
    this.active = null;
    if (!el || !el.isConnected) return;
    const deckEl = this.deckOf(el);
    if (!deckEl) return;
    const html = cleanEditedHtml(el, (id) => this.idToDeck.get(id));
    if (this.session.commitText(deckEl, html)) this.selection.updateRect();
  }

  private splitListItem(li: HTMLElement) {
    const doc = this.iframe.contentDocument!;
    const selection = doc.getSelection();
    const deckLi = this.deckOf(li);
    if (!deckLi) return;
    // Everything after the caret moves into the new item.
    const tail = doc.createElement('li');
    if (selection && selection.rangeCount > 0 && li.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const after = doc.createRange();
      after.selectNodeContents(li);
      after.setStart(range.startContainer, range.startOffset);
      tail.append(after.extractContents());
    }
    const lookup = (id: string) => this.idToDeck.get(id);
    li.removeAttribute('contenteditable');
    li.removeAttribute('spellcheck');
    const head = cleanEditedHtml(li, lookup);
    const tailHtml = cleanEditedHtml(tail, lookup);
    this.active = null;
    this.editing = null;
    if (this.commitTimer) clearTimeout(this.commitTimer);
    this.session.splitListItem(deckLi, head, tailHtml);
  }

  /** The deck slide currently shown (a leaf slide). */
  currentDeckSlide(): Element | null {
    const reveal = this.reveal;
    // While a rebuild loads, the frame's reveal.js may not be set up yet.
    const current = typeof reveal?.getCurrentSlide === 'function' ? reveal.getCurrentSlide() : null;
    const deckEl = current ? this.deckOf(current) : undefined;
    if (!deckEl) return null;
    // A shown AI suggestion is a detached slide (no path in the deck).
    return (
      closestSlide(deckEl) ??
      (this.suggestionShown && deckEl.localName === 'section' ? deckEl : null)
    );
  }

  // ---- toolbar commands ----

  /** Template mode: an empty image placeholder box in the middle of the slide, selected. */
  addImagePlaceholder() {
    const section = this.currentDeckSlide();
    if (!section) return;
    this.stopEditing();
    const el = this.session.insertImagePlaceholder(section);
    if (el) this.selection.select([el]);
  }

  addTextBox() {
    const section = this.currentDeckSlide();
    if (!section) return;
    this.stopEditing();
    const el = this.session.addTextBox(section, this.canvasSize());
    if (!el) return;
    this.selection.select([el]);
    this.selection.editText(true);
  }

  // ---- SVG animation previews ----

  private svgAnim(): SvgAnimEditorApi | null {
    return this.window()?.SlidesmithSvgAnim?.editor ?? null;
  }

  /**
   * Show the slide as it looks after build step `step` (0 = before the first step; null = the
   * authored markup): later fragments dimmed, SVG groups in their animated state.
   */
  showStep(section: Element | null, step: number | null) {
    if (this.playing) return;
    this.badges.showStep(section, step);
    // The build order calls this with null after every change: only undo a step preview, never
    // the state shown by the move-step drag or a run preview.
    if (step === null && !this.stepPreview) return;
    this.stepPreview = step !== null;
    if (this.moveEdit) return;
    const preview = section && this.previewOf(section);
    const api = this.svgAnim();
    if (!api) return;
    for (const s of this.document()?.querySelectorAll('.reveal .slides section') ?? []) {
      if (s !== preview) api.reset(s);
    }
    if (!section || !preview) return;
    if (step === null) {
      api.show(preview, undefined);
      return;
    }
    const runs = api.runs(preview);
    let last: string | null = runs[0]?.trigger === 'entry' ? runs[0].id : null;
    fragmentSteps(section)
      .slice(0, step)
      .forEach((s) => {
        for (const item of s.items) {
          const id = item.element.getAttribute('data-svg-step');
          if (id && runs.some((r) => r.id === id)) last = id;
        }
      });
    api.show(preview, last);
  }

  /** Play one animation run (by its first step id) on the current slide, then reset. */
  async previewRun(runId: string): Promise<void> {
    const section = this.currentDeckSlide();
    const preview = section && this.previewOf(section);
    const api = this.svgAnim();
    if (!section || !preview || !api) return;
    this.stopPlaying();
    const token = ++this.playToken;
    const runs = api.runs(preview);
    const i = runs.findIndex((r) => r.id === runId);
    if (i === -1) return;
    api.show(preview, i > 0 ? runs[i - 1]!.id : null);
    await sleep(150);
    if (token !== this.playToken) return;
    await api.play(preview, runId);
    await sleep(700);
    if (token === this.playToken) api.show(preview, undefined);
  }

  /** Play the current slide's whole build sequence (fragments and SVG animations). */
  async playSlide(): Promise<void> {
    const section = this.currentDeckSlide();
    const preview = section && this.previewOf(section);
    const doc = this.document();
    if (!section || !preview || !doc) return;
    this.stopPlaying();
    this.moveEdit?.end();
    this.moveEdit = null;
    this.endCanvasTool();
    this.stepPreview = false;
    this.stopEditing();
    this.selection.select([]);
    const token = ++this.playToken;
    const live = () => token === this.playToken;
    this.playing = section;
    this.onPlaying(true);
    this.badges.hide();
    doc.documentElement.classList.add(PLAYING_CLASS);
    const api = this.svgAnim();
    const runs = api?.runs(preview) ?? [];
    this.badges.showStep(section, 0);
    api?.show(preview, null);
    const prev = isAutoAnimateFromPrevious(section) ? this.previousLeaf(section) : null;
    const prevPreview = prev && this.previewOf(prev);
    if (prevPreview && api?.playMorph) {
      // Groups morph from the previous slide's end state (as in the presentation).
      const secs = Number.parseFloat(section.getAttribute('data-auto-animate-duration') ?? '1');
      await api.playMorph(prevPreview, preview, {
        duration: (Number.isFinite(secs) ? secs : 1) * 1000,
        delay: 500,
        easing: section.getAttribute('data-auto-animate-easing') ?? 'ease',
      });
      if (!live()) return;
    } else await sleep(500);
    if (runs[0]?.trigger === 'entry' && live()) await api?.play(preview, runs[0].id);
    for (const [i, step] of fragmentSteps(section).entries()) {
      await sleep(700);
      if (!live()) return;
      this.badges.showStep(section, i + 1);
      const ids = step.items
        .map((it) => it.element.getAttribute('data-svg-step'))
        .filter((id): id is string => !!id && runs.some((r) => r.id === id));
      await Promise.all([sleep(400), ...ids.map((id) => api!.play(preview, id))]);
      if (!live()) return;
    }
    await sleep(1200);
    if (live()) this.stopPlaying();
  }

  isPlaying(): boolean {
    return this.playing !== null;
  }

  stopPlaying() {
    if (!this.playing) return;
    const section = this.playing;
    this.playing = null;
    this.playToken++;
    this.document()?.documentElement.classList.remove(PLAYING_CLASS);
    const preview = this.previewOf(section);
    if (preview) this.svgAnim()?.reset(preview);
    this.badges.showStep(null, null);
    this.badges.update(this.currentDeckSlide());
    this.onPlaying(false);
  }

  /**
   * Let the user drag the target of a move step on the canvas: the slide shows the state after the
   * step's run, and a drag adds the distance (root SVG units) to the step's `by`. Called again
   * after every change (the slide's preview markup was replaced); null ends it.
   */
  editMoveStep(stepId: string | null) {
    if (!stepId && !this.moveEdit) return;
    this.moveEdit?.end();
    this.moveEdit = null;
    if (stepId) this.endCanvasTool();
    const section = this.currentDeckSlide();
    const preview = section && this.previewOf(section);
    const api = this.svgAnim();
    const win = this.window();
    if (!stepId || !section || !preview || !api || !win) return;
    const { data } = readAnim(section);
    const step = data.steps.find((s) => s.id === stepId);
    const deckTarget = step
      ? Array.from(section.querySelectorAll('[id]')).find((el) => el.id === step.target)
      : undefined;
    const target = deckTarget && (this.previewOf(deckTarget) as Element | null);
    const svg = target?.closest('svg');
    if (!step || step.type !== 'move' || !target || !svg || this.playing) return;
    this.stepPreview = false;
    const runs = api.runs(preview);
    const run =
      step.trigger === 'entry'
        ? runs[0]?.id
        : runsOf(data.steps).find((r) => r.steps.some((s) => s.id === stepId))?.steps[0]?.id;
    api.show(preview, run ?? null);
    const tool = dragOffset(target as SVGGraphicsElement, (dx, dy) => {
      const by = step.by ?? [0, 0];
      this.session.updateAnimStep(section, stepId, { ...step, by: [by[0] + dx, by[1] + dy] });
    });
    this.moveEdit = {
      stepId,
      end: () => {
        tool?.end();
        if (target.isConnected) api.show(preview, undefined);
      },
    };
  }

  // ---- canvas tools (pen, path points, layer drag) ----

  /** End the canvas tool (only if it is of `kind`, when given). */
  private endCanvasTool(kind?: 'pen' | 'points' | 'layer' | 'shape') {
    const tool = this.canvasTool;
    if (!tool || (kind && tool.kind !== kind)) return;
    this.canvasTool = null;
    tool.end();
    if (tool.kind === 'points' && this.pointsShape && !this.reattaching) {
      this.pointsShape = null;
      this.onPointsShape(null);
    }
    this.syncShapeHandles();
  }

  /** Draw a motion path with the pen in an inline SVG (deck element); `done` gets its data. */
  drawPath(svg: Element, done: (d: string | null) => void): boolean {
    this.editMoveStep(null);
    this.endCanvasTool();
    const target = this.previewOf(svg) as unknown as SVGSVGElement | null;
    const win = this.window();
    if (!target || !win || this.playing) return false;
    this.stopEditing();
    const tool = {
      kind: 'pen' as const,
      ...startPen(svgSurface(target), [win, window], (d) => {
        if (this.canvasTool === tool) this.canvasTool = null;
        done(d);
      }),
    };
    this.canvasTool = tool;
    return true;
  }

  isDrawing(): boolean {
    return this.canvasTool !== null;
  }

  /** Edit the points of a drawn path (deck element) on the canvas; null ends it. */
  editPath(path: Element | null) {
    if (!path) return this.endCanvasTool('points');
    this.editMoveStep(null);
    this.endCanvasTool();
    const target = this.previewOf(path) as unknown as SVGPathElement | null;
    const tool = target && editPathPoints(target, (d) => this.session.setMotionPathD(path, d));
    if (tool && !this.playing) this.canvasTool = { kind: 'points', ...tool };
    else tool?.end();
    this.syncShapeHandles();
  }

  // ---- shapes (Phase 5c) ----

  private slidesPreview(): HTMLElement | null {
    return (this.document()?.querySelector('.reveal .slides') as HTMLElement | null) ?? null;
  }

  /**
   * Draw a new shape on the current slide: a preset (drag a box or line, or click for the default
   * size), a pen path or a freehand stroke. The new shape is selected.
   */
  drawShape(id: ShapePresetId | 'pen' | 'freehand' | 'highlight'): boolean {
    const section = this.currentDeckSlide();
    const slides = this.slidesPreview();
    const win = this.window();
    if (!section || !slides || !win || this.playing || this.blocked()) {
      return false;
    }
    this.editMoveStep(null);
    this.endCanvasTool();
    this.stopEditing();
    this.selection.select([]);
    const surface = slideSurface(slides, this.canvasSize());
    const windows = [win, window];
    let tool: (CanvasTool & { kind: 'shape' }) | null = null;
    const finish = (build: ((doc: Document, prefix: string) => Element) | null) => {
      if (this.canvasTool === tool) this.canvasTool = null;
      this.onShapeTool(null);
      const el = build ? this.session.addShape(section, build) : null;
      if (el) this.selection.select([el]);
      else this.syncShapeHandles();
    };
    if (id === 'pen') {
      tool = {
        kind: 'shape',
        ...startPen(
          surface,
          windows,
          (d, closed) => {
            const parsed = d ? parsePath(d) : null;
            finish(
              parsed ? (doc, prefix) => createPathShape(doc, parsed.anchors, closed, prefix) : null,
            );
          },
          { closable: true },
        ),
      };
    } else if (id === 'freehand') {
      tool = {
        kind: 'shape',
        ...startFreehand(surface, windows, (points) => {
          finish(
            points
              ? (doc, prefix) => createPathShape(doc, fitFreehand(points), false, prefix)
              : null,
          );
        }),
      };
    } else if (id === 'highlight') {
      // Shift: a straight stroke.
      tool = {
        kind: 'shape',
        ...startFreehand(
          surface,
          windows,
          (points) => {
            finish(
              points
                ? (doc, prefix) => createHighlightShape(doc, fitFreehand(points), prefix)
                : null,
            );
          },
          { straightWithShift: true },
        ),
      };
    } else {
      const preset = SHAPE_PRESETS.find((p) => p.id === id);
      if (!preset) {
        surface.dispose?.();
        return false;
      }
      const line = preset.params.type === 'line';
      tool = {
        kind: 'shape',
        ...startShapeDraw(surface, windows, line ? 'line' : 'box', (r) => {
          if (!r) return finish(null);
          if (id === 'label') {
            // Drag from the point to annotate to where the label goes.
            const at = r.click ? r.from : r.to;
            const target = r.click ? { x: r.from.x - 200, y: r.from.y + 140 } : r.from;
            const box = { left: at.x - 120, top: at.y - 36, width: 240, height: 72 };
            return finish((doc, prefix) =>
              createFromPreset(doc, id, box, prefix, { from: target, to: at }),
            );
          }
          if (line) {
            const ends = r.click
              ? { from: { x: r.from.x - 160, y: r.from.y }, to: { x: r.from.x + 160, y: r.from.y } }
              : { from: r.from, to: r.to };
            const zero = { left: 0, top: 0, width: 0, height: 0 };
            return finish((doc, prefix) => createFromPreset(doc, id, zero, prefix, ends));
          }
          if (id === 'scalebar') {
            const width = r.click ? 200 : Math.max(20, Math.abs(r.to.x - r.from.x));
            const left = r.click ? r.from.x - 100 : Math.min(r.from.x, r.to.x);
            const box = { left, top: r.from.y - 4, width, height: 8 };
            return finish((doc, prefix) => createFromPreset(doc, id, box, prefix));
          }
          const [cw, ch] = CLICK_SIZE[id] ?? [320, 200];
          const box = r.click
            ? { left: r.from.x - cw / 2, top: r.from.y - ch / 2, width: cw, height: ch }
            : {
                left: Math.min(r.from.x, r.to.x),
                top: Math.min(r.from.y, r.to.y),
                width: Math.max(8, Math.abs(r.to.x - r.from.x)),
                height: Math.max(8, Math.abs(r.to.y - r.from.y)),
              };
          finish((doc, prefix) => createFromPreset(doc, id, box, prefix));
        }),
      };
    }
    this.canvasTool = tool;
    this.syncShapeHandles();
    this.onShapeTool(id);
    return true;
  }

  /** A canvas gesture is in progress (e.g. a pen path with points): tool hotkeys wait. */
  toolBusy(): boolean {
    return !!this.canvasTool?.busy?.();
  }

  /** Cancel a shape tool waiting for the canvas. */
  cancelShapeTool() {
    this.endCanvasTool('shape');
    this.onShapeTool(null);
  }

  /** The path shape whose points are being edited (stays on while it is selected). */
  private pointsShape: Element | null = null;
  private reattaching = false;
  onPointsShape: (el: Element | null) => void = () => {};

  /** Edit the points of a path shape (deck element) on the canvas; null ends it. */
  editShapePoints(el: Element | null) {
    if (!el) {
      if (this.pointsShape) this.endCanvasTool('points');
      return;
    }
    this.editMoveStep(null);
    this.endCanvasTool();
    this.stopEditing();
    this.pointsShape = el;
    this.onPointsShape(el);
    this.attachShapePoints();
  }

  private attachShapePoints() {
    const el = this.pointsShape;
    const preview = el && (this.previewOf(el) as HTMLElement | null);
    const g = preview && shapeGroup(preview);
    const body = g?.querySelector(':scope > path:not([data-ss-head])') as SVGPathElement | null;
    const svg = body?.ownerSVGElement;
    const slides = this.slidesPreview();
    const tool =
      el && preview && body && svg && slides && !this.playing
        ? editPathPoints(
            body,
            (d) => this.session.setShapePath(el, d),
            boxSurface(preview, svg, slides, this.canvasSize().width, {
              width: readBox(el).width ?? 1,
              height: readBox(el).height ?? 1,
              rotation: readBox(el).rotation,
            }),
          )
        : null;
    if (tool) this.canvasTool = { kind: 'points', ...tool };
    else if (this.pointsShape) {
      this.pointsShape = null;
      this.onPointsShape(null);
    }
    this.syncShapeHandles();
  }

  /** After a change: point editing follows the re-rendered shape, or ends. */
  private followShapePoints() {
    const el = this.pointsShape;
    if (!el) return;
    const selected = this.selection.getSelected();
    const keep =
      el.isConnected &&
      readShape(el)?.type === 'path' &&
      selected.length === 1 &&
      selected[0] === el &&
      this.canvasTool?.kind === 'points';
    if (!keep) {
      if (this.canvasTool?.kind === 'points') this.endCanvasTool('points');
      else {
        this.pointsShape = null;
        this.onPointsShape(null);
      }
      return;
    }
    this.reattaching = true;
    try {
      this.endCanvasTool('points');
    } finally {
      this.reattaching = false;
    }
    this.attachShapePoints();
  }

  /** (Re)attach the parameter handles of the selected shape, or remove them. */
  private syncShapeHandles() {
    this.shapeHandleTool?.end();
    this.shapeHandleTool = null;
    const selected = this.selection.getSelected();
    const el = selected.length === 1 ? selected[0]! : null;
    const p = el && readShape(el);
    if (!el || !p || this.canvasTool || this.playing || this.editing) return;
    if (this.blocked()) return;
    const preview = this.previewOf(el) as HTMLElement | null;
    const svg = preview?.querySelector(':scope > svg') as SVGSVGElement | null;
    const slides = this.slidesPreview();
    if (!preview || !svg || !slides) return;
    const canvas = this.canvasSize();
    if (p.type === 'line') {
      const ends = () => lineEndsOnCanvas(preview);
      let next: { from: Pt; to: Pt; bend: number } | null = null;
      this.shapeHandleTool = pointHandles(
        slideSurface(slides, canvas),
        () => {
          const e = ends();
          return e ? [e.from, e.to, bendPoint(e.from, e.to, e.bend)] : [];
        },
        (i, q, ev) => {
          const e = ends();
          if (!e) return;
          const snap = (from: Pt, to: Pt) => {
            if (!ev.shiftKey) return to;
            const len = Math.hypot(to.x - from.x, to.y - from.y);
            const a =
              Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * (Math.PI / 4);
            return { x: from.x + len * Math.cos(a), y: from.y + len * Math.sin(a) };
          };
          next =
            i === 0
              ? { ...e, from: snap(e.to, q) }
              : i === 1
                ? { ...e, to: snap(e.from, q) }
                : { ...e, bend: bendThrough(e.from, e.to, q) };
          // Close to straight snaps straight.
          if (i === 2 && Math.abs(next.bend) < 8) next.bend = 0;
          setLineEndsOp(preview, next.from, next.to, next.bend);
        },
        () => {
          if (next) this.session.setLineEnds(el, next.from, next.to, next.bend);
        },
      );
      return;
    }
    const b = readBox(el);
    const w = b.width ?? 1;
    const h = b.height ?? 1;
    const surface = () =>
      boxSurface(preview, svg, slides, canvas.width, { width: w, height: h, rotation: b.rotation });
    const MIN = 12; // keeps the handle clear of Moveable's corner handle
    /** Handles that change parameters: shown live on the preview, committed on release. */
    const paramHandles = (
      points: (cur: ShapeParams) => Pt[],
      drag: (i: number, q: Pt, ev: MouseEvent) => Partial<ShapeParams> | null,
    ) => {
      let patch: Partial<ShapeParams> | null = null;
      this.shapeHandleTool = pointHandles(
        surface(),
        () => {
          const cur = readShape(preview);
          return cur ? points(cur) : [];
        },
        (i, q, ev) => {
          patch = drag(i, q, ev);
          if (patch) setShapeParamsOp(preview, patch);
        },
        () => {
          if (patch) this.session.setShapeParams([el], patch);
        },
      );
    };
    const radiusOf = (cur: ShapeParams) =>
      Math.min(
        cur.radius ??
          (cur.type === 'squircle' ? Math.min(w, h) * 0.22 : cur.type === 'bubble' ? 24 : 0),
        maxRadius(w, h),
      );
    const radiusFrom = (q: Pt) =>
      Math.round(Math.min(Math.max((q.x + q.y) / 2, 0), maxRadius(w, h)));
    const pair = (q: Pt): [number, number] => [Math.round(q.x), Math.round(q.y)];
    switch (p.type) {
      case 'rect':
      case 'squircle':
        paramHandles(
          (cur) => {
            const r = Math.max(radiusOf(cur), MIN);
            return [{ x: r, y: r }];
          },
          (_i, q) => ({ radius: radiusFrom(q) }),
        );
        return;
      case 'bubble':
        paramHandles(
          (cur) => {
            const r = Math.max(radiusOf(cur), MIN);
            const t = cur.target ?? [w * 0.25, h + Math.min(80, Math.max(24, h * 0.5))];
            return [
              { x: r, y: r },
              { x: t[0], y: t[1] },
            ];
          },
          (i, q) => (i === 0 ? { radius: radiusFrom(q) } : { target: pair(q) }),
        );
        return;
      case 'label':
        paramHandles(
          (cur) => (cur.target ? [{ x: cur.target[0], y: cur.target[1] }] : []),
          (_i, q) => ({ target: pair(q) }),
        );
        return;
      case 'brace':
        if ((p.kind ?? 'curly') !== 'curly') return;
        paramHandles(
          (cur) => [braceTip(cur.dir ?? 'left', w, h, cur.tipAt)],
          (_i, q) => ({
            tipAt: Math.round(braceTipAt(readShape(preview)?.dir ?? 'left', w, h, q) * 100) / 100,
          }),
        );
        return;
      case 'block-arrow': {
        const kind = (p.kind ?? 'single') as BlockArrowKind;
        paramHandles(
          (cur) => [blockHandle(kind, w, h, cur.shaft, cur.headLen)],
          (_i, q) =>
            kind === 'chevron'
              ? { headLen: Math.round(Math.max(1, Math.min(q.x, w * 0.9))) }
              : {
                  headLen: Math.round(
                    Math.max(1, w - Math.max(q.x, kind === 'double' ? w * 0.55 : 0)),
                  ),
                  shaft: Math.round(Math.min(1, Math.max(0.05, (h - 2 * q.y) / h)) * 100) / 100,
                },
        );
        return;
      }
      case 'star': {
        const g = shapeGroup(preview);
        const inner0 = p.inner ?? 0.45;
        const body = g?.querySelector(':scope > path:not([data-ss-head])');
        const a1 = body && parsePath(body.getAttribute('d') ?? '')?.anchors[1];
        if (!a1) return;
        const c = { x: w / 2, y: h / 2 };
        const d0 = Math.hypot(a1.x - c.x, a1.y - c.y) || 1;
        paramHandles(
          (cur) => {
            const k = (cur.inner ?? inner0) / inner0;
            return [{ x: c.x + (a1.x - c.x) * k, y: c.y + (a1.y - c.y) * k }];
          },
          (_i, q) => {
            const k = Math.hypot(q.x - c.x, q.y - c.y) / d0;
            return { inner: Math.round(Math.min(0.95, Math.max(0.05, inner0 * k)) * 100) / 100 };
          },
        );
        return;
      }
    }
  }

  /**
   * Set scale…: measure two points on the slide; `done` gets their distance (canvas px), or null
   * when cancelled.
   */
  measureScale(done: (distance: number | null) => void): boolean {
    const slides = this.slidesPreview();
    const win = this.window();
    if (!slides || !win || this.playing) return false;
    this.editMoveStep(null);
    this.endCanvasTool();
    this.stopEditing();
    const tool = {
      kind: 'shape' as const,
      ...startMeasure(slideSurface(slides, this.canvasSize()), [win, window], (r) => {
        if (this.canvasTool === tool) this.canvasTool = null;
        this.syncShapeHandles();
        done(r ? Math.hypot(r.to.x - r.from.x, r.to.y - r.from.y) : null);
      }),
    };
    this.canvasTool = tool;
    this.syncShapeHandles();
    return true;
  }

  /** Before typing into a shape: create its text element (shapes that can hold text). */
  prepareShapeText(el: Element) {
    const p = readShape(el);
    if (p && shapeHasText(p) && !shapeText(el)) this.session.addShapeText(el);
  }

  /**
   * Drag an SVG group (deck element) on the canvas to change its per-slide offset; `commit` gets
   * the distance in root units. null ends it.
   */
  dragLayer(el: Element | null, commit?: (dx: number, dy: number) => void) {
    if (!el || !commit) return this.endCanvasTool('layer');
    this.editMoveStep(null);
    this.endCanvasTool();
    const target = this.previewOf(el);
    if (!target || this.playing) return;
    const section = this.currentDeckSlide();
    const preview = section && this.previewOf(section);
    if (preview) this.svgAnim()?.show(preview, undefined);
    const tool = dragOffset(target as unknown as SVGGraphicsElement, commit);
    if (tool) this.canvasTool = { kind: 'layer', ...tool };
  }

  /** Show a motion path (deck element) dashed on the canvas; null hides it. */
  highlightPath(el: Element | null) {
    this.document()
      ?.querySelectorAll('[data-ss-path-hl]')
      .forEach((e) => e.removeAttribute('data-ss-path-hl'));
    if (el) this.previewOf(el)?.setAttribute('data-ss-path-hl', '');
  }

  /** The `transform` value that shows `layer` on an SVG group (measured in the preview). */
  layerTransform(el: Element, layer: LayerState): string | null {
    const target = this.previewOf(el);
    const api = this.svgAnim();
    return target && api?.layerTransform ? api.layerTransform(target, layer) : null;
  }

  /** Indices (into `layerShapes`) of an SVG group's shapes that have a stroke, or null. */
  strokedShapes(el: Element): number[] | null {
    const target = this.previewOf(el);
    const view = target?.ownerDocument.defaultView;
    if (!target || !view) return null;
    return layerShapes(target).flatMap((s, i) =>
      view.getComputedStyle(s).stroke.trim() !== 'none' ? [i] : [],
    );
  }

  /** Layer states (by id) at the end of a slide's steps, or null when not measurable. */
  endLayers(section: Element): Record<string, LayerState> | null {
    const preview = this.previewOf(section);
    const api = this.svgAnim();
    return preview && api?.endLayers ? api.endLayers(preview) : null;
  }

  /** The leaf slide before `section` (deck element). */
  private previousLeaf(section: Element): Element | null {
    const leaves: Element[] = listSlides(section.ownerDocument)
      .filter((s) => !s.isStack)
      .map((s) => s.element);
    const i = leaves.indexOf(section);
    return i > 0 ? leaves[i - 1]! : null;
  }

  /** Outline an SVG layer (deck element) in the preview; null clears it. */
  highlightLayer(el: Element | null) {
    const doc = this.document();
    doc
      ?.querySelectorAll('[data-ss-layer-hl]')
      .forEach((e) => e.removeAttribute('data-ss-layer-hl'));
    if (el) this.previewOf(el)?.setAttribute('data-ss-layer-hl', '');
  }

  async addImages(files: File[], at?: { x: number; y: number }) {
    await this.whenReady();
    const section = this.currentDeckSlide();
    if (!section) return;
    this.stopEditing();
    // With an image placeholder selected, the (first) image goes into it.
    const selected = this.selection.getSelected();
    const placeholder =
      !at && selected.length === 1 && selected[0]!.hasAttribute(IMAGE_PLACEHOLDER_ATTR)
        ? selected[0]!
        : null;
    if (placeholder && files[0]) {
      const img = await this.session.fillImagePlaceholder(placeholder, files[0]);
      if (img && this.currentDeckSlide() === section) this.selection.select([img]);
      return;
    }
    const added: Element[] = [];
    for (const [i, file] of files.entries()) {
      const offset = i * 40;
      const center = at ? { x: at.x + offset, y: at.y + offset } : undefined;
      const el = await this.session.addImage(section, file, this.canvasSize(), center);
      if (el) added.push(el);
    }
    if (added.length && this.currentDeckSlide() === section) this.selection.select(added);
  }
}

/**
 * The preview runs with fragments disabled: reveal.js marks every fragment `visible` once at
 * start-up, so re-rendered markup needs the class again (otherwise fragments stay invisible).
 */
function showFragments(root: Element) {
  root.querySelectorAll('.fragment').forEach((f) => f.classList.add('visible'));
}

function imageFiles(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter(isImportableImage);
}

/** The caret position at a client point (Firefox: caretPositionFromPoint, others: caretRange…). */
function caretRangeAt(doc: Document, x: number, y: number): Range | null {
  const d = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const pos = d.caretPositionFromPoint(x, y);
    if (!pos) return null;
    const range = doc.createRange();
    range.setStart(pos.offsetNode, pos.offset);
    return range;
  }
  return d.caretRangeFromPoint?.(x, y) ?? null;
}
