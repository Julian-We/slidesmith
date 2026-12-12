/**
 * Canvas tools in the preview: the Bézier pen (5b motion paths, 5c pen shapes), freehand, drawing
 * a new shape's box or line, point editing, parameter handles of shapes, and dragging an element
 * by some offset. They draw an overlay `<g>` into an SVG of the preview (never serialized) and
 * listen on the preview window in the capture phase, so selection and Moveable never see their
 * mouse events.
 *
 * Coordinates come from a {@link Surface}: an inline SVG's root user units (mapped with its box and
 * a probe element's CTM, which includes viewBox and preserveAspectRatio; SVGs rotated as a whole
 * are not supported), the slide canvas (canvas px), or a shape's own box (rotation included).
 */
import { parsePath, pathData, samePt as same, type Anchor, type Pt } from '@slidesmith/deck-core';

export type { Anchor, Pt };

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Client px ↔ root SVG units for an inline SVG (measured now). */
export function svgMapping(svg: SVGSVGElement) {
  const rect = svg.getBoundingClientRect();
  const cssWidth = svg.clientWidth || rect.width;
  const zoom = cssWidth ? rect.width / cssWidth : 1;
  const probe = svg.ownerDocument.createElementNS(SVG_NS, 'g') as SVGGElement;
  svg.append(probe);
  const ctm = probe.getCTM() ?? new DOMMatrix();
  probe.remove();
  const m = new DOMMatrix([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f]);
  const inv = m.inverse();
  const unit = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * zoom || 1;
  return {
    /** Client px per root unit. */
    unit,
    toRoot(clientX: number, clientY: number): Pt {
      const p = inv.transformPoint(
        new DOMPoint((clientX - rect.left) / zoom, (clientY - rect.top) / zoom),
      );
      return { x: p.x, y: p.y };
    },
  };
}

export interface SurfaceMap {
  /** Client px per unit. */
  unit: number;
  toLocal(clientX: number, clientY: number): Pt;
}

/** Where a tool works: the SVG its overlay goes into and the mapping to its units. */
export interface Surface {
  readonly host: SVGSVGElement;
  readonly win: Window;
  map(): SurfaceMap;
  /** Remove anything the surface added (called when the tool ends). */
  dispose?(): void;
}

/** An inline SVG's root user units. */
export function svgSurface(svg: SVGSVGElement): Surface {
  return {
    host: svg,
    win: svg.ownerDocument.defaultView!,
    map() {
      const m = svgMapping(svg);
      return { unit: m.unit, toLocal: (x, y) => m.toRoot(x, y) };
    },
  };
}

/**
 * The slide canvas (canvas px): a temporary overlay SVG covering `.slides` (exactly width × height,
 * scaled by reveal.js with a transform).
 */
export function slideSurface(
  slides: HTMLElement,
  size: { width: number; height: number },
): Surface {
  const doc = slides.ownerDocument;
  const host = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  host.setAttribute('data-ss-tool-surface', '');
  host.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
  host.setAttribute(
    'style',
    `position: absolute; left: 0; top: 0; width: ${size.width}px; height: ${size.height}px; overflow: visible; pointer-events: none; z-index: 2900`,
  );
  slides.append(host);
  return {
    host,
    win: doc.defaultView!,
    map() {
      const rect = slides.getBoundingClientRect();
      const unit = rect.width / size.width || 1;
      return {
        unit,
        toLocal: (x, y) => ({ x: (x - rect.left) / unit, y: (y - rect.top) / unit }),
      };
    },
    dispose: () => host.remove(),
  };
}

/**
 * A shape's own SVG (units = box px), rotated with the element: `box` = its size and rotation on
 * the canvas; `slides` gives the scale.
 */
export function boxSurface(
  el: HTMLElement,
  svg: SVGSVGElement,
  slides: HTMLElement,
  canvasWidth: number,
  box: { width: number; height: number; rotation: number },
): Surface {
  return {
    host: svg,
    win: svg.ownerDocument.defaultView!,
    map() {
      const unit = slides.getBoundingClientRect().width / canvasWidth || 1;
      const r = el.getBoundingClientRect(); // rotation keeps the centre
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const a = (box.rotation * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      return {
        unit,
        toLocal(x, y) {
          const dx = (x - cx) / unit;
          const dy = (y - cy) / unit;
          return {
            x: box.width / 2 + cos * dx + sin * dy,
            y: box.height / 2 - sin * dx + cos * dy,
          };
        },
      };
    },
  };
}

/** Overlay group drawn into a preview SVG; sizes are in client px (converted per render). */
class Overlay {
  readonly g: SVGGElement;
  constructor(private readonly svg: SVGSVGElement) {
    this.g = svg.ownerDocument.createElementNS(SVG_NS, 'g') as SVGGElement;
    this.g.setAttribute('data-ss-tool-overlay', '');
    this.g.setAttribute('pointer-events', 'none');
    svg.append(this.g);
  }

  clear() {
    this.g.replaceChildren();
  }

  add(name: string, attrs: Record<string, string | number>): SVGElement {
    const el = this.svg.ownerDocument.createElementNS(SVG_NS, name) as SVGElement;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    this.g.append(el);
    return el;
  }

  remove() {
    this.g.remove();
  }
}

const ACCENT = '#1e88e5';
/** Parameter handles of shapes (distinct from Moveable's blue). */
const HANDLE = '#f59e0b';

function drawAnchors(o: Overlay, anchors: Anchor[], unit: number, handles: boolean) {
  const px = (n: number) => n / unit;
  for (const a of anchors) {
    if (handles) {
      for (const h of [a.in, a.out]) {
        if (same(h, a)) continue;
        o.add('line', {
          x1: a.x,
          y1: a.y,
          x2: h.x,
          y2: h.y,
          stroke: ACCENT,
          'stroke-width': px(1),
        });
        o.add('circle', {
          cx: h.x,
          cy: h.y,
          r: px(4),
          fill: '#fff',
          stroke: ACCENT,
          'stroke-width': px(1.5),
        });
      }
    }
    o.add('rect', {
      x: a.x - px(4),
      y: a.y - px(4),
      width: px(8),
      height: px(8),
      fill: '#fff',
      stroke: ACCENT,
      'stroke-width': px(1.5),
    });
  }
}

function drawPath(o: Overlay, d: string, unit: number, dashed = false) {
  if (!d) return;
  o.add('path', {
    d,
    fill: 'none',
    stroke: '#fff',
    'stroke-width': 4 / unit,
    'stroke-opacity': 0.8,
  });
  o.add('path', {
    d,
    fill: 'none',
    stroke: ACCENT,
    'stroke-width': 2 / unit,
    ...(dashed ? { 'stroke-dasharray': `${6 / unit} ${4 / unit}` } : {}),
  });
}

/** Snap `p` so the direction from `from` is a multiple of 45°. */
function snap45(from: Pt, p: Pt): Pt {
  const dx = p.x - from.x;
  const dy = p.y - from.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + len * Math.cos(angle), y: from.y + len * Math.sin(angle) };
}

export interface CanvasTool {
  end(): void;
  /** True while a gesture is in progress (e.g. a pen path with points): hotkeys leave it alone. */
  busy?(): boolean;
}

/** Listen for keys in the preview and in the editor page (whichever has focus). */
function onKeys(windows: Window[], handler: (e: KeyboardEvent) => boolean): () => void {
  const listener = (e: KeyboardEvent) => {
    if (handler(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  for (const w of windows) w.addEventListener('keydown', listener, true);
  return () => {
    for (const w of windows) w.removeEventListener('keydown', listener, true);
  };
}

const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 6;
/** Client px within which a press counts as hitting a point. */
const HIT_PX = 8;

/**
 * The pen: click = corner point, click-drag = smooth point, Shift = 45° steps, Esc, Enter or
 * double-click finishes (keeps the path with two points or more), Backspace removes the last
 * point. With `closable`, clicking the first point again (three points or more) closes the path.
 * `done` gets the path data (surface units) or null when nothing was drawn or the tool was ended
 * from outside.
 */
export function startPen(
  surface: Surface,
  windows: Window[],
  done: (d: string | null, closed: boolean) => void,
  opts: { closable?: boolean } = {},
): CanvasTool {
  const win = surface.win;
  const overlay = new Overlay(surface.host);
  const anchors: Anchor[] = [];
  let cursor: Pt | null = null;
  let dragging = false;
  let finished = false;
  /** The last press that added a point (client px, time), to detect double-clicks. */
  let lastPress: { x: number; y: number; t: number } | null = null;

  const render = () => {
    if (!surface.host.isConnected) return;
    const { unit } = surface.map();
    overlay.clear();
    drawPath(overlay, pathData(anchors), unit);
    const last = anchors[anchors.length - 1];
    if (last && cursor && !dragging) {
      drawPath(overlay, pathData([last, { ...cursor, in: cursor, out: cursor }]), unit, true);
    }
    drawAnchors(overlay, anchors, unit, true);
  };

  const finish = (ok: boolean, closed = false) => {
    if (finished) return;
    finished = true;
    cleanup();
    done(ok && anchors.length >= 2 ? pathData(anchors, closed) : null, closed);
  };

  const point = (e: MouseEvent) => {
    const p = surface.map().toLocal(e.clientX, e.clientY);
    const last = anchors[anchors.length - 1];
    return e.shiftKey && last ? snap45(last, p) : p;
  };

  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!surface.host.isConnected) return finish(false);
    // Double-click finishes. Detected here too: a hand that moves a little during the first press
    // turns it into a (tiny) curve drag, and then the browser doesn't count a double-click.
    const now = performance.now();
    const again =
      lastPress &&
      now - lastPress.t < DOUBLE_CLICK_MS &&
      Math.hypot(e.clientX - lastPress.x, e.clientY - lastPress.y) <= DOUBLE_CLICK_PX;
    if ((e.detail >= 2 || again) && anchors.length >= 2) return finish(true);
    const map = surface.map();
    const local = map.toLocal(e.clientX, e.clientY);
    const first = anchors[0];
    if (
      opts.closable &&
      first &&
      anchors.length >= 3 &&
      Math.hypot(local.x - first.x, local.y - first.y) * map.unit <= HIT_PX
    ) {
      return finish(true, true);
    }
    lastPress = { x: e.clientX, y: e.clientY, t: now };
    const p = point(e);
    const a: Anchor = { ...p, in: p, out: p };
    anchors.push(a);
    const start = { x: e.clientX, y: e.clientY };
    dragging = true;
    const onMove = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
      const h = surface.map().toLocal(ev.clientX, ev.clientY);
      a.out = h;
      a.in = { x: 2 * a.x - h.x, y: 2 * a.y - h.y };
      render();
    };
    const onUp = () => {
      dragging = false;
      win.removeEventListener('mousemove', onMove, true);
      win.removeEventListener('mouseup', onUp, true);
      render();
    };
    win.addEventListener('mousemove', onMove, true);
    win.addEventListener('mouseup', onUp, true);
    render();
  };
  const onHover = (e: MouseEvent) => {
    if (dragging) return;
    cursor = point(e);
    render();
  };
  const offKeys = onKeys(windows, (e) => {
    // Esc and Enter keep what was drawn (as in drawing apps); fewer than two points = nothing.
    if (e.key === 'Escape' || e.key === 'Enter') finish(true);
    else if (e.key === 'Backspace' || e.key === 'Delete') {
      anchors.pop();
      render();
    } else return false;
    return true;
  });
  const offMouse = captureMouse(win, onDown, onHover);
  const cleanup = () => {
    offMouse();
    offKeys();
    overlay.remove();
    surface.dispose?.();
  };
  render();
  return { end: () => finish(false), busy: () => anchors.length > 0 };
}

/** Take over the mouse in the preview while a drawing tool runs (crosshair cursor). */
function captureMouse(
  win: Window,
  onDown: (e: MouseEvent) => void,
  onMove?: (e: MouseEvent) => void,
): () => void {
  const stop = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  win.addEventListener('mousedown', onDown, true);
  if (onMove) win.addEventListener('mousemove', onMove, true);
  win.addEventListener('click', stop, true);
  win.addEventListener('dblclick', stop, true);
  const root = win.document.documentElement;
  root.setAttribute('data-ss-pen', '');
  return () => {
    win.removeEventListener('mousedown', onDown, true);
    if (onMove) win.removeEventListener('mousemove', onMove, true);
    win.removeEventListener('click', stop, true);
    win.removeEventListener('dblclick', stop, true);
    root.removeAttribute('data-ss-pen');
  };
}

/**
 * Freehand: press, draw, release. `done` gets the raw samples (surface units), or null when
 * cancelled (Esc) or nothing was drawn.
 */
export function startFreehand(
  surface: Surface,
  windows: Window[],
  done: (points: Pt[] | null) => void,
  opts: { straightWithShift?: boolean } = {},
): CanvasTool {
  const win = surface.win;
  const overlay = new Overlay(surface.host);
  let finished = false;
  const finish = (points: Pt[] | null) => {
    if (finished) return;
    finished = true;
    cleanup();
    done(points);
  };
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const points: Pt[] = [surface.map().toLocal(e.clientX, e.clientY)];
    let straight = false;
    const onMove = (ev: MouseEvent) => {
      const map = surface.map();
      const p = map.toLocal(ev.clientX, ev.clientY);
      straight = !!opts.straightWithShift && ev.shiftKey;
      const last = points[points.length - 1]!;
      if (Math.hypot(p.x - last.x, p.y - last.y) * map.unit < 1.5) return;
      points.push(p);
      overlay.clear();
      const shown = straight ? [points[0]!, p] : points;
      drawPath(overlay, pathData(shown.map((q) => ({ ...q, in: q, out: q }))), map.unit);
    };
    const onUp = () => {
      win.removeEventListener('mousemove', onMove, true);
      win.removeEventListener('mouseup', onUp, true);
      if (straight && points.length > 2) points.splice(1, points.length - 2);
      const map = surface.map();
      const xs = points.map((q) => q.x);
      const ys = points.map((q) => q.y);
      const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      finish(points.length >= 2 && size * map.unit >= 4 ? points : null);
    };
    win.addEventListener('mousemove', onMove, true);
    win.addEventListener('mouseup', onUp, true);
  };
  const offKeys = onKeys(windows, (e) => {
    if (e.key !== 'Escape') return false;
    finish(null);
    return true;
  });
  const offMouse = captureMouse(win, onDown);
  const cleanup = () => {
    offMouse();
    offKeys();
    overlay.remove();
    surface.dispose?.();
  };
  return { end: () => finish(null) };
}

/**
 * Measure a distance: click two points (Shift: 45° steps); `done` gets them (surface units), or
 * null when cancelled (Esc).
 */
export function startMeasure(
  surface: Surface,
  windows: Window[],
  done: (r: { from: Pt; to: Pt } | null) => void,
): CanvasTool {
  const win = surface.win;
  const overlay = new Overlay(surface.host);
  let from: Pt | null = null;
  let finished = false;
  const finish = (r: { from: Pt; to: Pt } | null) => {
    if (finished) return;
    finished = true;
    cleanup();
    done(r);
  };
  const point = (e: MouseEvent) => {
    const p = surface.map().toLocal(e.clientX, e.clientY);
    return from && e.shiftKey ? snap45(from, p) : p;
  };
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const p = point(e);
    if (!from) from = p;
    else if (Math.hypot(p.x - from.x, p.y - from.y) > 0.5) finish({ from, to: p });
  };
  const onMove = (e: MouseEvent) => {
    if (!from) return;
    const p = point(e);
    const { unit } = surface.map();
    overlay.clear();
    drawPath(overlay, `M ${from.x} ${from.y} L ${p.x} ${p.y}`, unit);
    drawAnchors(
      overlay,
      [from, p].map((q) => ({ ...q, in: q, out: q })),
      unit,
      false,
    );
  };
  const offKeys = onKeys(windows, (e) => {
    if (e.key !== 'Escape') return false;
    finish(null);
    return true;
  });
  const offMouse = captureMouse(win, onDown, onMove);
  const cleanup = () => {
    offMouse();
    offKeys();
    overlay.remove();
    surface.dispose?.();
  };
  return { end: () => finish(null) };
}

/**
 * Draw a new shape: drag a box (Shift: square) or a line (Shift: 45°); a click without dragging
 * reports `click: true` at that point. Esc cancels (null).
 */
export function startShapeDraw(
  surface: Surface,
  windows: Window[],
  mode: 'box' | 'line',
  done: (r: { from: Pt; to: Pt; click: boolean } | null) => void,
): CanvasTool {
  const win = surface.win;
  const overlay = new Overlay(surface.host);
  let finished = false;
  const finish = (r: { from: Pt; to: Pt; click: boolean } | null) => {
    if (finished) return;
    finished = true;
    cleanup();
    done(r);
  };
  const constrain = (from: Pt, p: Pt, shift: boolean): Pt => {
    if (!shift) return p;
    if (mode === 'line') return snap45(from, p);
    const d = Math.max(Math.abs(p.x - from.x), Math.abs(p.y - from.y));
    return {
      x: from.x + Math.sign(p.x - from.x || 1) * d,
      y: from.y + Math.sign(p.y - from.y || 1) * d,
    };
  };
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const from = surface.map().toLocal(e.clientX, e.clientY);
    const startClient = { x: e.clientX, y: e.clientY };
    let to = from;
    let moved = false;
    const onMove = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - startClient.x, ev.clientY - startClient.y) >= 4) moved = true;
      const map = surface.map();
      to = constrain(from, map.toLocal(ev.clientX, ev.clientY), ev.shiftKey);
      overlay.clear();
      if (mode === 'line') {
        drawPath(overlay, `M ${from.x} ${from.y} L ${to.x} ${to.y}`, map.unit, true);
      } else {
        const x = Math.min(from.x, to.x);
        const y = Math.min(from.y, to.y);
        const w = Math.abs(to.x - from.x);
        const h = Math.abs(to.y - from.y);
        drawPath(overlay, `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`, map.unit, true);
      }
    };
    const onUp = () => {
      win.removeEventListener('mousemove', onMove, true);
      win.removeEventListener('mouseup', onUp, true);
      finish(moved ? { from, to, click: false } : { from, to: from, click: true });
    };
    win.addEventListener('mousemove', onMove, true);
    win.addEventListener('mouseup', onUp, true);
  };
  const offKeys = onKeys(windows, (e) => {
    if (e.key !== 'Escape') return false;
    finish(null);
    return true;
  });
  const offMouse = captureMouse(win, onDown);
  const cleanup = () => {
    offMouse();
    offKeys();
    overlay.remove();
    surface.dispose?.();
  };
  return { end: () => finish(null) };
}

/**
 * Draggable handles (e.g. a shape's corner radius or a line's end points). `points()` gives their
 * current positions (surface units); `move` is called while dragging (to update the preview),
 * `commit` once on release. Presses elsewhere pass through to the selection.
 */
export function pointHandles(
  surface: Surface,
  points: () => Pt[],
  move: (i: number, p: Pt, e: MouseEvent) => void,
  commit: (i: number, p: Pt) => void,
): CanvasTool {
  const win = surface.win;
  const overlay = new Overlay(surface.host);
  const render = () => {
    if (!surface.host.isConnected) return;
    const { unit } = surface.map();
    overlay.clear();
    for (const p of points()) {
      overlay.add('circle', {
        cx: p.x,
        cy: p.y,
        r: 6 / unit,
        fill: HANDLE,
        stroke: '#fff',
        'stroke-width': 2 / unit,
      });
    }
  };
  const hit = (e: MouseEvent) => {
    const map = surface.map();
    const p = map.toLocal(e.clientX, e.clientY);
    let best = -1;
    let bestD = HIT_PX;
    points().forEach((q, i) => {
      const d = Math.hypot(q.x - p.x, q.y - p.y) * map.unit;
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || !surface.host.isConnected) return;
    const i = hit(e);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    let last: Pt | null = null;
    const onMove = (ev: MouseEvent) => {
      last = surface.map().toLocal(ev.clientX, ev.clientY);
      move(i, last, ev);
      render();
    };
    const onUp = () => {
      win.removeEventListener('mousemove', onMove, true);
      win.removeEventListener('mouseup', onUp, true);
      if (last) commit(i, last);
    };
    win.addEventListener('mousemove', onMove, true);
    win.addEventListener('mouseup', onUp, true);
  };
  const stopDbl = (e: MouseEvent) => {
    if (hit(e) >= 0) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  win.addEventListener('mousedown', onDown, true);
  win.addEventListener('dblclick', stopDbl, true);
  render();
  return {
    end: () => {
      win.removeEventListener('mousedown', onDown, true);
      win.removeEventListener('dblclick', stopDbl, true);
      overlay.remove();
      surface.dispose?.();
    },
  };
}

/**
 * Point editing of a drawn path: drag anchors (their handles follow) and handles (the opposite
 * handle mirrors unless Alt is held or the point is a corner); double-click a point to switch
 * between corner and smooth. `commit` gets the new path data after each change.
 */
export function editPathPoints(
  path: SVGPathElement,
  commit: (d: string) => void,
  surface?: Surface,
): CanvasTool | null {
  const svg = path.ownerSVGElement;
  const parsed = parsePath(path.getAttribute('d') ?? '');
  if (!svg || !parsed) return null;
  const { anchors, closed } = parsed;
  const surf = surface ?? svgSurface(svg);
  const win = surf.win;
  const overlay = new Overlay(surf.host);
  const render = () => {
    const { unit } = surf.map();
    overlay.clear();
    drawPath(overlay, pathData(anchors, closed), unit);
    drawAnchors(overlay, anchors, unit, true);
  };

  type Hit = { i: number; part: 'anchor' | 'in' | 'out' };
  const hitTest = (p: Pt, unit: number): Hit | null => {
    const tol = 7 / unit;
    let best: Hit | null = null;
    let bestD = tol;
    anchors.forEach((a, i) => {
      for (const part of ['in', 'out', 'anchor'] as const) {
        const q = part === 'anchor' ? a : a[part];
        if (part !== 'anchor' && same(q, a)) continue;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d <= bestD) {
          bestD = d;
          best = { i, part };
        }
      }
    });
    return best;
  };

  const toggle = (i: number) => {
    const a = anchors[i]!;
    if (!same(a.in, a) || !same(a.out, a)) {
      a.in = { x: a.x, y: a.y };
      a.out = { x: a.x, y: a.y };
    } else {
      const n = anchors.length;
      const prev = anchors[closed ? (i - 1 + n) % n : i - 1] ?? a;
      const next = anchors[closed ? (i + 1) % n : i + 1] ?? a;
      const dx = (next.x - prev.x) / 6;
      const dy = (next.y - prev.y) / 6;
      a.in = { x: a.x - dx, y: a.y - dy };
      a.out = { x: a.x + dx, y: a.y + dy };
    }
  };

  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || !surf.host.isConnected) return;
    const map = surf.map();
    const hit = hitTest(map.toLocal(e.clientX, e.clientY), map.unit);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.detail >= 2 && hit.part === 'anchor') {
      toggle(hit.i);
      render();
      commit(pathData(anchors, closed));
      return;
    }
    const a = anchors[hit.i]!;
    const start = map.toLocal(e.clientX, e.clientY);
    const orig = { x: a.x, y: a.y, in: { ...a.in }, out: { ...a.out } };
    const corner = same(orig.in, orig) || same(orig.out, orig);
    let moved = false;
    const onMove = (ev: MouseEvent) => {
      const p = surf.map().toLocal(ev.clientX, ev.clientY);
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      moved = true;
      if (hit.part === 'anchor') {
        a.x = orig.x + dx;
        a.y = orig.y + dy;
        a.in = { x: orig.in.x + dx, y: orig.in.y + dy };
        a.out = { x: orig.out.x + dx, y: orig.out.y + dy };
      } else {
        const h = { x: orig[hit.part].x + dx, y: orig[hit.part].y + dy };
        a[hit.part] = h;
        const other = hit.part === 'in' ? 'out' : 'in';
        if (!ev.altKey && !corner) a[other] = { x: 2 * a.x - h.x, y: 2 * a.y - h.y };
      }
      render();
    };
    const onUp = () => {
      win.removeEventListener('mousemove', onMove, true);
      win.removeEventListener('mouseup', onUp, true);
      if (moved) commit(pathData(anchors, closed));
    };
    win.addEventListener('mousemove', onMove, true);
    win.addEventListener('mouseup', onUp, true);
  };
  const stopDbl = (e: MouseEvent) => {
    const map = surf.map();
    if (hitTest(map.toLocal(e.clientX, e.clientY), map.unit)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  win.addEventListener('mousedown', onDown, true);
  win.addEventListener('dblclick', stopDbl, true);
  render();
  return {
    end: () => {
      win.removeEventListener('mousedown', onDown, true);
      win.removeEventListener('dblclick', stopDbl, true);
      overlay.remove();
    },
  };
}

/**
 * Drag `target` (an element inside an inline SVG): shown with the CSS `translate` property in its
 * parent's units while dragging; `commit` gets the distance in root units.
 */
export function dragOffset(
  target: SVGGraphicsElement,
  commit: (dx: number, dy: number) => void,
): CanvasTool | null {
  const svg = target.ownerSVGElement;
  if (!svg) return null;
  const win = svg.ownerDocument.defaultView!;
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || !target.contains(e.target as Node | null)) return;
    e.stopPropagation();
    e.preventDefault();
    const map = svgMapping(svg);
    // Root units → the target's parent units (linear part).
    const probe = svg.ownerDocument.createElementNS(SVG_NS, 'g') as SVGGElement;
    svg.append(probe);
    const rootCtm = probe.getCTM();
    probe.remove();
    const parentCtm = (target.parentNode as SVGGraphicsElement | null)?.getCTM?.();
    const toParent = rootCtm && parentCtm ? parentCtm.inverse().multiply(rootCtm) : new DOMMatrix();
    const start = map.toRoot(e.clientX, e.clientY);
    let delta = { x: 0, y: 0 };
    const onMove = (ev: MouseEvent) => {
      const p = svgMapping(svg).toRoot(ev.clientX, ev.clientY);
      delta = { x: p.x - start.x, y: p.y - start.y };
      const px = toParent.a * delta.x + toParent.c * delta.y;
      const py = toParent.b * delta.x + toParent.d * delta.y;
      target.style.setProperty('translate', `${px}px ${py}px`);
    };
    const onUp = () => {
      win.removeEventListener('mousemove', onMove, true);
      win.removeEventListener('mouseup', onUp, true);
      target.style.removeProperty('translate');
      if (!target.getAttribute('style')) target.removeAttribute('style');
      const dx = Math.round(delta.x);
      const dy = Math.round(delta.y);
      if (dx || dy) commit(dx, dy);
    };
    win.addEventListener('mousemove', onMove, true);
    win.addEventListener('mouseup', onUp, true);
  };
  win.addEventListener('mousedown', onDown, true);
  target.setAttribute('data-ss-move-target', '');
  return {
    end: () => {
      win.removeEventListener('mousedown', onDown, true);
      target.removeAttribute('data-ss-move-target');
    },
  };
}
