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
import {
  cleanEditedHtml,
  closestSlide,
  findEditableBlocks,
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
} from '@slidesmith/deck-core';
import type Moveable from 'moveable';
import type { DeckSession, SessionChange } from '../session/DeckSession';
import { clientToCanvas } from './geometry';
import { SelectionController, type PreviewHost, type SelectionInfo } from './SelectionController';

export const COMMIT_DELAY_MS = 1000;
const READY_TIMEOUT_MS = 10_000;
const SELECTABLE_ATTR = 'data-ss-selectable';
const MOVEABLE_URL = '/preview/moveable.min.js';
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

type PreviewWindow = Window & {
  Reveal?: RevealApi;
  Moveable?: typeof Moveable;
  __slidesmithReady?: Promise<void>;
};

/** Runs inside the preview, right after reveal.js is loaded and before the deck initializes it. */
const SHIM = `(function () {
  var R = window.Reveal;
  if (!R || typeof R.initialize !== 'function') return;
  var init = R.initialize.bind(R);
  var resolveReady;
  window.__slidesmithReady = new Promise(function (resolve) { resolveReady = resolve; });
  R.initialize = function (config) {
    var options = Object.assign({}, config || {}, {
      hash: false, history: false, fragments: false, transition: 'none',
      backgroundTransition: 'none', autoSlide: 0, touch: false, help: false, overview: false
    });
    var result = init(options);
    Promise.resolve(result).then(function () { resolveReady(); });
    return result;
  };
})();`;

/**
 * Cursor for the rotation handle: a clockwise circular arrow, black with a white outline so it is
 * visible on any slide. (Moveable's default, `cursor: alias`, is the shortcut arrow on macOS.)
 */
const ROTATE_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="-2 -2 28 28" fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#fff" stroke-width="5"><path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5"/><path d="M20 3.5v5h-5"/></g><g stroke="#000" stroke-width="2"><path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5"/><path d="M20 3.5v5h-5"/></g></svg>`;
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(ROTATE_ICON)}") 12 12, grab`;

const EDITOR_CSS = `
[${SELECTABLE_ATTR}] { cursor: default; }
[${SELECTABLE_ATTR}], [${SELECTABLE_ATTR}] * { -webkit-user-select: none; user-select: none; }
[contenteditable="true"], [contenteditable="true"] * { -webkit-user-select: text; user-select: text; }
[${SELECTABLE_ATTR}]:hover { outline: 2px dashed rgba(37, 99, 235, 0.45); outline-offset: 2px; }
[contenteditable="true"] { cursor: text; outline: none !important; box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.9); }
.moveable-control-box { z-index: 3000 !important; }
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
  readonly selection: SelectionController;
  onState: (state: PreviewState) => void = () => {};
  onSelection: (info: SelectionInfo) => void = () => {};
  /** Image files dropped or pasted into the preview (canvas point for drops). */
  onImageFiles: (files: File[], at?: { x: number; y: number }) => void = () => {};

  constructor(
    private readonly iframe: HTMLIFrameElement,
    readonly session: DeckSession,
  ) {
    this.selection = new SelectionController(this);
    this.selection.onChange = (info) => this.onSelection(info);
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

  editingBlock(): HTMLElement | null {
    return this.editing;
  }

  private setState(state: PreviewState) {
    this.state = state;
    this.onState(state);
  }

  getState(): PreviewState {
    return this.state;
  }

  private handleChange(change: SessionChange) {
    switch (change.kind) {
      case 'text':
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
      el.setAttribute(attr, url.pathname + url.search + url.hash);
    }
    const core = revealCoreScript(assets);
    if (!core) {
      this.setState({
        kind: 'error',
        message: 'The deck does not load reveal.js with a <script> tag.',
      });
      return;
    }
    const shim = copy.createElement('script');
    shim.textContent = SHIM;
    core.after(shim);
    if (!this.session.getSnapshot().readOnly) {
      const moveable = copy.createElement('script');
      moveable.setAttribute('src', MOVEABLE_URL);
      shim.after(moveable);
    }

    const loaded = new Promise<void>((resolve) =>
      this.iframe.addEventListener('load', () => resolve(), { once: true }),
    );
    this.iframe.srcdoc = serializeDeck(copy);
    await loaded;
    if (token !== this.loadToken) return;

    const ready = this.window()?.__slidesmithReady;
    const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), READY_TIMEOUT_MS));
    if (!ready || (await Promise.race([ready, timeout])) === 'timeout') {
      if (token === this.loadToken) {
        this.setState({ kind: 'error', message: 'reveal.js did not start in the preview.' });
      }
      return;
    }
    if (token !== this.loadToken) return;
    this.installListeners();
    this.markSelectable();
    this.selection.attach();
    this.goTo(this.session.getSnapshot().currentPath);
    this.setState({ kind: 'ready' });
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
    if (this.session.getSnapshot().readOnly) return;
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
    this.markSelectable(deckSection);
    this.reveal?.sync();
    this.goTo(path);
    this.selection.refresh();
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
    }
    this.selection.updateRect();
  }

  /** Re-render all slides after a structure change, without reloading reveal.js. */
  private patchStructure(path: number[]) {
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
    } catch {
      void this.rebuild();
      return;
    }
    this.markSelectable();
    this.reveal.sync();
    this.goTo(path);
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
    });
    reveal.on('resize', () => this.selection.updateRect());

    // mousedown, not pointerdown: Moveable's gesture library only treats events whose type
    // contains "mouse" as mouse drags when we hand it the press via dragStart().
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
    if (this.session.getSnapshot().readOnly) return;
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
    const section = this.currentDeckSlide();
    if (!el || !section) return;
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
    if (this.handleSelectionKey(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // Keep reveal.js to slide navigation (no overview, blackout, fullscreen… while editing).
    if (!NAV_KEYS.has(e.key) || mod) e.stopImmediatePropagation();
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
    if (this.session.getSnapshot().readOnly) return;
    if (this.editing && this.editing !== block) this.stopEditing();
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
    if (block.isConnected) {
      block.removeAttribute('contenteditable');
      block.removeAttribute('spellcheck');
      block.ownerDocument.getSelection()?.removeAllRanges();
    }
    this.selection.setEditing(false);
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
    const current = this.reveal?.getCurrentSlide();
    const deckEl = current ? this.deckOf(current) : undefined;
    return deckEl ? closestSlide(deckEl) : null;
  }

  // ---- toolbar commands ----

  addTextBox() {
    const section = this.currentDeckSlide();
    if (!section) return;
    this.stopEditing();
    const el = this.session.addTextBox(section, this.canvasSize());
    if (!el) return;
    this.selection.select([el]);
    this.selection.editText(true);
  }

  async addImages(files: File[], at?: { x: number; y: number }) {
    const section = this.currentDeckSlide();
    if (!section) return;
    this.stopEditing();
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

function imageFiles(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter((f) => f.type.startsWith('image/'));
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
