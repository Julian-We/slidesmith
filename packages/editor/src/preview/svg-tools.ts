/**
 * Canvas tools for inline SVGs in the preview (Phase 5b): the Bézier pen (motion paths), point
 * editing of drawn paths, and dragging an element by some offset. They draw an overlay `<g>` into
 * the preview's SVG (the preview is never serialized) and listen on the preview window in the
 * capture phase, so selection and Moveable never see their mouse events.
 *
 * Coordinates are root SVG user units (the viewBox), mapped from client pixels with the SVG's
 * box and a probe element's CTM (which includes viewBox and preserveAspectRatio). SVGs rotated as
 * a whole on the slide are not supported by the mapping.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface Pt {
  x: number;
  y: number;
}

export interface Anchor extends Pt {
  /** Incoming handle (equal to the anchor: none). */
  in: Pt;
  /** Outgoing handle. */
  out: Pt;
}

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

const r1 = (n: number) => Math.round(n * 10) / 10;
const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** Path data for anchors (straight segments where both handles are unused). */
export function pathData(anchors: Anchor[]): string {
  if (!anchors.length) return '';
  const p = (q: Pt) => `${r1(q.x)} ${r1(q.y)}`;
  const parts = [`M ${p(anchors[0]!)}`];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1]!;
    const b = anchors[i]!;
    if (same(a.out, a) && same(b.in, b)) parts.push(`L ${p(b)}`);
    else parts.push(`C ${p(a.out)} ${p(b.in)} ${p(b)}`);
  }
  return parts.join(' ');
}

/** Anchors of path data written by {@link pathData} (absolute M/L/C only), or null. */
export function parsePathData(d: string): Anchor[] | null {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
  if (!tokens) return null;
  const anchors: Anchor[] = [];
  let i = 0;
  const num = () => {
    const t = tokens[i++];
    const n = t === undefined ? NaN : Number(t);
    if (!Number.isFinite(n)) throw new Error('bad number');
    return n;
  };
  const pt = (): Pt => ({ x: num(), y: num() });
  try {
    let cmd = '';
    while (i < tokens.length) {
      if (/[a-zA-Z]/.test(tokens[i]!)) cmd = tokens[i++]!;
      if (cmd === 'M' && !anchors.length) {
        const p = pt();
        anchors.push({ ...p, in: p, out: p });
        cmd = 'L';
      } else if (cmd === 'L' && anchors.length) {
        const p = pt();
        anchors.push({ ...p, in: p, out: p });
      } else if (cmd === 'C' && anchors.length) {
        const c1 = pt();
        const c2 = pt();
        const p = pt();
        anchors[anchors.length - 1]!.out = c1;
        anchors.push({ ...p, in: c2, out: p });
      } else return null;
    }
  } catch {
    return null;
  }
  return anchors.length >= 2 ? anchors : null;
}

/** Overlay group drawn into the preview SVG; sizes are in client px (converted per render). */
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

/**
 * The pen: click = corner point, click-drag = smooth point, Shift = 45° steps, Esc, Enter or
 * double-click finishes (keeps the path with two points or more), Backspace removes the last
 * point. `done` gets the path data (root units) or null when nothing was drawn or the tool was
 * ended from outside.
 */
export function startPen(
  svg: SVGSVGElement,
  windows: Window[],
  done: (d: string | null) => void,
): CanvasTool {
  const win = svg.ownerDocument.defaultView!;
  const overlay = new Overlay(svg);
  const anchors: Anchor[] = [];
  let cursor: Pt | null = null;
  let dragging = false;
  let finished = false;
  /** The last press that added a point (client px, time), to detect double-clicks. */
  let lastPress: { x: number; y: number; t: number } | null = null;

  const render = () => {
    if (!svg.isConnected) return;
    const { unit } = svgMapping(svg);
    overlay.clear();
    drawPath(overlay, pathData(anchors), unit);
    const last = anchors[anchors.length - 1];
    if (last && cursor && !dragging) {
      drawPath(overlay, pathData([last, { ...cursor, in: cursor, out: cursor }]), unit, true);
    }
    drawAnchors(overlay, anchors, unit, true);
  };

  const finish = (ok: boolean) => {
    if (finished) return;
    finished = true;
    cleanup();
    done(ok && anchors.length >= 2 ? pathData(anchors) : null);
  };

  const point = (e: MouseEvent) => {
    const p = svgMapping(svg).toRoot(e.clientX, e.clientY);
    const last = anchors[anchors.length - 1];
    return e.shiftKey && last ? snap45(last, p) : p;
  };

  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!svg.isConnected) return finish(false);
    // Double-click finishes. Detected here too: a hand that moves a little during the first press
    // turns it into a (tiny) curve drag, and then the browser doesn't count a double-click.
    const now = performance.now();
    const again =
      lastPress &&
      now - lastPress.t < DOUBLE_CLICK_MS &&
      Math.hypot(e.clientX - lastPress.x, e.clientY - lastPress.y) <= DOUBLE_CLICK_PX;
    if ((e.detail >= 2 || again) && anchors.length >= 2) return finish(true);
    lastPress = { x: e.clientX, y: e.clientY, t: now };
    const p = point(e);
    const a: Anchor = { ...p, in: p, out: p };
    anchors.push(a);
    const start = { x: e.clientX, y: e.clientY };
    dragging = true;
    const onMove = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
      const h = svgMapping(svg).toRoot(ev.clientX, ev.clientY);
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
  const stopClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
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
  win.addEventListener('mousedown', onDown, true);
  win.addEventListener('mousemove', onHover, true);
  win.addEventListener('click', stopClick, true);
  win.addEventListener('dblclick', stopClick, true);
  svg.ownerDocument.documentElement.setAttribute('data-ss-pen', '');
  const cleanup = () => {
    win.removeEventListener('mousedown', onDown, true);
    win.removeEventListener('mousemove', onHover, true);
    win.removeEventListener('click', stopClick, true);
    win.removeEventListener('dblclick', stopClick, true);
    svg.ownerDocument.documentElement.removeAttribute('data-ss-pen');
    offKeys();
    overlay.remove();
  };
  render();
  return { end: () => finish(false) };
}

/**
 * Point editing of a drawn path: drag anchors (their handles follow) and handles (the opposite
 * handle mirrors unless Alt is held or the point is a corner); double-click a point to switch
 * between corner and smooth. `commit` gets the new path data after each change.
 */
export function editPathPoints(
  path: SVGPathElement,
  commit: (d: string) => void,
): CanvasTool | null {
  const svg = path.ownerSVGElement;
  const anchors = parsePathData(path.getAttribute('d') ?? '');
  if (!svg || !anchors) return null;
  const win = svg.ownerDocument.defaultView!;
  const overlay = new Overlay(svg);
  const render = () => {
    const { unit } = svgMapping(svg);
    overlay.clear();
    drawPath(overlay, pathData(anchors), unit);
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
      const prev = anchors[i - 1] ?? a;
      const next = anchors[i + 1] ?? a;
      const dx = (next.x - prev.x) / 6;
      const dy = (next.y - prev.y) / 6;
      a.in = { x: a.x - dx, y: a.y - dy };
      a.out = { x: a.x + dx, y: a.y + dy };
    }
  };

  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || !svg.isConnected) return;
    const map = svgMapping(svg);
    const hit = hitTest(map.toRoot(e.clientX, e.clientY), map.unit);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.detail >= 2 && hit.part === 'anchor') {
      toggle(hit.i);
      render();
      commit(pathData(anchors));
      return;
    }
    const a = anchors[hit.i]!;
    const start = map.toRoot(e.clientX, e.clientY);
    const orig = { x: a.x, y: a.y, in: { ...a.in }, out: { ...a.out } };
    const corner = same(orig.in, orig) || same(orig.out, orig);
    let moved = false;
    const onMove = (ev: MouseEvent) => {
      const p = svgMapping(svg).toRoot(ev.clientX, ev.clientY);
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
      if (moved) commit(pathData(anchors));
    };
    win.addEventListener('mousemove', onMove, true);
    win.addEventListener('mouseup', onUp, true);
  };
  const stopDbl = (e: MouseEvent) => {
    const map = svgMapping(svg);
    if (hitTest(map.toRoot(e.clientX, e.clientY), map.unit)) {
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
