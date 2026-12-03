/**
 * The editing session: the deck's inert DOM (source of truth), undo history and autosave.
 *
 * The DOM comes from DOMParser, so scripts never run and reveal.js never touches it. Every save
 * serializes it with `serializeDeck()`. React reads state through `subscribe()`/`getSnapshot()`;
 * the preview listens to `onChange()` to know when to patch or rebuild.
 */
import {
  applyHistoryEntry,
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
  insertVerticalBelow,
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
  slideTitle,
  BUNDLED_REVEAL_DIR,
  type Box,
  type HistoryEntry,
  type MoveTarget,
  type RevealAssetStatus,
  type ZOrderOp,
} from '@slidesmith/deck-core';
import { ApiError, type Api, type DeckStatus, type Health } from '../api';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface SlideItem {
  path: number[];
  key: string;
  title: string;
  isStack: boolean;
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
  revealStatus: RevealAssetStatus;
  /** Bumped whenever the deck DOM changes. */
  revision: number;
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
/** Images are inserted at most this share of the canvas. */
const IMAGE_MAX_SHARE = 0.6;

function leafPath(doc: Document, path: number[]): number[] {
  const el = getSlideAt(doc, path);
  return path.length === 1 && el && isStack(el) ? [path[0]!, 0] : path;
}

export class DeckSession {
  doc: Document | null = null;
  private version: string | null = null;
  private readonly history = new History();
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
    revealStatus: 'none',
    revision: 0,
  };

  // Autosave state.
  private dirty = false;
  private saving: Promise<void> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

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
    for (const l of this.changeListeners) l(change);
  }

  /** Recompute derived state after the deck DOM changed. */
  private refresh(extra: Partial<SessionSnapshot> = {}) {
    const doc = this.doc;
    const refs = doc ? listSlides(doc) : [];
    const slides: SlideItem[] = refs.map((s) => ({
      path: s.path,
      key: s.path.join('.'),
      title: slideTitle(s.element) || (s.isStack ? '(vertical stack)' : '(empty slide)'),
      isStack: s.isStack,
    }));
    this.update({
      title: doc?.title ?? '',
      slides,
      leafCount: refs.filter((s) => !s.isStack).length,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      revealStatus: doc ? revealAssetStatus(findRevealAssets(doc)) : 'none',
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
  }

  async create(title: string): Promise<void> {
    const source = await this.api.create(title);
    const deckStatus = await this.api.deck();
    this.update({ deckStatus });
    this.open(source.html, source.version);
  }

  // ---- navigation ----
  setCurrentPath(path: number[]) {
    if (path.join('.') !== this.snapshot.currentPath.join('.')) this.update({ currentPath: path });
  }

  navigate(path: number[]) {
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
    if (!path || this.snapshot.readOnly) return false;
    const before = innerHtmlOf(section);
    mutate();
    const after = innerHtmlOf(section);
    if (before === after) return false;
    this.history.push({ kind: 'slide', path, before, after, label }, { mergeKey: opts.mergeKey });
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
        for (const [el, box] of boxes) {
          setBox(el, { ...box, height: hasFixedHeight(el) ? box.height : undefined });
        }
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
      const children = positionableChildren(section);
      const notes = section.querySelector(':scope > aside.notes');
      const last = children[children.length - 1];
      const prev = (last ?? notes)?.previousSibling;
      const indent =
        prev?.nodeType === 3 && !(prev.textContent ?? '').trim() ? prev.textContent! : '';
      if (notes) {
        section.insertBefore(node, notes);
        if (indent) section.insertBefore(doc.createTextNode(indent), notes);
      } else if (last) {
        if (indent) last.after(doc.createTextNode(indent), node);
        else last.after(node);
      } else {
        section.append(node);
      }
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
    });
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
    if (this.snapshot.readOnly) return null;
    const [{ path }, natural] = await Promise.all([
      this.api.uploadAsset(file, file.name || 'pasted-image.png'),
      naturalSize(file),
    ]);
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
    const html = `<img src="${escapeHtml(path)}" alt="" style="position: absolute; left: ${left}px; top: ${top}px; width: ${width}px; height: ${height}px; max-width: none; max-height: none">`;
    return this.insertElement(section, html, 'Add image');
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
    if (!container || this.snapshot.readOnly) return false;
    const before = innerHtmlOf(container);
    const next = mutate(doc);
    const after = innerHtmlOf(container);
    if (!next || before === after) return false;
    this.history.push({ kind: 'slides', before, after, label });
    const path = leafPath(doc, next);
    this.refresh({ currentPath: path });
    this.emit({ kind: 'structure', path });
    this.markDirty();
    return true;
  }

  addSlide(after: number[]) {
    return this.editStructure('Add slide', (doc) => insertSlideAfter(doc, after));
  }

  addVerticalSlide(below: number[]) {
    return this.editStructure('Add vertical slide', (doc) => insertVerticalBelow(doc, below));
  }

  duplicateSlide(path: number[]) {
    return this.editStructure('Duplicate slide', (doc) => duplicateSlideOp(doc, path));
  }

  deleteSlide(path: number[]) {
    return this.editStructure('Delete slide', (doc) => deleteSlideOp(doc, path));
  }

  moveSlide(from: number[], to: MoveTarget) {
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
    const doc = this.requireDoc();
    await this.api.ensureLib();
    const before = serializeDeck(doc);
    const skipped = rewriteRevealAssets(findRevealAssets(doc), BUNDLED_REVEAL_DIR);
    const after = serializeDeck(doc);
    this.history.push({ kind: 'document', before, after, label: 'Use bundled reveal.js' });
    this.refresh();
    this.emit({ kind: 'rebuild' });
    this.markDirty();
    return skipped.map((a) => a.url);
  }

  undo(): void {
    const entry = this.history.undo();
    if (entry) this.applyEntry(entry, 'before');
  }

  redo(): void {
    const entry = this.history.redo();
    if (entry) this.applyEntry(entry, 'after');
  }

  private applyEntry(entry: HistoryEntry, state: 'before' | 'after') {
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
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.saving) await this.saving;
    if (!this.doc || (!this.dirty && !force)) return;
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
    const html = serializeDeck(this.doc!);
    this.dirty = false;
    this.update({ saveState: 'saving', saveError: null });
    try {
      const { version } = await this.api.save(html, this.version, force);
      this.version = version;
      this.update({ saveState: this.dirty ? 'dirty' : 'saved', externalChange: false });
    } catch (err) {
      this.dirty = true;
      if (err instanceof ApiError && err.status === 409) {
        this.update({ saveState: 'conflict', saveError: null, externalChange: false });
      } else {
        this.update({
          saveState: 'error',
          saveError: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  /** Called when the editor regains focus: notice changes made to index.html outside slidesmith. */
  async checkExternalChange(): Promise<void> {
    const busy = () => this.saving !== null || this.snapshot.saveState === 'conflict';
    if (this.snapshot.screen !== 'ready' || busy()) return;
    try {
      const { version } = await this.api.version();
      if (busy()) return;
      if (version !== this.version) this.update({ saveState: 'conflict', externalChange: true });
    } catch {
      // offline or server gone: the next save reports it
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
