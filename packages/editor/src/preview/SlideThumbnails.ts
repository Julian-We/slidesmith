/**
 * Slide list thumbnails: the HTML of each slide as the preview shows it (math and code rendered),
 * cleaned of editor state (`thumbnailSection`), plus the deck's stylesheets for the thumbnail
 * frames. Only changed slides are copied again, shortly after a change; slides whose thumbnail
 * isn't shown (not scrolled into view yet) are copied when they first are.
 */
import { getSlideAt, slideBackground, type SlideBackground } from '@slidesmith/deck-core';
import type { DeckSession, SessionChange } from '../session/DeckSession';
import type { PreviewController, PreviewState } from './PreviewController';
import { deckStylesHtml, thumbnailSection } from './thumbnail';

export interface ThumbContent {
  html: string;
  background: SlideBackground | null;
}

export interface ThumbStyles {
  html: string;
  canvas: { width: number; height: number };
}

const DEBOUNCE_MS = 300;
/** KaTeX renders asynchronously after the preview starts: copy everything once more. */
const AFTER_READY_MS = 1500;

export class SlideThumbnails {
  private cache = new WeakMap<Element, ThumbContent>();
  private slideListeners = new Map<Element, Set<() => void>>();
  private styleListeners = new Set<() => void>();
  private dirty = new Set<Element>();
  private allDirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private afterReadyTimer: ReturnType<typeof setTimeout> | null = null;
  private ready = false;
  private customCssRevision = 0;
  private stylesValue: ThumbStyles = { html: '', canvas: { width: 1920, height: 1080 } };
  private unsubscribe: () => void;

  constructor(
    private readonly session: DeckSession,
    private readonly controller: PreviewController,
  ) {
    this.unsubscribe = session.onChange((change) => this.handleChange(change));
    this.updateStyles();
  }

  dispose() {
    this.unsubscribe();
    if (this.timer) clearTimeout(this.timer);
    if (this.afterReadyTimer) clearTimeout(this.afterReadyTimer);
  }

  styles(): ThumbStyles {
    return this.stylesValue;
  }

  onStyles(fn: () => void): () => void {
    this.styleListeners.add(fn);
    return () => this.styleListeners.delete(fn);
  }

  /** The slide's thumbnail content (copied now if it isn't cached yet). */
  get(section: Element): ThumbContent {
    let content = this.cache.get(section);
    if (!content) {
      content = this.capture(section);
      this.cache.set(section, content);
    }
    return content;
  }

  onSlide(section: Element, fn: () => void): () => void {
    let set = this.slideListeners.get(section);
    if (!set) this.slideListeners.set(section, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) this.slideListeners.delete(section);
    };
  }

  /** Called with every preview state (the Editor forwards `PreviewController.onState`). */
  previewState(state: PreviewState) {
    this.ready = state.kind === 'ready';
    if (!this.ready) return;
    this.updateStyles();
    this.markAll();
    if (this.afterReadyTimer) clearTimeout(this.afterReadyTimer);
    this.afterReadyTimer = setTimeout(() => this.markAll(), AFTER_READY_MS);
  }

  /** `theme/custom.css` was saved: reload it in the thumbnails too. */
  customCssSaved() {
    this.customCssRevision++;
    this.updateStyles();
  }

  private handleChange(change: SessionChange) {
    const doc = this.session.doc;
    if (!doc) return;
    switch (change.kind) {
      case 'navigate':
        return;
      case 'text': {
        const section = getSlideAt(doc, this.session.getSnapshot().currentPath);
        if (section) this.mark(section);
        return;
      }
      case 'slide': {
        const section = getSlideAt(doc, change.path);
        if (section) this.mark(section);
        return;
      }
      case 'attrs':
        for (const el of change.elements) {
          const section = el.closest('section');
          if (section) this.mark(section);
        }
        return;
      case 'structure':
        this.markAll();
        return;
      case 'rebuild':
        // The head may have changed (theme): the preview reports ready again when it is rebuilt.
        this.updateStyles();
        this.markAll();
        return;
    }
  }

  private mark(section: Element) {
    this.dirty.add(section);
    this.schedule();
  }

  private markAll() {
    this.allDirty = true;
    this.schedule();
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), DEBOUNCE_MS);
  }

  private flush() {
    this.timer = null;
    // An AI suggestion is shown in the preview: keep the deck's state until it is decided.
    if (this.session.getSnapshot().locked) {
      this.schedule();
      return;
    }
    let sections: Iterable<Element>;
    if (this.allDirty) {
      this.cache = new WeakMap();
      sections = Array.from(this.slideListeners.keys());
    } else {
      for (const s of this.dirty) if (!this.slideListeners.has(s)) this.cache.delete(s);
      sections = Array.from(this.dirty).filter((s) => this.slideListeners.has(s));
    }
    this.allDirty = false;
    this.dirty.clear();
    for (const section of sections) {
      const before = this.cache.get(section);
      const next = this.capture(section);
      this.cache.set(section, next);
      if (
        before &&
        before.html === next.html &&
        JSON.stringify(before.background) === JSON.stringify(next.background)
      )
        continue;
      for (const fn of this.slideListeners.get(section) ?? []) fn();
    }
  }

  private capture(section: Element): ThumbContent {
    const preview = this.ready ? this.controller.previewOf(section) : null;
    const html = preview ? thumbnailSection(preview) : modelHtml(section);
    return { html, background: slideBackground(section) };
  }

  private updateStyles() {
    const doc = this.session.doc;
    if (!doc) return;
    const external = this.session.getSnapshot().revealStatus === 'external';
    const html = deckStylesHtml(doc, external, this.customCssRevision);
    const canvas = this.ready ? this.controller.canvasSize() : this.stylesValue.canvas;
    const prev = this.stylesValue;
    if (
      prev.html === html &&
      prev.canvas.width === canvas.width &&
      prev.canvas.height === canvas.height
    )
      return;
    this.stylesValue = { html, canvas };
    for (const fn of this.styleListeners) fn();
  }
}

/** Before the preview is ready: the deck's own markup (math and code not rendered yet). */
function modelHtml(section: Element): string {
  const copy = section.cloneNode(true) as Element;
  for (const s of Array.from(copy.querySelectorAll(':scope > section'))) s.remove();
  return copy.outerHTML;
}
