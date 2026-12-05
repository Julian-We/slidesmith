/**
 * Selecting, moving, resizing and rotating elements on the current slide (Moveable).
 *
 * Moveable runs inside the preview iframe (its UMD build is loaded there) and changes the preview
 * elements' inline styles live while dragging. When a gesture ends, the final boxes are written to
 * the deck DOM in one undo step; the session then copies the deck's style attributes back to the
 * preview, so both stay identical.
 *
 * Flow → free: when a selected element is not positioned yet, every unpositioned element of the
 * slide is pinned *in the preview only* at its measured box ("pending freeze"), so dragging works
 * and nothing jumps. The first committed change writes the freeze and the change together; if
 * nothing changes, the preview is restored.
 */
import {
  readScale,
  syncScaleBars,
  isShape,
  readShape,
  renderShape,
  getFragmentEffect,
  isList,
  isListOneByOne,
  type FragmentEffect,
  alignRects,
  boundsOf,
  findEditableBlocks,
  IMAGE_PLACEHOLDER_ATTR,
  hasFixedHeight,
  isMedia,
  isPositioned,
  positionableChildren,
  readBox,
  setBox,
  setRotation,
  writeStyleProps,
  type AlignEdge,
  type Box,
  type ZOrderOp,
} from '@slidesmith/deck-core';
import type Moveable from 'moveable';
import type { MoveableOptions } from 'moveable';
import type { DeckSession } from '../session/DeckSession';
import { measureBox, measureRect } from './geometry';

/** What the selection controller needs from the preview. */
export interface PreviewHost {
  readonly session: DeckSession;
  document(): Document | null;
  window(): (Window & { Moveable?: typeof Moveable }) | null;
  deckOf(previewEl: Element): Element | undefined;
  previewOf(deckEl: Element): HTMLElement | null;
  /** The deck element of the slide currently shown (a leaf slide). */
  currentDeckSlide(): Element | null;
  canvasSize(): { width: number; height: number };
  editingBlock(): HTMLElement | null;
  startEditing(block: HTMLElement, point?: { x: number; y: number }, selectAll?: boolean): void;
  /** Create a shape's text element before typing into it. */
  prepareShapeText(el: Element): void;
  stopEditing(): void;
  /** Open the code panel / math dialog for a code or math block; false for other elements. */
  openSpecialEditor(el: Element): boolean;
  /** A drag/resize/rotate gesture started (true) or ended (false). */
  gesture(active: boolean): void;
}

export interface SelectionInfo {
  count: number;
  /** The selected deck elements. */
  elements: Element[];
  /** Details when exactly one element is selected. */
  single: {
    box: { left: number; top: number; width: number; height: number; rotation: number };
    fixedHeight: boolean;
    isImage: boolean;
    /** An empty image box from a template (filled with "Choose image…"). */
    isImagePlaceholder: boolean;
    alt: string;
    hasText: boolean;
  } | null;
  /** True when z-order changes apply (all selected elements positioned or about to be). */
  canZOrder: boolean;
  /** Fragment state of the selection ('mixed' when the elements differ). */
  fragment: { effect: FragmentEffect | null | 'mixed'; isList: boolean; oneByOne: boolean };
}

/** The commands the selection bar uses. */
export type SelectionCommands = Pick<
  SelectionController,
  | 'setFields'
  | 'align'
  | 'zOrder'
  | 'duplicate'
  | 'remove'
  | 'setAlt'
  | 'setFragment'
  | 'restack'
  | 'select'
  | 'setScale'
> & {
  /** Open the file picker to fill the selected image placeholder. */
  chooseImage: () => void;
};

const EMPTY: SelectionInfo = {
  count: 0,
  elements: [],
  single: null,
  canZOrder: false,
  fragment: { effect: null, isList: false, oneByOne: false },
};

/** The effect shown for an element: its own, or its items' for a list revealed one by one. */
function effectOf(el: Element): FragmentEffect | null {
  if (isListOneByOne(el)) return getFragmentEffect(el.querySelector(':scope > li')!);
  return getFragmentEffect(el);
}

interface PendingFreeze {
  section: Element;
  boxes: Map<Element, Box>;
  saved: Map<HTMLElement, string | null>;
}

const SNAP_DIRECTIONS = {
  left: true,
  top: true,
  right: true,
  bottom: true,
  center: true,
  middle: true,
};

export class SelectionController {
  private moveable: Moveable | null = null;
  /** The Moveable props and target as last set by us (JSON for plain values). */
  private applied = new Map<string, string>();
  private guidelines: Element[] = [];
  private target: HTMLElement | HTMLElement[] | null = null;
  private selected: Element[] = [];
  private pending: PendingFreeze | null = null;
  /** Boxes changed by the current gesture (deck element → box). */
  private live = new Map<Element, Box>();
  private info: SelectionInfo = EMPTY;
  /** Shift is down (fixed aspect ratio while resizing). */
  private shift = false;
  onChange: (info: SelectionInfo) => void = () => {};

  constructor(private readonly host: PreviewHost) {}

  // ---- lifecycle ----

  /** Create Moveable in the (new) preview document. */
  attach() {
    this.detach();
    const win = this.host.window();
    const doc = this.host.document();
    if (!win?.Moveable || !doc) return;
    this.moveable = new win.Moveable(doc.body, {
      target: null,
      draggable: true,
      resizable: true,
      rotatable: true,
      origin: false,
      snappable: true,
      snapDirections: SNAP_DIRECTIONS,
      elementSnapDirections: SNAP_DIRECTIONS,
      snapThreshold: 6,
      snapRotationDegrees: [0, 90, 180, 270],
      snapRotationThreshold: 4,
      isDisplaySnapDigit: false,
      rotationPosition: 'top',
    } as MoveableOptions);
    this.applied = new Map([
      ['resizable', 'true'],
      ['rotatable', 'true'],
    ]);
    this.guidelines = [];
    this.target = null;
    this.bindMoveable(this.moveable);
    // For tests and debugging (the preview is never saved).
    (win as unknown as { __slidesmithMoveable?: Moveable }).__slidesmithMoveable = this.moveable;
  }

  detach() {
    this.moveable?.destroy();
    this.moveable = null;
    this.selected = [];
    this.pending = null;
    this.emit();
  }

  getInfo(): SelectionInfo {
    return this.info;
  }

  getSelected(): Element[] {
    return this.selected;
  }

  // ---- selecting ----

  /** The positionable element (deck) of the current slide that contains `target`, if any. */
  positionableFor(target: Element): Element | null {
    const section = this.host.currentDeckSlide();
    if (!section) return null;
    const candidates = new Set(positionableChildren(section));
    for (let n: Element | null = target; n; n = n.parentElement) {
      const deckEl = this.host.deckOf(n);
      if (deckEl && candidates.has(deckEl)) return deckEl;
      if (deckEl === section) return null;
    }
    return null;
  }

  /** Select `els` (deck elements of the current slide). With `dragEvent`, start dragging. */
  select(els: Element[], dragEvent?: MouseEvent) {
    const section = this.host.currentDeckSlide();
    this.selected = section ? els.filter((el) => el.parentElement === section) : [];
    this.revertPending();
    if (section && this.selected.some((el) => !isPositioned(el))) this.prepareFreeze(section);
    this.retarget(dragEvent);
    this.emit();
  }

  toggle(el: Element) {
    const next = this.selected.includes(el)
      ? this.selected.filter((e) => e !== el)
      : [...this.selected, el];
    this.select(next);
  }

  /** Re-resolve the selection after the preview was patched (keeps elements that still exist). */
  refresh() {
    const section = this.host.currentDeckSlide();
    this.pending = null; // the preview was re-rendered from the deck
    this.selected = this.selected.filter((el) => el.isConnected && el.parentElement === section);
    if (section && this.selected.some((el) => !isPositioned(el))) this.prepareFreeze(section);
    this.retarget();
    this.emit();
  }

  /** Hide the handles while text is edited; show them again afterwards. */
  setEditing(editing: boolean) {
    if (!this.moveable) return;
    if (editing) {
      this.target = null;
      this.moveable.target = null;
    } else this.retarget();
  }

  private retarget(dragEvent?: MouseEvent) {
    const m = this.moveable;
    if (!m) return;
    const previews = this.selected
      .map((el) => this.host.previewOf(el))
      .filter((p): p is HTMLElement => !!p);
    const single = this.selected.length === 1 ? this.selected[0]! : null;
    const fixed = single ? hasFixedHeight(single) : false;
    const section = this.host.currentDeckSlide();
    const others = section
      ? positionableChildren(section)
          .filter((el) => !this.selected.includes(el))
          .map((el) => this.host.previewOf(el))
          .filter((p): p is HTMLElement => !!p)
      : [];
    // Snap to the canvas: `.slides` has exactly the configured width × height (a slide
    // <section> is only as tall as its content when `center: false`).
    const container = section?.closest('.slides');
    const sectionPreview = container ? this.host.previewOf(container) : null;
    // Each property change re-renders Moveable; a re-render after a target change resets its
    // gesture state. So only change what differs, and start a drag one frame after the change.
    // Compare with what we last *set*: Moveable's getters return the rendered props, which lag
    // behind queued updates (two quick retargets would otherwise skip a change).
    const set = <K extends keyof Moveable>(key: K, value: Moveable[K]) => {
      const json = JSON.stringify(value);
      if (this.applied.get(key) !== json) {
        this.applied.set(key, json);
        m[key] = value;
      }
    };
    // Lines are edited with their end-point handles.
    const line = single ? readShape(single)?.type === 'line' : false;
    set('resizable', !!single && !line);
    set('rotatable', !!single && !line);
    // A scale bar linked to a calibrated image only gets longer or shorter.
    const linkedBar =
      !!single && readShape(single)?.type === 'scalebar' && !!readShape(single)?.ref;
    set(
      'renderDirections',
      fixed && !linkedBar ? ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'] : ['w', 'e'],
    );
    set('keepRatio', !!single && this.ratioLocked(single));
    const guidelines = sectionPreview ? [sectionPreview, ...others] : others;
    const current = this.guidelines;
    if (current.length !== guidelines.length || guidelines.some((g, i) => current[i] !== g)) {
      this.guidelines = guidelines;
      m.elementGuidelines = guidelines;
    }
    const target = previews.length > 1 ? previews : (previews[0] ?? null);
    const prev = this.target;
    const same =
      Array.isArray(target) && Array.isArray(prev)
        ? target.length === prev.length && target.every((t, i) => t === prev[i])
        : target === prev;
    if (same) {
      m.updateRect();
      return;
    }
    if (dragEvent && target) {
      const win = this.host.window();
      // Start dragging the newly selected element with the same press — but only while the
      // button is still down. A drag started after a quick click has ended would stay active
      // and move the element with the next mouse movement.
      let released = false;
      win?.addEventListener('mouseup', () => (released = true), { once: true, capture: true });
      void m.waitToChangeTarget().then(() => {
        if (!released && !m.isDragging()) m.dragStart(dragEvent);
      });
    }
    this.target = target;
    m.target = target;
  }

  /** Media always keep their aspect ratio; everything else while Shift is down. */
  private ratioLocked(el: Element): boolean {
    return isMedia(el) || this.shift;
  }

  /** Shift locks the aspect ratio while resizing (also read from mouse events' modifier state). */
  setShift(down: boolean) {
    if (down === this.shift) return;
    this.shift = down;
    const single = this.selected.length === 1 ? this.selected[0]! : null;
    if (this.moveable && single) this.moveable.keepRatio = this.ratioLocked(single);
  }

  updateRect() {
    this.moveable?.updateRect();
  }

  // ---- flow → free ----

  private prepareFreeze(section: Element) {
    const boxes = new Map<Element, Box>();
    const saved = new Map<HTMLElement, string | null>();
    for (const el of positionableChildren(section)) {
      if (isPositioned(el)) continue;
      const preview = this.host.previewOf(el);
      if (!preview) continue;
      boxes.set(el, measureBox(preview));
    }
    // Measure everything first, then pin (pinning one element would reflow the others).
    for (const [el, box] of boxes) {
      const preview = this.host.previewOf(el)!;
      saved.set(preview, preview.getAttribute('style'));
      setBox(preview, { ...box, height: hasFixedHeight(el) ? box.height : undefined });
    }
    this.pending = boxes.size ? { section, boxes, saved } : null;
  }

  private revertPending() {
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    for (const [preview, style] of p.saved) {
      if (!preview.isConnected) continue;
      if (style === null) preview.removeAttribute('style');
      else preview.setAttribute('style', style);
    }
  }

  /** The current box of a deck element (pending freeze box, stored box, or measured). */
  private boxOf(el: Element): Box & { height: number; rotation: number } {
    const preview = this.host.previewOf(el);
    const measured = preview ? measureBox(preview) : { left: 0, top: 0, width: 100, height: 100 };
    const pending = this.pending?.boxes.get(el);
    const stored = readBox(el);
    return {
      left: pending?.left ?? stored.left ?? measured.left,
      top: pending?.top ?? stored.top ?? measured.top,
      width: pending?.width ?? stored.width ?? measured.width,
      height: stored.height ?? measured.height,
      rotation: stored.rotation,
    };
  }

  /** Preview-only copies left at the original places during an Option-drag. */
  private ghosts: Element[] = [];

  private addGhosts() {
    for (const el of this.selected) {
      const target = this.host.previewOf(el);
      if (!target) continue;
      const ghost = target.cloneNode(true) as HTMLElement;
      for (const n of [ghost, ...Array.from(ghost.querySelectorAll('[data-ss-node]'))]) {
        n.removeAttribute('data-ss-node');
        n.removeAttribute('data-ss-selectable');
      }
      ghost.setAttribute('data-ss-ghost', '');
      ghost.style.pointerEvents = 'none';
      target.before(ghost);
      this.ghosts.push(ghost);
    }
    const doc = this.ghosts[0]?.ownerDocument;
    doc?.documentElement.classList.add('ss-copy-drag');
  }

  /** Remove the ghosts; true when an Option-drag was in progress. */
  private removeGhosts(): boolean {
    if (!this.ghosts.length) return false;
    this.ghosts[0]!.ownerDocument.documentElement.classList.remove('ss-copy-drag');
    for (const g of this.ghosts) g.remove();
    this.ghosts = [];
    return true;
  }

  /** End of an Option-drag: copies at the new boxes, originals unchanged; selects the copies. */
  private commitCopies(boxes: Map<Element, Box>) {
    const section = this.host.currentDeckSlide();
    if (!section) return;
    const freeze = this.pending?.section === section ? this.pending.boxes : undefined;
    this.pending = null;
    const copies = this.host.session.duplicateMoved(section, boxes, freeze);
    if (copies.length) this.select(copies);
    else this.retarget();
  }

  /** Write boxes to the deck (with the pending freeze, if any) as one undo step. */
  commit(boxes: Map<Element, Box>, label: string, mergeKey?: string) {
    const section = this.host.currentDeckSlide();
    if (!section || !boxes.size) return;
    const freeze = this.pending?.section === section ? this.pending.boxes : undefined;
    const changed = this.host.session.applyGeometry(section, boxes, { freeze, label, mergeKey });
    if (changed) this.pending = null;
    else this.revertPending();
    // The session emitted an `attrs` change; the preview copied the styles, refresh the frame.
    this.retarget();
    this.emit();
  }

  // ---- Moveable events ----

  private deckFor(target: HTMLElement | SVGElement): Element | undefined {
    return this.host.deckOf(target);
  }

  private bindMoveable(m: Moveable) {
    const liveBox = (target: HTMLElement | SVGElement) => {
      const el = this.deckFor(target);
      if (!el) return null;
      let box = this.live.get(el);
      if (!box) {
        box = { ...this.boxOf(el) };
        this.live.set(el, box);
      }
      return { el, box };
    };
    const startGesture = () => {
      this.live.clear();
      this.host.gesture(true);
    };
    const endGesture = (isChange: boolean, label: string) => {
      this.host.gesture(false);
      const boxes = new Map(this.live);
      this.live.clear();
      const copying = this.removeGhosts();
      if (copying && isChange && boxes.size) this.commitCopies(boxes);
      else if (isChange && boxes.size) this.commit(boxes, label);
      else this.retarget();
    };
    /** Option/Alt-drag moves copies: ghosts of the originals stay in place meanwhile. */
    const startDrag = (e: { inputEvent?: Event | null }) => {
      startGesture();
      if ((e.inputEvent as MouseEvent | null | undefined)?.altKey) this.addGhosts();
    };

    m.on('dragStart', startDrag);
    m.on('drag', (e) => {
      const lb = liveBox(e.target);
      if (!lb) return;
      lb.box.left = e.left;
      lb.box.top = e.top;
      writeStyleProps(e.target, { left: `${e.left}px`, top: `${e.top}px` });
    });
    m.on('dragEnd', (e) => endGesture(e.isDrag, 'Move'));

    m.on('dragGroupStart', startDrag);
    m.on('dragGroup', (e) => {
      for (const ev of e.events) {
        const lb = liveBox(ev.target);
        if (!lb) continue;
        lb.box.left = ev.left;
        lb.box.top = ev.top;
        writeStyleProps(ev.target, { left: `${ev.left}px`, top: `${ev.top}px` });
      }
    });
    m.on('dragGroupEnd', (e) => endGesture(e.isDrag, 'Move'));

    m.on('resizeStart', startGesture);
    m.on('resize', (e) => {
      const lb = liveBox(e.target);
      if (!lb) return;
      const fixed = hasFixedHeight(lb.el);
      lb.box.width = e.width;
      lb.box.left = e.drag.left;
      lb.box.top = e.drag.top;
      const props: Record<string, string> = {
        width: `${e.width}px`,
        left: `${e.drag.left}px`,
        top: `${e.drag.top}px`,
      };
      if (fixed) {
        lb.box.height = e.height;
        props.height = `${e.height}px`;
      }
      writeStyleProps(e.target, props);
      // Shapes regenerate their geometry live (strokes and radii keep their size).
      if (isShape(lb.el)) renderShape(e.target);
      // Scale bars linked to a calibrated image follow it live.
      const slide = e.target.closest('section');
      if (slide && readScale(lb.el)) syncScaleBars(slide);
    });
    m.on('resizeEnd', (e) => endGesture(e.isDrag, 'Resize'));

    m.on('rotateStart', (e) => {
      this.host.gesture(true);
      startGesture();
      const lb = liveBox(e.target);
      e.set(lb?.box.rotation ?? 0);
    });
    m.on('rotate', (e) => {
      const lb = liveBox(e.target);
      if (!lb) return;
      lb.box.rotation = Math.round(e.beforeRotate * 10) / 10;
      setRotation(e.target, lb.box.rotation);
    });
    m.on('rotateEnd', (e) => endGesture(e.isDrag, 'Rotate'));
  }

  // ---- commands ----

  /** Move the selection by (dx, dy) canvas px (arrow keys); bursts merge into one undo step. */
  nudge(dx: number, dy: number) {
    const boxes = new Map<Element, Box>();
    for (const el of this.selected) {
      const b = this.boxOf(el);
      boxes.set(el, { left: b.left + dx, top: b.top + dy, width: b.width });
    }
    this.commit(boxes, 'Move', 'nudge');
  }

  /** Set fields of the single selected element's box (selection bar). */
  setFields(
    fields: Partial<{ left: number; top: number; width: number; height: number; rotation: number }>,
  ) {
    const el = this.selected.length === 1 ? this.selected[0]! : null;
    if (!el) return;
    const b = this.boxOf(el);
    const box: Box = { left: b.left, top: b.top, width: b.width, ...fields };
    if (fields.height !== undefined && !hasFixedHeight(el)) delete box.height;
    this.commit(new Map([[el, box]]), 'Change position');
  }

  align(edge: AlignEdge) {
    if (!this.selected.length) return;
    const rects = this.selected.map((el) => {
      const preview = this.host.previewOf(el);
      return preview ? measureRect(preview) : { left: 0, top: 0, width: 0, height: 0 };
    });
    const { width, height } = this.host.canvasSize();
    const reference =
      this.selected.length === 1 ? { left: 0, top: 0, width, height } : boundsOf(rects);
    const aligned = alignRects(rects, edge, reference);
    const boxes = new Map<Element, Box>();
    this.selected.forEach((el, i) => {
      const b = this.boxOf(el);
      const r = rects[i]!;
      const a = aligned[i]!;
      // Rects are border boxes measured at the margin edge, like the stored left/top.
      boxes.set(el, {
        left: b.left + (a.left - r.left),
        top: b.top + (a.top - r.top),
        width: b.width,
      });
    });
    this.commit(boxes, 'Align');
  }

  zOrder(op: ZOrderOp) {
    const section = this.host.currentDeckSlide();
    if (!section || !this.selected.length) return;
    const freeze = this.pending?.section === section ? this.pending.boxes : undefined;
    if (this.host.session.zOrder(section, this.selected, op, freeze)) this.pending = null;
    this.retarget();
    this.emit();
  }

  /**
   * Restack the current slide's elements (`bottomToTop`, Layers tab). A slide that isn't fully
   * positioned yet is frozen first (in the same undo step), as when dragging.
   */
  restack(bottomToTop: Element[]) {
    const section = this.host.currentDeckSlide();
    if (!section) return;
    if (
      this.pending?.section !== section &&
      positionableChildren(section).some((e) => !isPositioned(e))
    ) {
      this.revertPending();
      this.prepareFreeze(section);
    }
    const freeze = this.pending?.section === section ? this.pending.boxes : undefined;
    if (this.host.session.setZOrder(section, bottomToTop, freeze)) this.pending = null;
    else if (!this.selected.some((el) => !isPositioned(el))) this.revertPending();
    this.retarget();
    this.emit();
  }

  /**
   * Calibrate an image or inline SVG (`distance` canvas px on it are `value` `unit`). A flow slide is
   * frozen first, in the same undo step, so the element has a box to measure against.
   */
  setScale(el: Element, unit: string, value: number, distance: number) {
    const section = this.host.currentDeckSlide();
    if (!section) return;
    if (!isPositioned(el) && this.pending?.section !== section) {
      this.revertPending();
      this.prepareFreeze(section);
    }
    const freeze = this.pending?.section === section ? this.pending.boxes : undefined;
    if (this.host.session.setScale(el, unit, value, distance, freeze)) this.pending = null;
    else this.revertPending();
    this.retarget();
    this.emit();
  }

  remove() {
    const section = this.host.currentDeckSlide();
    if (!section || !this.selected.length) return;
    const els = this.selected;
    this.revertPending();
    this.selected = [];
    this.host.session.deleteElements(section, els);
  }

  duplicate() {
    const section = this.host.currentDeckSlide();
    if (!section || !this.selected.length) return;
    const freeze = this.pending?.section === section ? this.pending.boxes : undefined;
    const copies = this.host.session.duplicateElements(section, this.selected, freeze);
    this.pending = null;
    this.select(copies);
  }

  setAlt(alt: string) {
    const el = this.selected.length === 1 ? this.selected[0]! : null;
    if (el?.localName === 'img') this.host.session.setAttribute(el, 'alt', alt);
  }

  /** Fragment effect for the selection (lists: on each item with `oneByOne`). */
  setFragment(effect: FragmentEffect | null, oneByOne = false) {
    const section = this.host.currentDeckSlide();
    if (!section || !this.selected.length) return;
    this.host.session.setFragment(section, [...this.selected], effect, oneByOne);
    this.emit();
  }

  /** Enter: edit the text of the selected element. */
  editText(selectAll = false) {
    const el = this.selected.length === 1 ? this.selected[0]! : null;
    const section = this.host.currentDeckSlide();
    if (!el || !section) return false;
    if (this.host.openSpecialEditor(el)) return true;
    if (isShape(el)) this.host.prepareShapeText(el);
    const block = findEditableBlocks(section).find((b) => el === b || el.contains(b));
    const preview = block ? this.host.previewOf(block) : null;
    if (!preview) return false;
    this.host.startEditing(preview, undefined, selectAll);
    return true;
  }

  // ---- info for the selection bar ----

  private emit() {
    const n = this.selected.length;
    if (!n) {
      this.info = EMPTY;
    } else {
      const el = this.selected[0]!;
      const section = this.host.currentDeckSlide();
      this.info = {
        count: n,
        elements: [...this.selected],
        single:
          n === 1
            ? {
                box: this.boxOf(el),
                fixedHeight: hasFixedHeight(el),
                isImage: el.localName === 'img',
                isImagePlaceholder: el.hasAttribute(IMAGE_PLACEHOLDER_ATTR),
                alt: el.getAttribute('alt') ?? '',
                hasText:
                  !!section && findEditableBlocks(section).some((b) => el === b || el.contains(b)),
              }
            : null,
        canZOrder: true,
        fragment: (() => {
          const effects = new Set(this.selected.map(effectOf));
          const lists = this.selected.every(isList);
          return {
            effect: effects.size === 1 ? [...effects][0]! : 'mixed',
            isList: lists,
            oneByOne: lists && this.selected.every(isListOneByOne),
          };
        })(),
      };
    }
    this.onChange(this.info);
  }
}
