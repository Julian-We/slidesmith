/**
 * Undo/redo history of HTML snapshots.
 *
 * - `slide`: the inner HTML of one slide changed (text edits). Cheap and the common case.
 * - `slides`: the slide structure changed (HTML editor adding slides): inner HTML of `.slides`.
 * - `document`: anything outside the slides changed (e.g. switching to the bundled reveal.js):
 *   the whole serialized document.
 * - `lib`: files in the deck's `lib/` were updated; the server restores them (`updateId`), the
 *   document is not touched. `before`/`after` are markers.
 * - `css`: a slidesmith block in `theme/custom.css` (theme designer, slide number style) changed;
 *   `before`/`after` are the block's full text ('' = absent). Undo puts that block back into the
 *   current file, so other edits to the file survive.
 */
import type { CssBlockId } from './custom-css';
import { getSlidesContainer } from './deck';
import { getSlideAt } from './slides';

export type HistoryEntry =
  | { kind: 'slide'; path: number[]; before: string; after: string; label: string }
  | { kind: 'slides'; before: string; after: string; label: string }
  | { kind: 'document'; before: string; after: string; label: string }
  | { kind: 'lib'; updateId: string; before: string; after: string; label: string }
  | { kind: 'css'; block: CssBlockId; before: string; after: string; label: string };

export interface PushOptions {
  /**
   * Consecutive entries with the same key (and kind/path) within `mergeWindowMs` become one undo
   * step, e.g. a burst of arrow-key nudges.
   */
  mergeKey?: string;
  now?: number;
}

export class History {
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private lastMerge: { key: string; at: number } | null = null;

  constructor(
    private readonly limit = 200,
    private readonly mergeWindowMs = 1500,
  ) {}

  push(entry: HistoryEntry, opts: PushOptions = {}): void {
    if (entry.before === entry.after) return;
    const now = opts.now ?? Date.now();
    const top = this.past[this.past.length - 1];
    if (
      opts.mergeKey &&
      top &&
      this.future.length === 0 &&
      this.lastMerge?.key === opts.mergeKey &&
      now - this.lastMerge.at <= this.mergeWindowMs &&
      top.kind === entry.kind &&
      top.kind !== 'lib' &&
      (top.kind !== 'slide' ||
        (entry.kind === 'slide' && top.path.join('.') === entry.path.join('.'))) &&
      (top.kind !== 'css' || (entry.kind === 'css' && top.block === entry.block)) &&
      top.after === entry.before
    ) {
      top.after = entry.after;
      this.lastMerge.at = now;
      if (top.before === top.after) this.past.pop();
      return;
    }
    this.lastMerge = opts.mergeKey ? { key: opts.mergeKey, at: now } : null;
    this.past.push(entry);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(): HistoryEntry | undefined {
    this.lastMerge = null;
    const entry = this.past.pop();
    if (entry) this.future.push(entry);
    return entry;
  }

  redo(): HistoryEntry | undefined {
    this.lastMerge = null;
    const entry = this.future.pop();
    if (entry) this.past.push(entry);
    return entry;
  }

  /** The newest undo entry. */
  peek(): HistoryEntry | undefined {
    return this.past[this.past.length - 1];
  }

  /** Drop the newest undo entry without making it redoable (the caller restores its state). */
  discardLast(): HistoryEntry | undefined {
    this.lastMerge = null;
    return this.past.pop();
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}

export type ApplyResult =
  | { kind: 'slide'; section: Element }
  | { kind: 'slides' }
  | { kind: 'document'; html: string }
  | { kind: 'lib'; updateId: string; state: 'before' | 'after' }
  | { kind: 'css'; block: CssBlockId; text: string };

/**
 * Put `doc` into the entry's `before` (undo) or `after` (redo) state. For `document` entries the
 * caller must re-parse the returned HTML.
 */
export function applyHistoryEntry(
  doc: Document,
  entry: HistoryEntry,
  state: 'before' | 'after',
): ApplyResult {
  const html = entry[state];
  switch (entry.kind) {
    case 'slide': {
      const section = getSlideAt(doc, entry.path);
      if (!section) throw new Error(`No slide at ${entry.path.join('.')}`);
      section.innerHTML = html;
      return { kind: 'slide', section };
    }
    case 'slides': {
      const container = getSlidesContainer(doc);
      if (!container) throw new Error('Not a reveal.js deck');
      container.innerHTML = html;
      return { kind: 'slides' };
    }
    case 'document':
      return { kind: 'document', html };
    case 'lib':
      return { kind: 'lib', updateId: entry.updateId, state };
    case 'css':
      return { kind: 'css', block: entry.block, text: html };
  }
}
