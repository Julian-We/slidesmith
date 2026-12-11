/**
 * The editing session: the deck's inert DOM (source of truth), undo history and autosave.
 *
 * The DOM comes from DOMParser, so scripts never run and reveal.js never touches it. Every save
 * serializes it with `serializeDeck()`. React reads state through `subscribe()`/`getSnapshot()`;
 * the preview listens to `onChange()` to know when to patch or rebuild.
 */
import {
  clearScale as clearScaleOp,
  findCalibratedUnder,
  linkScaleBar,
  readBox,
  readShape,
  setScale as setScaleOp,
  newScaleKey,
  readScale,
  syncScaleBars,
  convertToPath as convertToPathOp,
  lineEndsOnCanvas,
  ensureShapeText,
  pruneShapeText as pruneShapeTextOp,
  setLineEnds as setLineEndsOp,
  setShapeParams as setShapeParamsOp,
  setShapePath as setShapePathOp,
  setShapeStyle as setShapeStyleOp,
  setShapeTextStyle as setShapeTextStyleOp,
  shapeText,
  type Pt,
  type ShapeParams,
  type ShapeStyle,
  type ShapeTextStyle,
  addAnimStep as addAnimStepOp,
  addMotionPath as addMotionPathOp,
  applyEndState,
  pruneMotionPaths,
  writeLayerState,
  type LayerState,
  chooseSvgPrefix,
  importSvg,
  isOutsideDeckUrl,
  readStyleProps,
  moveAnimStep as moveAnimStepOp,
  pruneAnimSteps,
  removeAnimStep as removeAnimStepOp,
  svgNaturalSize,
  syncAnimOrder,
  updateAnimStep as updateAnimStepOp,
  type AnimStep,
  type DeckPluginId,
  insertChildIndented,
  canAutoAnimate,
  isAutoAnimateFromPrevious,
  enablePlugins as enablePluginsOp,
  findNotes,
  mathBlockText,
  pluginStatus,
  getRevealOptions,
  setRevealOption as setRevealOptionOp,
  countPositionedSlides,
  getSlideSize,
  setSlideSize as setSlideSizeOp,
  type SlideSize,
  type SlideSizeInfo,
  setZOrder as setZOrderOp,
  slideHeading,
  type RevealOptions,
  type RevealOptionName,
  type RevealOptionValue,
  setAutoAnimateFromPrevious,
  pairAutoAnimateElements,
  setFragmentEffect,
  setFragmentOrder as setFragmentOrderOp,
  setListOneByOne,
  setNotesHtml,
  writeCodeBlock,
  writeMathBlock,
  type CodeBlock,
  type FragmentEffect,
  type PluginStatus,
  type Step,
  addCustomCssLink as addCustomCssLinkOp,
  ASSET_NAME_ATTR,
  TEMPLATE_NAME_ATTR,
  fillImagePlaceholder as fillImagePlaceholderOp,
  findCustomCssLink,
  getTheme,
  instantiateTemplate,
  setTheme as setThemeOp,
  slideToTemplate,
  templateImages,
  applyHistoryEntry,
  getCssBlock,
  setCssBlock,
  copyName,
  createImagePlaceholder,
  setTextPlaceholder,
  templateDocument,
  templateFileName,
  templateFromSection,
  designBundledFonts,
  themeBlockText,
  type BundledFont,
  type CssBlockId,
  type ThemeDesign,
  changeZOrder,
  deleteSlide as deleteSlideOp,
  duplicateElement,
  duplicateSlide as duplicateSlideOp,
  escapeHtml,
  findRevealAssets,
  freezeSlide,
  getSlideAt,
  getSlidesContainer,
  hasFixedHeight,
  History,
  innerHtmlOf,
  insertSlideAfter,
  applyAiAnimation as applyAiAnimationOp,
  type AiAnimation,
  insertVerticalBelow,
  outerHtmlOf,
  isStack,
  listSlides,
  moveSlide as moveSlideOp,
  parseDeck,
  parseSlidesEdit,
  positionableChildren,
  revealAssetStatus,
  rewriteRevealAssets,
  serializeDeck,
  setBox,
  slidePath,
  BUNDLED_REVEAL_DIR,
  type Box,
  type HistoryEntry,
  type MoveTarget,
  type RevealAssetStatus,
  type ZOrderOp,
} from '@slidesmith/deck-core';
import {
  ApiError,
  NetworkError,
  type Api,
  type DeckStatus,
  type Health,
  type LibStatus,
} from '../api';
import { mergeHint } from './merge-hint';
import { isPdfFile, isTiffFile, isTiffSrc, pngName, tiffToPng } from '../image-import';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface SlideItem {
  path: number[];
  key: string;
  title: string;
  /** No heading and no placeholder prompt: listed as "Untitled". */
  untitled: boolean;
  isStack: boolean;
  /** "Auto-animate from previous slide" is on. */
  autoAnimate: boolean;
  /** There is a previous slide to animate from. */
  canAutoAnimate: boolean;
}

export type Screen = 'loading' | 'error' | 'create' | 'not-reveal' | 'ready';

export interface SessionSnapshot {
  screen: Screen;
  error: string | null;
  health: Health | null;
  deckStatus: DeckStatus | null;
  title: string;
  slides: SlideItem[];
  /** Number of slides that are not stacks (the last one cannot be deleted). */
  leafCount: number;
  currentPath: number[];
  saveState: SaveState;
  saveError: string | null;
  /** True when the conflict was detected on focus (not by a failed save). */
  externalChange: boolean;
  hasUnsavedChanges: boolean;
  canUndo: boolean;
  canRedo: boolean;
  readOnly: boolean;
  /** True while an AI suggestion is shown on the canvas: no edits until it is accepted/rejected. */
  locked: boolean;
  /**
   * `lost`: the server stopped answering (Ctrl+C in the launcher's terminal). Editing is locked;
   * the tab checks every few seconds whether it is back.
   */
  connection: 'ok' | 'lost';
  /** Set while lost if another deck now answers at this address (never saved to then). */
  otherDeckAtAddress: string | null;
  revealStatus: RevealAssetStatus;
  /** The built-in reveal.js theme, or null (none, or not one of the bundled themes). */
  theme: string | null;
  /** True if the deck loads `theme/custom.css`. */
  hasCustomCssLink: boolean;
  /** Which of highlight / math / notes the deck loads. */
  plugins: PluginStatus;
  /** Deck-wide reveal.js options from the init script (Setup tab). */
  revealOptions: RevealOptions;
  /** The slide canvas from the init script (Setup → Slide size). */
  slideSize: SlideSizeInfo;
  /** The deck's lib/ against slidesmith's bundled files (null until checked). */
  libStatus: LibStatus | null;
  /** Undoing/redoing a lib/ update failed. */
  libError: string | null;
  /** Bumped after slidesmith wrote `theme/custom.css` (theme designer, number style, undo). */
  cssRevision: number;
  /** Writing a slidesmith block into `theme/custom.css` (or undoing it) failed. */
  cssError: string | null;
  /** Template mode: the template being edited (the canvas shows only it), else null. */
  template: TemplateEditState | null;
  /** Bumped whenever the deck DOM changes. */
  revision: number;
}

export interface TemplateEditState {
  /** `user:<file>` of the template file being written. */
  id: string;
  name: string;
}

/** A template as the picker has it (parsed and sanitized). */
export interface TemplateSource {
  id: string;
  name: string;
  html: string;
  source: 'builtin' | 'user';
}

export type SessionChange =
  /** A text edit that came from the preview itself: the preview is already up to date. */
  | { kind: 'text' }
  /** One slide's content changed; optionally focus `focus` (a deck element) afterwards. */
  | { kind: 'slide'; path: number[]; focus?: { element: Element; at: 'start' | 'end' } }
  /** Only attributes of these elements changed (positions): copy them to the preview. */
  | { kind: 'attrs'; elements: Element[] }
  /** The slide structure changed: patch the preview's slides and go to `path`. */
  | { kind: 'structure'; path: number[] }
  /** The head changed (or a new document was loaded): rebuild the preview. */
  | { kind: 'rebuild' }
  | { kind: 'navigate'; path: number[] };

export const SAVE_DELAY_MS = 800;
/** Automatic retries of a failed save: after 2, 5 and 10 s, then every 30 s. */
export const SAVE_RETRY_MS = [2000, 5000, 10_000, 30_000];
/** How often the tab checks that the server is still running (lost: whether it is back). */
export const HEARTBEAT_MS = { ok: 5000, lost: 3000 };
/** Images are inserted at most this share of the canvas. */
const IMAGE_MAX_SHARE = 0.6;

function brokenBlockMessage(block: CssBlockId): string {
  return `The slidesmith ${block} block in theme/custom.css was edited by hand (its end marker is missing). Fix it in Custom CSS.`;
}

function cssErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 409) {
    return 'theme/custom.css changed on disk meanwhile. Try again.';
  }
  const message = err instanceof Error ? err.message : String(err);
  return message.startsWith('The slidesmith ')
    ? message
    : `Could not change theme/custom.css: ${message}`;
}

function leafPath(doc: Document, path: number[]): number[] {
  const el = getSlideAt(doc, path);
  return path.length === 1 && el && isStack(el) ? [path[0]!, 0] : path;
}

export class DeckSession {
  doc: Document | null = null;
  private version: string | null = null;
  private history = new History();
  /** The deck while a template is edited (template mode). */
  private deckStash: {
    doc: Document;
    version: string | null;
    history: History;
    path: number[];
  } | null = null;
  /** Embedded images of the edited template: src → data URI (autosaves don't re-read them). */
  private embeddedImages = new Map<string, string>();
  private readonly parser = new DOMParser();
  private listeners = new Set<() => void>();
  private changeListeners = new Set<(change: SessionChange) => void>();
  private snapshot: SessionSnapshot = {
    screen: 'loading',
    error: null,
    health: null,
    deckStatus: null,
    title: '',
    slides: [],
    leafCount: 0,
    currentPath: [0],
    saveState: 'saved',
    saveError: null,
    externalChange: false,
    hasUnsavedChanges: false,
    canUndo: false,
    canRedo: false,
    readOnly: false,
    locked: false,
    connection: 'ok',
    otherDeckAtAddress: null,
    revealStatus: 'none',
    theme: null,
    hasCustomCssLink: false,
    plugins: { highlight: false, math: false, notes: false, svgAnim: false },
    revealOptions: { ok: false, reason: 'No deck loaded.' },
    slideSize: { ok: false, reason: 'No deck loaded.', size: null },
    libStatus: null,
    libError: null,
    cssRevision: 0,
    cssError: null,
    template: null,
    revision: 0,
  };

  // Autosave state.
  private dirty = false;
  private saving: Promise<void> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  /** Called right before editing is locked because the server is gone (commit text edits). */
  private beforeConnectionLock: (() => void) | null = null;

  constructor(private readonly api: Api) {}

  // ---- subscription (React) ----
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): SessionSnapshot => this.snapshot;

  onChange(listener: (change: SessionChange) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private update(patch: Partial<SessionSnapshot>) {
    this.snapshot = {
      ...this.snapshot,
      hasUnsavedChanges: this.dirty || this.saving !== null,
      ...patch,
    };
    for (const l of this.listeners) l();
  }

  private emit(change: SessionChange) {
    // A failing listener (e.g. the preview) must not stop the others or the autosave after emit.
    for (const l of this.changeListeners) {
      try {
        l(change);
      } catch (err) {
        setTimeout(() => {
          throw err;
        });
      }
    }
  }

  /** Recompute derived state after the deck DOM changed. */
  private refresh(extra: Partial<SessionSnapshot> = {}) {
    const doc = this.doc;
    const refs = doc ? listSlides(doc) : [];
    const slides: SlideItem[] = refs.map((s) => ({
      path: s.path,
      key: s.path.join('.'),
      title:
        slideHeading(s.element) ||
        placeholderHint(s.element) ||
        (s.isStack ? '(vertical stack)' : ''),
      untitled: !s.isStack && !slideHeading(s.element) && !placeholderHint(s.element),
      isStack: s.isStack,
      autoAnimate: !s.isStack && isAutoAnimateFromPrevious(s.element),
      canAutoAnimate: !s.isStack && canAutoAnimate(s.element),
    }));
    this.update({
      title: doc?.title ?? '',
      slides,
      leafCount: refs.filter((s) => !s.isStack).length,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      revealStatus: doc ? revealAssetStatus(findRevealAssets(doc)) : 'none',
      theme: doc ? getTheme(doc) : null,
      hasCustomCssLink: doc ? !!findCustomCssLink(doc) : false,
      plugins: doc
        ? pluginStatus(doc)
        : { highlight: false, math: false, notes: false, svgAnim: false },
      revealOptions: doc ? getRevealOptions(doc) : { ok: false, reason: 'No deck loaded.' },
      slideSize: doc ? getSlideSize(doc) : { ok: false, reason: 'No deck loaded.', size: null },
      revision: this.snapshot.revision + 1,
      ...extra,
    });
  }

  // ---- loading ----
  async load(): Promise<void> {
    this.update({ screen: 'loading', error: null });
    try {
      const [health, deckStatus] = await Promise.all([this.api.health(), this.api.deck()]);
      this.update({ health, deckStatus, readOnly: !deckStatus.writable });
      if (!deckStatus.hasIndex) {
        this.update({ screen: 'create' });
        return;
      }
      const source = await this.api.source();
      this.open(source.html, source.version);
    } catch (err) {
      this.update({ screen: 'error', error: String(err instanceof Error ? err.message : err) });
    }
  }

  private open(html: string, version: string) {
    this.doc = parseDeck(html, this.parser);
    this.version = version;
    this.history.clear();
    this.dirty = false;
    if (!getSlidesContainer(this.doc)) {
      this.update({ screen: 'not-reveal' });
      return;
    }
    const first = listSlides(this.doc).find((s) => !s.isStack);
    this.refresh({
      screen: 'ready',
      saveState: 'saved',
      saveError: null,
      externalChange: false,
      currentPath: first?.path ?? [0],
    });
    this.emit({ kind: 'rebuild' });
    void this.refreshLib();
  }

  // ---- lib/ ----

  /** Compare the deck's lib/ with slidesmith's bundled files (banner, Setup). */
  async refreshLib(): Promise<void> {
    try {
      this.update({ libStatus: await this.api.libStatus() });
    } catch {
      // not essential: the banner just doesn't show
    }
  }

  /**
   * Update lib/: missing and outdated slidesmith files plus the edited/different ones in
   * `replace`. One undo step (the server keeps the old files). Returns the number of files.
   */
  async updateLib(replace: string[]): Promise<number> {
    if (this.blocked() || this.deckStash) return 0;
    const { updateId, changed } = await this.api.updateLib(replace);
    if (updateId) {
      this.history.push({
        kind: 'lib',
        updateId,
        before: `lib:${updateId}:before`,
        after: `lib:${updateId}:after`,
        label: 'Update lib/',
      });
      this.update({ libError: null });
      this.refresh();
      this.emit({ kind: 'rebuild' });
    }
    await this.refreshLib();
    return changed;
  }

  dismissLibError() {
    this.update({ libError: null });
  }

  private async applyLibEntry(updateId: string, state: 'before' | 'after') {
    try {
      await this.api.restoreLib(updateId, state);
      this.update({ libError: null });
      this.emit({ kind: 'rebuild' });
    } catch (err) {
      // Put the entry back where it was (undo failed: still undoable).
      if (state === 'before') this.history.redo();
      else this.history.undo();
      this.refresh();
      this.update({ libError: err instanceof Error ? err.message : String(err) });
    }
    await this.refreshLib();
  }

  // ---- slidesmith blocks in theme/custom.css ----

  /** custom.css writes run one after another (each re-reads the file first). */
  private cssQueue: Promise<unknown> = Promise.resolve();

  private queueCss<T>(task: () => Promise<T>): Promise<T> {
    const run = this.cssQueue.then(task, task);
    this.cssQueue = run.catch(() => undefined);
    return run;
  }

  /** The current text of a slidesmith block in custom.css ('' = none; null = no end marker). */
  async readCssBlock(block: CssBlockId): Promise<{ css: string | null; text: string | null }> {
    const { css } = await this.api.customCss();
    return { css, text: getCssBlock(css, block) };
  }

  /**
   * Replace a slidesmith block in `theme/custom.css` (`next` gets the block's current text and
   * returns the new one, '' = remove). The file is re-read right before writing, so other edits
   * survive. One undo step; consecutive calls with the same `mergeKey` merge. Returns whether the
   * file changed; failures throw with a readable message (and set `cssError`).
   */
  updateCssBlock(
    block: CssBlockId,
    next: (current: string) => string,
    label: string,
    mergeKey?: string,
  ): Promise<boolean> {
    if (this.blocked() || this.deckStash) return Promise.resolve(false);
    return this.queueCss(async () => {
      try {
        const { css, version } = await this.api.customCss();
        const before = getCssBlock(css, block);
        if (before === null) throw new Error(brokenBlockMessage(block));
        const after = next(before);
        if (after === before) return false;
        const text = setCssBlock(css, block, after)!;
        await this.api.saveCustomCss(text, version);
        this.history.push(
          { kind: 'css', block, before, after, label },
          { mergeKey: mergeKey ?? mergeHint() },
        );
        this.refresh({ cssRevision: this.snapshot.cssRevision + 1, cssError: null });
        return true;
      } catch (err) {
        const message = cssErrorMessage(err);
        this.update({ cssError: message });
        throw new Error(message, { cause: err });
      }
    });
  }

  /**
   * Save the theme designer's design as the theme block of custom.css (bundled fonts it uses are
   * copied into lib/fonts/ first). One undo step per `mergeKey` run.
   */
  async setThemeDesign(
    design: ThemeDesign,
    fonts: readonly BundledFont[],
    mergeKey?: string,
  ): Promise<boolean> {
    if (this.blocked() || this.deckStash) return false;
    try {
      for (const id of designBundledFonts(design)) await this.api.addFont(id);
    } catch (err) {
      const message = `Could not copy the font into lib/fonts/: ${err instanceof Error ? err.message : String(err)}`;
      this.update({ cssError: message });
      throw new Error(message, { cause: err });
    }
    const changed = await this.updateCssBlock(
      'theme',
      () => themeBlockText(design, fonts),
      'Theme',
      mergeKey,
    );
    if (changed && !this.snapshot.hasCustomCssLink) this.addCustomCssLink();
    return changed;
  }

  dismissCssError() {
    this.update({ cssError: null });
  }

  private applyCssEntry(block: CssBlockId, text: string, state: 'before' | 'after') {
    void this.queueCss(async () => {
      try {
        const { css, version } = await this.api.customCss();
        const next = setCssBlock(css, block, text);
        if (next === null) throw new Error(brokenBlockMessage(block));
        if (next !== (css ?? '')) await this.api.saveCustomCss(next, version);
        this.update({ cssRevision: this.snapshot.cssRevision + 1, cssError: null });
      } catch (err) {
        // Put the entry back where it was.
        if (state === 'before') this.history.redo();
        else this.history.undo();
        this.refresh({ cssError: cssErrorMessage(err) });
      }
    });
  }

  async create(title: string, size?: SlideSize): Promise<void> {
    const source = await this.api.create(title, size);
    const deckStatus = await this.api.deck();
    this.update({ deckStatus });
    this.open(source.html, source.version);
  }

  /** Edits are refused when the deck is read-only, an AI suggestion is shown or the server is gone. */
  private blocked(): boolean {
    return this.snapshot.readOnly || this.snapshot.locked || this.snapshot.connection === 'lost';
  }

  // ---- connection ----
  /** Check regularly that the server still runs (and while it is gone, whether it is back). */
  watchConnection(): () => void {
    const tick = async () => {
      this.heartbeatTimer = null;
      await this.checkConnection();
      this.heartbeatTimer = setTimeout(() => void tick(), HEARTBEAT_MS[this.snapshot.connection]);
    };
    this.heartbeatTimer = setTimeout(() => void tick(), HEARTBEAT_MS.ok);
    return () => {
      if (this.heartbeatTimer) clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    };
  }

  setBeforeConnectionLock(fn: (() => void) | null) {
    this.beforeConnectionLock = fn;
  }

  /** One connection check (exposed for tests). */
  async checkConnection(): Promise<void> {
    if (this.snapshot.screen !== 'ready') return;
    const lost = this.snapshot.connection === 'lost';
    if (!lost && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    try {
      await this.api.health();
      if (!lost) return;
      // Something answers again at this address: only reconnect to the same deck folder.
      const status = await this.api.deck();
      if (status.hostPath !== this.snapshot.deckStatus?.hostPath) {
        this.update({ otherDeckAtAddress: status.hostPath });
        return;
      }
      this.update({ connection: 'ok', otherDeckAtAddress: null, deckStatus: status });
      if (this.dirty) void this.saveNow();
      else void this.checkExternalChange();
    } catch (err) {
      if (err instanceof NetworkError) this.connectionLost();
    }
  }

  private connectionLost() {
    if (this.snapshot.connection === 'lost') return;
    try {
      this.beforeConnectionLock?.();
    } catch {
      // the lock must happen anyway
    }
    for (const t of [this.saveTimer, this.retryTimer]) if (t) clearTimeout(t);
    this.saveTimer = this.retryTimer = null;
    this.update({
      connection: 'lost',
      saveState: this.snapshot.saveState === 'error' ? 'dirty' : this.snapshot.saveState,
      saveError: null,
    });
  }

  /** The deck as it is in this tab (to download unsaved changes when saving is impossible). */
  currentHtml(): string | null {
    const doc = this.deckStash?.doc ?? this.doc;
    return doc ? serializeDeck(doc) : null;
  }

  /** Lock/unlock editing while an AI suggestion is shown on the canvas. */
  setLocked(locked: boolean) {
    if (this.snapshot.locked !== locked) this.update({ locked });
  }

  // ---- navigation ----
  setCurrentPath(path: number[]) {
    if (path.join('.') !== this.snapshot.currentPath.join('.')) this.update({ currentPath: path });
  }

  navigate(path: number[]) {
    if (this.snapshot.locked) return;
    this.setCurrentPath(path);
    this.emit({ kind: 'navigate', path });
  }

  // ---- edits ----
  private requireDoc(): Document {
    if (!this.doc) throw new Error('No deck loaded');
    return this.doc;
  }

  /**
   * Run `mutate` on one slide and record it as one undo step. Returns false for a no-op.
   * `change` decides how the preview is updated (default: patch the slide).
   */
  private editSlide(
    section: Element,
    label: string,
    mutate: () => void,
    opts: { change?: (path: number[]) => SessionChange; mergeKey?: string } = {},
  ): boolean {
    const path = slidePath(section);
    if (!path || this.blocked()) return false;
    const before = innerHtmlOf(section);
    mutate();
    // Scale bars linked to a calibrated image follow it (no-op without bars).
    syncScaleBars(section);
    const after = innerHtmlOf(section);
    if (before === after) return false;
    this.history.push(
      { kind: 'slide', path, before, after, label },
      { mergeKey: opts.mergeKey ?? mergeHint() },
    );
    this.refresh();
    this.emit(opts.change ? opts.change(path) : { kind: 'slide', path });
    this.markDirty();
    return true;
  }

  /** Replace the inner HTML of a text block (an element of the deck DOM) after inline editing. */
  commitText(element: Element, html: string): boolean {
    if (element.innerHTML === html) return false;
    const section = element.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Edit text', () => (element.innerHTML = html), {
      change: () => ({ kind: 'text' }),
    });
  }

  /** Enter in a list item: keep `headHtml` in the item and put `tailHtml` in a new item after it. */
  splitListItem(li: Element, headHtml: string, tailHtml: string): void {
    const section = li.closest('section');
    if (!section) return;
    const next = this.requireDoc().createElement('li');
    this.editSlide(
      section,
      'New list item',
      () => {
        li.innerHTML = headHtml;
        next.innerHTML = tailHtml;
        li.after(next);
      },
      { change: (path) => ({ kind: 'slide', path, focus: { element: next, at: 'start' } }) },
    );
  }

  /** Backspace in an empty list item: remove it and continue at the end of the previous one. */
  removeListItem(li: Element): void {
    const section = li.closest('section');
    const previous = li.previousElementSibling;
    if (!section || !previous || previous.localName !== 'li') return;
    this.editSlide(section, 'Remove list item', () => li.remove(), {
      change: (path) => ({ kind: 'slide', path, focus: { element: previous, at: 'end' } }),
    });
  }

  // ---- positioning ----

  /**
   * Write boxes (canvas px) of elements on one slide. `freeze` pins the slide's unpositioned
   * elements first (flow → free), in the same undo step.
   */
  applyGeometry(
    section: Element,
    boxes: Map<Element, Box>,
    opts: { freeze?: Map<Element, Box>; label: string; mergeKey?: string },
  ): boolean {
    return this.editSlide(
      section,
      opts.label,
      () => {
        if (opts.freeze) freezeSlide(section, opts.freeze);
        const resizedBars: Element[] = [];
        for (const [el, box] of boxes) {
          if (readShape(el)?.type === 'scalebar' && readBox(el).width !== box.width) {
            resizedBars.push(el);
          }
          setBox(el, { ...box, height: hasFixedHeight(el) ? box.height : undefined });
        }
        // A linked scale bar resized by hand takes a nice value from its new length.
        syncScaleBars(section, resizedBars);
      },
      {
        change: () => ({ kind: 'attrs', elements: positionableChildren(section) }),
        mergeKey: opts.mergeKey,
      },
    );
  }

  zOrder(section: Element, els: Element[], op: ZOrderOp, freeze?: Map<Element, Box>): boolean {
    return this.editSlide(
      section,
      'Change order',
      () => {
        if (freeze) freezeSlide(section, freeze);
        changeZOrder(section, els, op);
      },
      { change: () => ({ kind: 'attrs', elements: positionableChildren(section) }) },
    );
  }

  setAttribute(el: Element, name: string, value: string): boolean {
    const section = el.closest('section');
    if (!section || el.getAttribute(name) === value) return false;
    return this.editSlide(section, 'Change attribute', () => el.setAttribute(name, value), {
      change: () => ({ kind: 'attrs', elements: [el] }),
    });
  }

  /** Add an element (HTML of one element) to a slide, before its speaker notes. */
  insertElement(section: Element, html: string, label: string): Element | null {
    const doc = this.requireDoc();
    const tpl = doc.createElement('template');
    tpl.innerHTML = html.trim();
    const el = tpl.content.firstElementChild;
    if (!el) return null;
    const node = doc.importNode(el, true) as Element;
    const ok = this.editSlide(section, label, () => {
      // Before the speaker notes, on its own line.
      insertChildIndented(section, node, section.querySelector(':scope > aside.notes'));
    });
    return ok ? node : null;
  }

  deleteElements(section: Element, els: Element[]): boolean {
    return this.editSlide(section, 'Delete', () => {
      for (const el of els) {
        const prev = el.previousSibling;
        if (prev?.nodeType === 3 && !(prev.textContent ?? '').trim()) prev.remove();
        el.remove();
      }
      pruneAnimSteps(section);
      pruneMotionPaths(section);
    });
  }

  /**
   * Option-drag: copies of the dragged elements at their new boxes, the originals stay where they
   * were (one undo step). Returns the copies.
   */
  duplicateMoved(
    section: Element,
    boxes: Map<Element, Box>,
    freeze?: Map<Element, Box>,
  ): Element[] {
    const copies: Element[] = [];
    this.editSlide(section, 'Duplicate', () => {
      if (freeze) freezeSlide(section, freeze);
      for (const [el, box] of boxes) {
        const copy = duplicateElement(el);
        setBox(copy, { ...box, height: hasFixedHeight(copy) ? box.height : undefined });
        copies.push(copy);
      }
    });
    return copies;
  }

  duplicateElements(section: Element, els: Element[], freeze?: Map<Element, Box>): Element[] {
    const copies: Element[] = [];
    this.editSlide(section, 'Duplicate', () => {
      if (freeze) freezeSlide(section, freeze);
      for (const el of els) copies.push(duplicateElement(el));
    });
    return copies;
  }

  /**
   * Upload an image to `assets/` and add it to the slide: natural size, at most 60% of the canvas,
   * centred on `center` (canvas px) or on the canvas.
   */
  async addImage(
    section: Element,
    file: File,
    canvas: { width: number; height: number },
    center?: { x: number; y: number },
  ): Promise<Element | null> {
    if (this.blocked()) return null;
    if (isSvgFile(file)) return this.addSvg(section, file, canvas, center);
    const up = await this.uploadImage(file);
    if (!up) return null;
    const { path, natural } = up;
    const scale = Math.min(
      1,
      (canvas.width * IMAGE_MAX_SHARE) / natural.width,
      (canvas.height * IMAGE_MAX_SHARE) / natural.height,
    );
    const width = Math.max(1, Math.round(natural.width * scale));
    const height = Math.max(1, Math.round(natural.height * scale));
    const cx = center?.x ?? canvas.width / 2;
    const cy = center?.y ?? canvas.height / 2;
    const left = Math.round(Math.min(Math.max(cx - width / 2, 0), canvas.width - width));
    const top = Math.round(Math.min(Math.max(cy - height / 2, 0), canvas.height - height));
    const calibration = up.scale
      ? ` data-ss-scale="${escapeHtml(JSON.stringify({ v: 1, key: newScaleKey(this.requireDoc()), unit: up.scale.unit, width: Number(up.scale.width.toPrecision(6)) }))}"`
      : '';
    const html = `<img src="${escapeHtml(path)}" alt=""${calibration} style="position: absolute; left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px; max-width: none; max-height: none">`;
    return this.insertElement(section, html, 'Add image');
  }

  /** Asks which page of a PDF with several pages to import (null = cancel). Set by the editor. */
  private choosePdfPage: (pages: number, name: string) => Promise<number | null> = () =>
    Promise.resolve(1);

  setPdfPageChooser(choose: (pages: number, name: string) => Promise<number | null>) {
    this.choosePdfPage = choose;
  }

  /**
   * Upload an image file for an `<img>`: TIFF → PNG (with ImageJ calibration), PDF → SVG; the
   * originals are kept in `assets/`. null when the user cancelled.
   */
  private async uploadImage(file: File): Promise<{
    path: string;
    natural: { width: number; height: number };
    scale: { unit: string; width: number } | null;
  } | null> {
    if (isTiffFile(file)) {
      const name = file.name || 'image.tif';
      const tiff = await tiffToPng(await file.arrayBuffer()).catch((e: unknown) => {
        throw new Error(`The TIFF file could not be read: ${e instanceof Error ? e.message : e}`);
      });
      const [, { path }] = await Promise.all([
        this.api.uploadAsset(file, name),
        this.api.uploadAsset(tiff.png, pngName(name)),
      ]);
      return { path, natural: { width: tiff.width, height: tiff.height }, scale: tiff.scale };
    }
    if (isPdfFile(file)) {
      const name = file.name || 'figure.pdf';
      const { path: pdf } = await this.api.uploadAsset(file, name);
      let res = await this.api.pdfToSvg(pdf);
      if (!res.path) {
        const page = await this.choosePdfPage(res.pages, name);
        if (page === null) return null;
        res = await this.api.pdfToSvg(pdf, page);
      }
      const path = res.path!;
      const blob = await fetch(`/deck/${path.split('/').map(encodeURIComponent).join('/')}`).then(
        (r) => r.blob(),
      );
      return { path, natural: await naturalSize(blob), scale: null };
    }
    const [{ path }, natural] = await Promise.all([
      this.api.uploadAsset(file, file.name || 'pasted-image.png'),
      naturalSize(file),
    ]);
    return { path, natural, scale: null };
  }

  /**
   * An existing `<img>` showing a TIFF (only Safari can): convert it to PNG next to it and point the
   * image there (box kept; ImageJ calibration added if the image has none).
   */
  async convertTiffImage(img: Element): Promise<boolean> {
    const section = img.closest('section');
    const src = img.getAttribute('src') ?? '';
    if (!section || !isTiffSrc(src) || this.blocked()) return false;
    if (isOutsideDeckUrl(src)) {
      throw new Error('The TIFF is outside the deck folder, which slidesmith cannot read.');
    }
    const res = await fetch(`/deck/${src.replace(/^\.\//, '')}`);
    if (!res.ok) throw new Error(`${src} could not be loaded (${res.status})`);
    const tiff = await tiffToPng(await res.arrayBuffer());
    const name = decodeURIComponent(src.split(/[?#]/)[0]!.split('/').pop() ?? 'image.tif');
    const { path } = await this.api.uploadAsset(tiff.png, pngName(name));
    return this.editSlide(section, 'Convert TIFF to PNG', () => {
      img.setAttribute('src', path);
      if (tiff.scale && !readScale(img)) setScaleOp(img, tiff.scale.unit, tiff.scale.width);
    });
  }

  // ---- SVG import & animation (Phase 5) ----

  /** Parse, sanitize and prefix an SVG for `section` (throws with a readable reason). */
  private inlineSvg(section: Element, text: string, src: string, alt = ''): Element {
    const doc = this.requireDoc();
    const result = importSvg(doc, text, new DOMParser(), {
      prefix: chooseSvgPrefix(doc, section, src),
      src,
      alt,
    });
    if (!result.ok) throw new Error(`The SVG could not be imported: ${result.reason}`);
    return result.svg;
  }

  /**
   * Upload an SVG to `assets/` (the original stays there) and inline it on the slide, sized like
   * an image (at most 60% of the canvas).
   */
  async addSvg(
    section: Element,
    file: File,
    canvas: { width: number; height: number },
    center?: { x: number; y: number },
  ): Promise<Element | null> {
    const [{ path }, text] = await Promise.all([
      this.api.uploadAsset(file, file.name || 'figure.svg'),
      file.text(),
    ]);
    const svg = this.inlineSvg(section, text, path);
    const natural = svgNaturalSize(svg);
    const scale = Math.min(
      (canvas.width * IMAGE_MAX_SHARE) / natural.width,
      (canvas.height * IMAGE_MAX_SHARE) / natural.height,
      natural.width < 200 ? 4 : 1,
    );
    const width = Math.max(1, Math.round(natural.width * scale));
    const height = Math.max(1, Math.round(natural.height * scale));
    const cx = center?.x ?? canvas.width / 2;
    const cy = center?.y ?? canvas.height / 2;
    setBox(svg, {
      left: Math.round(Math.min(Math.max(cx - width / 2, 0), canvas.width - width)),
      top: Math.round(Math.min(Math.max(cy - height / 2, 0), canvas.height - height)),
      width,
      height,
    });
    let added: Element | null = null;
    this.editSlide(section, 'Add SVG', () => {
      insertChildIndented(section, svg, section.querySelector(':scope > aside.notes'));
      added = svg;
    });
    return added;
  }

  /**
   * Replace `<img src="….svg">` with the inlined SVG (same box, alt text kept). With `file`, that
   * file is copied into `assets/` and used instead (for pictures outside the deck folder).
   */
  async makeAnimatable(img: Element, file?: File): Promise<Element | null> {
    const section = img.closest('section');
    let src = img.getAttribute('src') ?? '';
    if (!section || this.blocked()) return null;
    let text: string;
    if (file) {
      const [{ path }, content] = await Promise.all([
        this.api.uploadAsset(file, file.name || 'figure.svg'),
        file.text(),
      ]);
      src = path;
      text = content;
    } else {
      if (isOutsideDeckUrl(src)) {
        throw new Error(`${src} is outside the deck folder; choose the file to copy it in.`);
      }
      const res = await fetch(new URL(src, new URL('/deck/', location.href)));
      text = res.ok ? await res.text() : '';
      if (!res.ok || !/<svg[\s>]/i.test(text)) {
        throw new Error(`Could not read ${src}${res.ok ? '' : ` (${res.status})`}.`);
      }
    }
    const svg = this.inlineSvg(section, text, src, img.getAttribute('alt') ?? '');
    for (const name of ['style', 'class', 'data-id']) {
      const value = img.getAttribute(name);
      if (value !== null) svg.setAttribute(name, value);
    }
    for (const attr of Array.from(img.attributes)) {
      if (attr.name.startsWith('data-fragment') || attr.name.startsWith('data-auto-animate')) {
        svg.setAttribute(attr.name, attr.value);
      }
    }
    if (readStyleProps(svg, ['position']).position !== 'absolute') {
      // A picture in the normal flow: keep its size (an inline SVG without one fills the width).
      const natural = svgNaturalSize(svg);
      svg.setAttribute('width', img.getAttribute('width') ?? String(Math.round(natural.width)));
      svg.setAttribute('height', img.getAttribute('height') ?? String(Math.round(natural.height)));
    }
    if (!img.isConnected) return null;
    let out: Element | null = null;
    this.editSlide(section, 'Make animatable', () => {
      img.replaceWith(svg);
      out = svg;
    });
    return out;
  }

  /** Add an animation step; returns its id (null when nothing changed). */
  addAnimStep(section: Element, step: Omit<AnimStep, 'id'>): string | null {
    if (this.deckStash) return null; // templates can't store SVG animation steps
    let id: string | null = null;
    const ok = this.editSlide(section, 'Add animation', () => {
      id = addAnimStepOp(section, step);
    });
    return ok ? id : null;
  }

  /** Change a step (merging quick edits of the same step into one undo entry); returns its id. */
  updateAnimStep(section: Element, id: string, next: AnimStep, mergeKey?: string): string {
    let out = id;
    this.editSlide(
      section,
      'Change animation',
      () => {
        out = updateAnimStepOp(section, id, next);
        pruneMotionPaths(section);
      },
      { mergeKey },
    );
    return out;
  }

  removeAnimStep(section: Element, id: string): boolean {
    return this.editSlide(section, 'Delete animation', () => {
      removeAnimStepOp(section, id);
      pruneMotionPaths(section);
    });
  }

  /**
   * Add a path drawn with the pen to `svg` and make step `id` follow it (`next` = the step with
   * any other changes), as one undo step. Returns the step's id.
   */
  addMotionPath(section: Element, svg: Element, d: string, id: string, next: AnimStep): string {
    let out = id;
    this.editSlide(section, 'Draw motion path', () => {
      const path = addMotionPathOp(svg, d);
      out = updateAnimStepOp(section, id, { ...next, type: 'path', path });
      pruneMotionPaths(section);
    });
    return out;
  }

  /** New points for a drawn motion path. */
  setMotionPathD(path: Element, d: string): boolean {
    const section = path.closest('section');
    if (!section || path.getAttribute('d') === d) return false;
    return this.editSlide(section, 'Edit motion path', () => path.setAttribute('d', d));
  }

  /**
   * Per-slide state of an SVG group (cross-slide morphs). `transform` = the matrix that shows it
   * (measured in the preview).
   */
  /**
   * Per-slide layer state of an SVG group. `measured` comes from the preview: the matrix that
   * shows it and the indices of the group's shapes that have a stroke (see `layerShapes`).
   */
  setLayerState(
    el: Element,
    layer: LayerState,
    measured: { transform: string; stroked?: number[] },
    mergeKey?: string,
  ): boolean {
    const section = el.closest('section');
    if (!section) return false;
    return this.editSlide(
      section,
      'Change layer',
      () => writeLayerState(el, layer, measured.transform, measured.stroked),
      { mergeKey },
    );
  }

  /**
   * Insert a copy of the slide after it that shows the end state of its SVG animations (layer
   * states by id, with their measured transforms), without steps, auto-animating from the
   * original (one undo step).
   */
  duplicateWithEndState(
    path: number[],
    layers: Record<string, LayerState>,
    transforms: Record<string, string>,
    stroked: Record<string, number[]> = {},
  ): boolean {
    return this.editStructure('Duplicate with end state', (doc) => {
      const next = duplicateSlideOp(doc, path);
      const copy = getSlideAt(doc, next);
      if (!copy) return null;
      applyEndState(
        copy,
        new Map(Object.entries(layers)),
        new Map(Object.entries(transforms)),
        new Map(Object.entries(stroked)),
      );
      setAutoAnimateFromPrevious(copy, true);
      // Already on when the original auto-animates: pair the SVG copies anyway.
      const original = getSlideAt(doc, path);
      if (original) pairAutoAnimateElements(original, copy);
      return next;
    });
  }

  moveAnimStep(section: Element, id: string, delta: -1 | 1): boolean {
    return this.editSlide(section, 'Reorder animation', () => moveAnimStepOp(section, id, delta));
  }

  // ---- shapes (Phase 5c) ----

  /** Insert a shape built by `build` (gets the document and a fresh SVG id prefix). */
  addShape(section: Element, build: (doc: Document, prefix: string) => Element): Element | null {
    const doc = this.requireDoc();
    const el = build(doc, chooseSvgPrefix(doc, section, null));
    const ok = this.editSlide(section, 'Add shape', () => {
      insertChildIndented(section, el, section.querySelector(':scope > aside.notes'));
      // A scale bar drawn on a calibrated image is linked to it.
      if (readShape(el)?.type === 'scalebar') {
        const b = readBox(el);
        const target = findCalibratedUnder(section, {
          left: b.left ?? 0,
          top: b.top ?? 0,
          width: b.width ?? 0,
          height: b.height ?? 0,
        });
        if (target) linkScaleBar(el, target);
      }
    });
    return ok ? el : null;
  }

  /**
   * Calibrate an image or inline SVG: `distance` canvas px on it are `value` `unit`. A slide that
   * isn't positioned yet is frozen first (`freeze`, same undo step).
   */
  setScale(
    el: Element,
    unit: string,
    value: number,
    distance: number,
    freeze?: Map<Element, Box>,
  ): boolean {
    const section = el.closest('section');
    if (!section || !(value > 0) || !(distance > 0)) return false;
    return this.editSlide(section, 'Set scale', () => {
      if (freeze) freezeSlide(section, freeze);
      const width = readBox(el).width;
      if (width) setScaleOp(el, unit, (value * width) / distance);
    });
  }

  clearScale(el: Element): boolean {
    const section = el.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Clear scale', () => clearScaleOp(el));
  }

  /** Link a scale bar to a calibrated element (or unlink it: null). */
  linkScaleBar(bar: Element, target: Element | null): boolean {
    const section = bar.closest('section');
    if (!section) return false;
    return this.editSlide(section, target ? 'Link scale bar' : 'Unlink scale bar', () => {
      if (target) linkScaleBar(bar, target);
      else setShapeParamsOp(bar, { ref: undefined });
    });
  }

  /** Style of shapes on one slide (fill/stroke null = none). */
  setShapeStyle(els: Element[], patch: Partial<ShapeStyle>, mergeKey?: string): boolean {
    const section = els[0]?.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Change shape', () => setShapeStyleOp(els, patch), { mergeKey });
  }

  setShapeParams(els: Element[], patch: Partial<ShapeParams>, mergeKey?: string): boolean {
    const section = els[0]?.closest('section');
    if (!section) return false;
    return this.editSlide(
      section,
      'Change shape',
      () =>
        els.forEach((el) => {
          const { bend, ...rest } = patch;
          setShapeParamsOp(el, rest);
          // A line's box follows its curve.
          const ends = bend !== undefined ? lineEndsOnCanvas(el) : null;
          if (ends) setLineEndsOp(el, ends.from, ends.to, bend!);
          else if (bend !== undefined) setShapeParamsOp(el, { bend });
        }),
      { mergeKey },
    );
  }

  /** A line's end points and bend (canvas px). */
  setLineEnds(el: Element, from: Pt, to: Pt, bend: number): boolean {
    const section = el.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Change line', () => setLineEndsOp(el, from, to, bend));
  }

  /** New path data of a path shape (box coordinates). */
  setShapePath(el: Element, d: string): boolean {
    const section = el.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Edit points', () => setShapePathOp(el, d));
  }

  convertToPath(el: Element): boolean {
    const section = el.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Convert to path', () => {
      convertToPathOp(el);
    });
  }

  /** The shape's text element, created (empty) if missing. */
  addShapeText(el: Element): Element | null {
    const existing = shapeText(el);
    if (existing) return existing;
    const section = el.closest('section');
    if (!section) return null;
    let text: Element | null = null;
    this.editSlide(section, 'Add text', () => {
      text = ensureShapeText(el);
    });
    return text;
  }

  /**
   * Remove a shape's text element if it stayed empty. Right after "Add text" that step is dropped
   * (no undo entry for typing nothing).
   */
  pruneShapeText(el: Element): void {
    const text = shapeText(el);
    const section = el.closest('section');
    if (!text || !section || (text.textContent ?? '').trim()) return;
    const last = this.history.peek();
    const path = slidePath(section);
    if (
      last?.kind === 'slide' &&
      last.label === 'Add text' &&
      path &&
      last.path.join('.') === path.join('.') &&
      last.after === innerHtmlOf(section)
    ) {
      this.history.discardLast();
      this.applyEntry(last, 'before');
      return;
    }
    this.editSlide(section, 'Remove text', () => pruneShapeTextOp(el));
  }

  setShapeTextStyle(els: Element[], patch: Partial<ShapeTextStyle>, mergeKey?: string): boolean {
    const section = els[0]?.closest('section');
    if (!section) return false;
    return this.editSlide(
      section,
      'Change text',
      () => els.forEach((el) => setShapeTextStyleOp(el, patch)),
      { mergeKey },
    );
  }

  // ---- reveal.js features (Phase 4) ----

  /**
   * Fragment effect for elements (null removes it). With `oneByOne`, lists get the effect on each
   * item instead.
   */
  setFragment(section: Element, els: Element[], effect: FragmentEffect | null, oneByOne = false) {
    return this.editSlide(section, effect ? 'Set fragment' : 'Remove fragment', () => {
      for (const el of els) {
        if (oneByOne && (el.localName === 'ul' || el.localName === 'ol')) {
          setListOneByOne(el, effect);
        } else {
          if (el.localName === 'ul' || el.localName === 'ol') setListOneByOne(el, null);
          setFragmentEffect(el, effect);
        }
      }
    });
  }

  setFragmentOrder(section: Element, steps: Step[]) {
    return this.editSlide(section, 'Change build order', () => {
      setFragmentOrderOp(section, steps);
      syncAnimOrder(section);
    });
  }

  /** Set a deck-wide reveal.js option in the init script (one undo step). Returns an error. */
  setRevealOption(name: RevealOptionName, value: RevealOptionValue): string | null {
    let error: string | null = null;
    this.editDocument('Change setting', (doc) => {
      const r = setRevealOptionOp(doc, name, value);
      if (!r.ok) error = r.reason;
    });
    return error;
  }

  /**
   * Set or remove (value null) attributes of a slide's own <section>, e.g. its background or
   * transition. One undo step (a structure entry: the attributes are outside the inner HTML).
   */
  setSlideAttributes(section: Element, attrs: Record<string, string | null>, label: string) {
    const path = slidePath(section);
    if (!path) return false;
    return this.editStructure(label, () => {
      for (const [name, value] of Object.entries(attrs)) {
        if (value === null) section.removeAttribute(name);
        else section.setAttribute(name, value);
      }
      return path;
    });
  }

  /** Upload an image and use it as the slide's background. */
  async setSlideBackgroundImage(section: Element, file: File): Promise<boolean> {
    if (this.blocked()) return false;
    const { path } = await this.api.uploadAsset(file, file.name || 'background.png');
    if (!section.isConnected) return false;
    return this.setSlideAttributes(
      section,
      {
        'data-background-image': path,
        'data-background-size': section.getAttribute('data-background-size') ?? 'cover',
      },
      'Background image',
    );
  }

  /** Restack the slide's positioned children (`bottomToTop`); freezes a flow slide first. */
  setZOrder(section: Element, bottomToTop: Element[], freeze?: Map<Element, Box>): boolean {
    return this.editSlide(
      section,
      'Change order',
      () => {
        if (freeze) freezeSlide(section, freeze);
        setZOrderOp(section, bottomToTop);
      },
      { change: () => ({ kind: 'attrs', elements: positionableChildren(section) }) },
    );
  }

  /** Speaker notes from the notes pane (typing merges into one undo step per slide). */
  setNotes(section: Element, html: string): boolean {
    if (findNotes(section).kind === 'attribute') {
      // An attribute of the <section> itself: not part of the slide's inner HTML.
      const path = slidePath(section);
      return this.editStructure('Edit notes', () => (setNotesHtml(section, html) ? path : null));
    }
    return this.editSlide(section, 'Edit notes', () => setNotesHtml(section, html), {
      change: () => ({ kind: 'text' }),
      mergeKey: `notes:${slidePath(section)?.join('.')}`,
    });
  }

  // ---- AI suggestions (Phase 6), each one undo step ----

  /** Replace a slide's attributes and content with an accepted AI suggestion (same element). */
  applyAiSlide(section: Element, suggestion: Element): boolean {
    const path = slidePath(section);
    if (!path) return false;
    return this.editStructure('AI: edit slide', () => {
      for (const a of Array.from(section.attributes)) section.removeAttribute(a.name);
      for (const a of Array.from(suggestion.attributes)) section.setAttribute(a.name, a.value);
      section.replaceChildren(...Array.from(suggestion.childNodes));
      return path;
    });
  }

  /** Insert an accepted AI slide after `section` (in its vertical stack, if it is in one). */
  insertAiSlide(section: Element, suggestion: Element): boolean {
    if (this.deckStash) return false;
    const path = slidePath(section);
    if (!path) return false;
    const html = outerHtmlOf(suggestion);
    return this.editStructure('AI: new slide', (doc) =>
      path.length > 1 ? insertVerticalBelow(doc, path, html) : insertSlideAfter(doc, path, html),
    );
  }

  /** Replace the notes of a slide with accepted AI notes. */
  applyAiNotes(section: Element, html: string): boolean {
    if (findNotes(section).kind === 'attribute') {
      const path = slidePath(section);
      return this.editStructure('AI: notes', () => (setNotesHtml(section, html) ? path : null));
    }
    return this.editSlide(section, 'AI: notes', () => setNotesHtml(section, html), {
      change: () => ({ kind: 'text' }),
    });
  }

  /** Replace the animation steps of an SVG with an accepted AI proposal. */
  applyAiAnimation(section: Element, svg: Element, anim: AiAnimation): boolean {
    return this.editSlide(section, 'AI: animation', () => applyAiAnimationOp(section, svg, anim));
  }

  /** Notes of a slide for the pane. */
  notesOf(section: Element) {
    return findNotes(section);
  }

  /** Add a code block (centred, 70% of the canvas wide). */
  addCodeBlock(section: Element, canvas: { width: number; height: number }): Element | null {
    const width = Math.round(canvas.width * 0.7);
    const left = Math.round((canvas.width - width) / 2);
    const top = Math.round(canvas.height * 0.3);
    return this.insertElement(
      section,
      `<pre style="position: absolute; left: ${left}px; top: ${top}px; width: ${width}px"><code class="language-js" data-trim>function hello(name) {\n  return \`Hello, \${name}!\`;\n}</code></pre>`,
      'Add code',
    );
  }

  updateCodeBlock(pre: Element, next: Partial<Omit<CodeBlock, 'hasMarkup'>>, mergeKey?: string) {
    const section = pre.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Edit code', () => void writeCodeBlock(pre, next), { mergeKey });
  }

  /** Add a display-math block (centred). */
  addMathBlock(section: Element, latex: string, canvas: { width: number; height: number }) {
    const width = Math.round(canvas.width * 0.6);
    const left = Math.round((canvas.width - width) / 2);
    const top = Math.round(canvas.height * 0.4);
    return this.insertElement(
      section,
      `<div style="position: absolute; left: ${left}px; top: ${top}px; width: ${width}px">${escapeHtml(mathBlockText(latex))}</div>`,
      'Add math',
    );
  }

  updateMathBlock(el: Element, latex: string) {
    const section = el.closest('section');
    if (!section) return false;
    return this.editSlide(section, 'Edit math', () => void writeMathBlock(el, latex));
  }

  /** "Auto-animate from previous slide" (changes this slide and the one before). */
  setAutoAnimate(path: number[], on: boolean) {
    return this.editStructure(on ? 'Auto-animate on' : 'Auto-animate off', (doc) => {
      const section = getSlideAt(doc, path);
      if (!section || !setAutoAnimateFromPrevious(section, on)) return null;
      return path;
    });
  }

  /**
   * Load highlight, math (KaTeX) and notes in the deck: copies missing `lib/` files and edits the
   * init script (one undo step). Returns null on success, else the reason + manual instructions.
   */
  async enablePlugins(
    ids?: readonly DeckPluginId[],
  ): Promise<{ reason: string; manual: string } | null> {
    const doc = this.requireDoc();
    if (this.snapshot.readOnly) return { reason: 'The deck folder is read-only.', manual: '' };
    if (this.deckStash) {
      return {
        reason:
          'Plugins are part of the deck. Click Done, enable them there, then edit the template again.',
        manual: '',
      };
    }
    // Dry run on a copy first, so nothing is copied for a deck we can't edit.
    const trial = enablePluginsOp(doc.cloneNode(true) as Document, ids);
    if (!trial.ok) return { reason: trial.reason, manual: trial.manual };
    await this.api.ensureLib();
    void this.refreshLib();
    let failure: { reason: string; manual: string } | null = null;
    const label =
      ids?.length === 1 && ids[0] === 'svgAnim'
        ? 'Enable SVG animation'
        : 'Enable code, math & notes';
    this.editDocument(label, (d) => {
      const result = enablePluginsOp(d, ids);
      if (!result.ok) failure = { reason: result.reason, manual: result.manual };
    });
    return failure;
  }

  /** Add a text box in the middle of the slide. */
  addTextBox(section: Element, canvas: { width: number; height: number }): Element | null {
    const width = Math.round(canvas.width * 0.42);
    const left = Math.round((canvas.width - width) / 2);
    const top = Math.round(canvas.height / 2 - 50);
    return this.insertElement(
      section,
      `<p style="position: absolute; left: ${left}px; top: ${top}px; width: ${width}px">Text</p>`,
      'Add text box',
    );
  }

  // ---- slide structure ----

  /** Change the slide structure as one undo step; `mutate` returns the slide to show, or null. */
  private editStructure(label: string, mutate: (doc: Document) => number[] | null): boolean {
    const doc = this.requireDoc();
    const container = getSlidesContainer(doc);
    if (!container || this.blocked()) return false;
    const before = innerHtmlOf(container);
    const next = mutate(doc);
    const after = innerHtmlOf(container);
    if (!next || before === after) return false;
    this.history.push({ kind: 'slides', before, after, label }, { mergeKey: mergeHint() });
    const path = leafPath(doc, next);
    this.refresh({ currentPath: path });
    this.emit({ kind: 'structure', path });
    this.markDirty();
    return true;
  }

  addSlide(after: number[], html?: string) {
    if (this.deckStash) return false;
    return this.editStructure('Add slide', (doc) => insertSlideAfter(doc, after, html));
  }

  addVerticalSlide(below: number[], html?: string) {
    if (this.deckStash) return false;
    return this.editStructure('Add vertical slide', (doc) => insertVerticalBelow(doc, below, html));
  }

  /**
   * Add a slide from a template (after `path`, or as a vertical slide below it). Images embedded
   * in the template are written to `assets/` first. One undo step.
   */
  async addSlideFromTemplate(
    templateHtml: string,
    where: { after: number[] } | { below: number[] },
    canvas: { width: number; height: number },
  ): Promise<boolean> {
    const doc = this.requireDoc();
    if (this.blocked()) return false;
    const holder = doc.createElement('template');
    holder.innerHTML = templateHtml;
    for (const img of Array.from(holder.content.querySelectorAll('img[src^="data:"]'))) {
      const blob = await (await fetch(img.getAttribute('src')!)).blob();
      const ext = (/^image\/([a-z0-9+.-]+)/i.exec(blob.type)?.[1] ?? 'png')
        .replace('svg+xml', 'svg')
        .replace('jpeg', 'jpg');
      const name = img.getAttribute(ASSET_NAME_ATTR) || `template-image.${ext}`;
      const { path } = await this.api.uploadAsset(blob, name);
      img.setAttribute('src', path);
      img.removeAttribute(ASSET_NAME_ATTR);
    }
    const html = instantiateTemplate(doc, holder.innerHTML, canvas);
    return 'after' in where
      ? this.addSlide(where.after, html)
      : this.addVerticalSlide(where.below, html);
  }

  /**
   * The slide at `path` as template HTML: optionally text → placeholders, images embedded as data
   * URIs (named after their file, so inserting the template puts them back into `assets/`).
   */
  async templateFromSlide(
    path: number[],
    options: { name: string; placeholders: boolean },
  ): Promise<string> {
    const section = getSlideAt(this.requireDoc(), path);
    if (!section) throw new Error('The slide no longer exists.');
    const size = getSlideSize(this.requireDoc());
    const copy = slideToTemplate(section, { ...options, canvas: size.ok ? size : undefined });
    await this.embedImages(copy);
    return copy.outerHTML;
  }

  /** Switch the reveal.js theme (one undo step; the preview is rebuilt). */
  setTheme(name: string) {
    this.editDocument('Change theme', (doc) => setThemeOp(doc, name));
  }

  /** Slides with positioned elements (scaled when the slide size changes). */
  positionedSlideCount(): number {
    return this.doc ? countPositionedSlides(this.doc) : 0;
  }

  /**
   * Change the slide size; positioned content on every slide is scaled (one undo step, the
   * preview is rebuilt). Returns the reason when the deck's init script can't be changed.
   */
  setSlideSize(size: SlideSize): string | null {
    let reason: string | null = null;
    this.editDocument('Change slide size', (doc) => {
      const r = setSlideSizeOp(doc, size);
      if (!r.ok) reason = r.reason;
    });
    return reason;
  }

  /** Add the `theme/custom.css` link to the deck (one undo step). */
  addCustomCssLink() {
    this.editDocument('Add custom.css', (doc) => void addCustomCssLinkOp(doc));
  }

  private editDocument(label: string, mutate: (doc: Document) => void) {
    const doc = this.requireDoc();
    if (this.blocked() || this.deckStash) return; // the head is the deck's (template mode)
    const before = serializeDeck(doc);
    mutate(doc);
    const after = serializeDeck(doc);
    if (before === after) return;
    this.history.push({ kind: 'document', before, after, label });
    this.refresh();
    this.emit({ kind: 'rebuild' });
    this.markDirty();
  }

  /** Replace an image placeholder with an uploaded image fitted into its box. */
  async fillImagePlaceholder(placeholder: Element, file: File): Promise<Element | null> {
    const section = placeholder.closest('section');
    if (!section || this.blocked()) return null;
    if (isSvgFile(file)) {
      const [{ path }, text] = await Promise.all([
        this.api.uploadAsset(file, file.name || 'figure.svg'),
        file.text(),
      ]);
      const svg = this.inlineSvg(section, text, path);
      if (!placeholder.isConnected) return null;
      let out: Element | null = null;
      this.editSlide(section, 'Add SVG', () => {
        // Fit like an image, then put the SVG in the image's place with the same box.
        const img = fillImagePlaceholderOp(placeholder, path, svgNaturalSize(svg));
        svg.setAttribute('style', img.getAttribute('style') ?? '');
        img.replaceWith(svg);
        out = svg;
      });
      return out;
    }
    const up = await this.uploadImage(file);
    if (!up || !placeholder.isConnected) return null;
    let img: Element | null = null;
    this.editSlide(section, 'Add image', () => {
      img = fillImagePlaceholderOp(placeholder, up.path, up.natural);
      if (up.scale) setScaleOp(img, up.scale.unit, up.scale.width);
    });
    return img;
  }

  duplicateSlide(path: number[]) {
    if (this.deckStash) return false;
    return this.editStructure('Duplicate slide', (doc) => duplicateSlideOp(doc, path));
  }

  deleteSlide(path: number[]) {
    if (this.deckStash) return false;
    return this.editStructure('Delete slide', (doc) => deleteSlideOp(doc, path));
  }

  moveSlide(from: number[], to: MoveTarget) {
    if (this.deckStash) return false;
    return this.editStructure('Move slide', (doc) => moveSlideOp(doc, from, to));
  }

  /**
   * Replace the slide at `path` with the HTML editor's content (one or more sections).
   * Returns an error message, or null on success.
   */
  replaceSlide(path: number[], html: string): string | null {
    const doc = this.requireDoc();
    const section = getSlideAt(doc, path);
    if (!section || !getSlidesContainer(doc)) return 'The slide no longer exists.';
    if (this.snapshot.readOnly) return 'The deck folder is read-only.';
    const result = parseSlidesEdit(html, doc);
    if (!result.ok) return result.error;
    if (this.deckStash && result.sections.length !== 1) return 'A template has exactly one slide.';
    this.editStructure('Edit slide HTML', () => {
      section.replaceWith(...result.sections);
      return slidePath(result.sections[0]!) ?? path;
    });
    return null;
  }

  /**
   * Point the deck's reveal.js references at the bundled copy in `lib/reveal/` (copying missing
   * files first). Undoable. Returns the URLs that have no bundled equivalent and were kept.
   */
  async adoptBundledReveal(): Promise<string[]> {
    if (this.deckStash) return [];
    const doc = this.requireDoc();
    await this.api.ensureLib();
    void this.refreshLib();
    const before = serializeDeck(doc);
    const skipped = rewriteRevealAssets(findRevealAssets(doc), BUNDLED_REVEAL_DIR);
    const after = serializeDeck(doc);
    this.history.push({ kind: 'document', before, after, label: 'Use bundled reveal.js' });
    this.refresh();
    this.emit({ kind: 'rebuild' });
    this.markDirty();
    return skipped.map((a) => a.url);
  }

  // ---- template mode ----

  /** Editing a template (the deck is stashed): deck-only operations refuse. */
  get inTemplateMode(): boolean {
    return this.deckStash !== null;
  }

  private canvasOf(doc: Document): SlideSize {
    const info = getSlideSize(doc);
    return info.ok
      ? { width: info.width, height: info.height }
      : (info.size ?? { width: 1920, height: 1080 });
  }

  /**
   * Edit a template on the canvas (template mode): the deck is saved and put aside, the canvas
   * shows only the template in the deck's theme and size, with its own undo history; changes are
   * saved to the template file. `copy`: edit a new user template copy (built-ins, New template)
   * named `copyAs` or "‹name› (copy)" (not in `taken`).
   */
  async editTemplate(
    t: TemplateSource,
    opts: { copy?: boolean; copyAs?: string; taken?: readonly string[] } = {},
  ): Promise<void> {
    if (this.deckStash || this.blocked()) return;
    await this.saveNow();
    if (this.dirty || this.snapshot.saveState === 'conflict') {
      throw new Error('The deck has unsaved changes. Resolve the save problem first.');
    }
    const deck = this.requireDoc();
    let { id, name } = t;
    if (opts.copy || t.source !== 'user') {
      name = opts.copyAs ?? copyName(t.name, opts.taken ?? []);
      const holder = deck.createElement('template');
      holder.innerHTML = t.html;
      const section = holder.content.querySelector('section');
      if (!section) throw new Error('The template has no <section>.');
      section.setAttribute(TEMPLATE_NAME_ATTR, name);
      ({ id } = await this.api.saveTemplate(name, section.outerHTML, false));
    }
    const doc = templateDocument(deck, t.html, this.canvasOf(deck));
    this.deckStash = {
      doc: deck,
      version: this.version,
      history: this.history,
      path: this.snapshot.currentPath,
    };
    this.doc = doc;
    this.history = new History();
    this.dirty = false;
    this.embeddedImages.clear();
    this.refresh({ template: { id, name }, currentPath: [0], saveState: 'saved', saveError: null });
    this.emit({ kind: 'rebuild' });
  }

  /** Leave template mode (saving pending changes first): back to the deck and its history. */
  async exitTemplate(): Promise<void> {
    const stash = this.deckStash;
    if (!stash) return;
    await this.saveNow();
    if (this.dirty) {
      throw new Error(
        `The template could not be saved${this.snapshot.saveError ? `: ${this.snapshot.saveError}` : '.'}`,
      );
    }
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.deckStash = null;
    this.doc = stash.doc;
    this.version = stash.version;
    this.history = stash.history;
    this.embeddedImages.clear();
    this.refresh({ template: null, currentPath: stash.path, saveState: 'saved', saveError: null });
    this.emit({ kind: 'rebuild' });
    void this.checkExternalChange();
  }

  /**
   * Rename the edited template: written under the new file name, the old file deleted. 'exists'
   * when another template has that file name.
   */
  async renameTemplate(next: string): Promise<'ok' | 'exists' | 'invalid'> {
    const t = this.snapshot.template;
    const name = next.trim();
    if (!t || !this.deckStash || !name) return 'invalid';
    if (name === t.name) return 'ok';
    await this.saveNow();
    const run = (async () => {
      const sameFile = `user:${templateFileName(name)}`.toLowerCase() === t.id.toLowerCase();
      try {
        const { id } = await this.api.saveTemplate(name, await this.templateHtml(name), sameFile);
        if (!sameFile) await this.api.deleteTemplate(t.id).catch(() => undefined);
        this.update({ template: { id, name } });
        return 'ok' as const;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) return 'exists' as const;
        throw err;
      }
    })();
    // Autosaves wait for the rename (they would write the old file again).
    this.saving = run.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await run;
    } finally {
      this.saving = null;
      this.update({});
      if (this.dirty) void this.saveNow();
    }
  }

  /** The edited template as template file markup (images embedded). */
  private async templateHtml(name: string): Promise<string> {
    const section = getSlidesContainer(this.requireDoc())?.querySelector(':scope > section');
    if (!section) throw new Error('The template has no slide.');
    const copy = templateFromSection(section, { name, canvas: this.canvasOf(this.doc!) });
    await this.embedImages(copy);
    return copy.outerHTML;
  }

  /** Embed a template's deck images as data URIs (named after their file). */
  private async embedImages(copy: Element) {
    for (const img of templateImages(copy)) {
      const src = img.getAttribute('src')!;
      const url = new URL(src, new URL('/deck/', window.location.href));
      if (url.origin !== window.location.origin) continue; // remote image: keep the URL
      let data = this.embeddedImages.get(url.href);
      if (!data) {
        const res = await fetch(url);
        if (!res.ok) continue;
        data = await blobToDataUri(await res.blob());
        this.embeddedImages.set(url.href, data);
      }
      img.setAttribute('src', data);
      img.setAttribute(ASSET_NAME_ATTR, decodeURIComponent(url.pathname.split('/').pop() ?? ''));
    }
  }

  /**
   * Make a text element a placeholder with `prompt` (emptied), change its prompt, or (null) turn
   * it back into text. One undo step.
   */
  setPlaceholder(el: Element, prompt: string | null, mergeKey?: string): boolean {
    const section = el.closest('section');
    if (!section) return false;
    return this.editSlide(
      section,
      prompt === null ? 'Remove placeholder' : 'Placeholder',
      () => setTextPlaceholder(el, prompt),
      { mergeKey },
    );
  }

  /** Add an empty image placeholder box in the middle of the slide (template mode). */
  insertImagePlaceholder(section: Element): Element | null {
    const box = createImagePlaceholder(this.requireDoc(), this.canvasOf(this.requireDoc()));
    return this.insertElement(section, box.outerHTML, 'Add image placeholder');
  }

  undo(): void {
    if (this.snapshot.locked || this.snapshot.connection === 'lost') return;
    const entry = this.history.undo();
    if (entry) this.applyEntry(entry, 'before');
  }

  redo(): void {
    if (this.snapshot.locked || this.snapshot.connection === 'lost') return;
    const entry = this.history.redo();
    if (entry) this.applyEntry(entry, 'after');
  }

  private applyEntry(entry: HistoryEntry, state: 'before' | 'after') {
    if (entry.kind === 'lib') {
      // Files, not the document: nothing to save.
      this.refresh();
      void this.applyLibEntry(entry.updateId, state);
      return;
    }
    if (entry.kind === 'css') {
      this.refresh();
      this.applyCssEntry(entry.block, entry[state], state);
      return;
    }
    const doc = this.requireDoc();
    const result = applyHistoryEntry(doc, entry, state);
    if (result.kind === 'document') {
      this.doc = parseDeck(result.html, this.parser);
    }
    if (entry.kind === 'slide') {
      this.refresh({ currentPath: entry.path });
      this.emit({ kind: 'slide', path: entry.path });
    } else if (entry.kind === 'slides') {
      const current = this.snapshot.currentPath;
      const path = getSlideAt(this.doc!, current) ? current : [0];
      const leaf = leafPath(this.doc!, path);
      this.refresh({ currentPath: leaf });
      this.emit({ kind: 'structure', path: leaf });
    } else {
      this.refresh();
      this.emit({ kind: 'rebuild' });
    }
    this.markDirty();
  }

  // ---- saving ----
  get hasUnsavedChanges(): boolean {
    return this.dirty || this.saving !== null;
  }

  private markDirty() {
    this.dirty = true;
    if (this.snapshot.saveState !== 'conflict') {
      this.update({ saveState: 'dirty', saveError: null });
    } else {
      this.update({});
    }
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.saveNow(), SAVE_DELAY_MS);
  }

  /** Save now (also used by Cmd+S, "Present" and before leaving). */
  async saveNow(force = false): Promise<void> {
    for (const t of [this.saveTimer, this.retryTimer]) if (t) clearTimeout(t);
    this.saveTimer = this.retryTimer = null;
    if (this.saving) await this.saving;
    if (!this.doc || (!this.dirty && !force)) return;
    if (this.snapshot.connection === 'lost') return;
    if (this.snapshot.saveState === 'conflict' && !force) return;
    this.saving = this.doSave(force);
    try {
      await this.saving;
    } finally {
      this.saving = null;
      this.update({});
    }
    // Edits made while saving.
    if (this.dirty && this.snapshot.saveState === 'dirty') void this.saveNow();
  }

  private async doSave(force: boolean): Promise<void> {
    const template = this.deckStash ? this.snapshot.template : null;
    // Taken now: edits made while saving mark the session dirty again.
    const pending = template ? this.templateHtml(template.name) : serializeDeck(this.doc!);
    this.dirty = false;
    this.update({ saveState: 'saving', saveError: null });
    try {
      if (template) {
        const { id } = await this.api.saveTemplate(template.name, await pending, true);
        if (this.snapshot.template) this.update({ template: { ...this.snapshot.template, id } });
      } else {
        const { version } = await this.api.save(await pending, this.version, force);
        this.version = version;
      }
      this.retries = 0;
      this.update({ saveState: this.dirty ? 'dirty' : 'saved', externalChange: false });
    } catch (err) {
      this.dirty = true;
      if (err instanceof NetworkError) {
        this.update({ saveState: 'dirty', saveError: null });
        this.connectionLost();
      } else if (err instanceof ApiError && err.status === 409) {
        this.update({ saveState: 'conflict', saveError: null, externalChange: false });
      } else {
        this.update({
          saveState: 'error',
          saveError: err instanceof Error ? err.message : String(err),
        });
        // Try again by itself (disk full, permissions fixed, iCloud file downloaded…).
        const delay = SAVE_RETRY_MS[Math.min(this.retries, SAVE_RETRY_MS.length - 1)]!;
        this.retries++;
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          if (this.snapshot.saveState === 'error') void this.saveNow();
        }, delay);
      }
    }
  }

  /** Called when the editor regains focus: notice changes made to index.html outside slidesmith. */
  async checkExternalChange(): Promise<void> {
    if (this.deckStash) return; // template mode: index.html is not being edited
    const busy = () => this.saving !== null || this.snapshot.saveState === 'conflict';
    if (this.snapshot.screen !== 'ready' || busy()) return;
    try {
      const { version } = await this.api.version();
      if (busy()) return;
      if (version !== this.version) this.update({ saveState: 'conflict', externalChange: true });
    } catch (err) {
      if (err instanceof NetworkError) this.connectionLost();
    }
  }

  /** Resolve a save conflict: reload the file from disk (dropping local changes) or overwrite it. */
  async resolveConflict(choice: 'reload' | 'overwrite'): Promise<void> {
    if (choice === 'overwrite') {
      this.update({ saveState: 'dirty' });
      await this.saveNow(true);
      return;
    }
    const source = await this.api.source();
    this.open(source.html, source.version);
  }
}

function isSvgFile(file: File): boolean {
  return file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
}

/** Natural pixel size of an image file (fallback for SVGs without a size). */
async function naturalSize(file: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      return { width: img.naturalWidth, height: img.naturalHeight };
    }
  } catch {
    // undecodable here (the server already checked the type): use a default size
  } finally {
    URL.revokeObjectURL(url);
  }
  return { width: 800, height: 600 };
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('could not read the image'));
    reader.readAsDataURL(blob);
  });
}

/** "(Title)" for a slide whose only content is unfilled template placeholders. */
function placeholderHint(section: Element): string {
  const el =
    section.querySelector('h1[data-placeholder], h2[data-placeholder], h3[data-placeholder]') ??
    section.querySelector('[data-placeholder]');
  const prompt = el?.getAttribute('data-placeholder')?.replace(/\s+/g, ' ').trim();
  return prompt ? `(${prompt})` : '';
}
