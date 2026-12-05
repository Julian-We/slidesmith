/**
 * Path data written by slidesmith (pen, freehand, shapes): absolute `M/L/C` segments and an
 * optional closing `Z`, as a list of anchors with Bézier handles. Shared by the shape geometry,
 * the freehand fit and the editor's canvas tools.
 */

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

export interface PathAnchors {
  anchors: Anchor[];
  closed: boolean;
}

const r1 = (n: number) => Math.round(n * 10) / 10 || 0;
export const samePt = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** An anchor without handles. */
export const corner = (p: Pt): Anchor => ({ x: p.x, y: p.y, in: { ...p }, out: { ...p } });

/**
 * Path data for anchors: straight segments where both handles are unused, cubic ones otherwise.
 * A closed path ends with the segment back to the first anchor and `Z`.
 */
export function pathData(anchors: Anchor[], closed = false): string {
  if (!anchors.length) return '';
  const p = (q: Pt) => `${r1(q.x)} ${r1(q.y)}`;
  const parts = [`M ${p(anchors[0]!)}`];
  const segment = (a: Anchor, b: Anchor) =>
    samePt(a.out, a) && samePt(b.in, b) ? `L ${p(b)}` : `C ${p(a.out)} ${p(b.in)} ${p(b)}`;
  for (let i = 1; i < anchors.length; i++) parts.push(segment(anchors[i - 1]!, anchors[i]!));
  if (closed && anchors.length > 2) {
    const last = anchors[anchors.length - 1]!;
    const first = anchors[0]!;
    if (!samePt(last.out, last) || !samePt(first.in, first)) parts.push(segment(last, first));
    parts.push('Z');
  }
  return parts.join(' ');
}

/** Anchors of path data written by {@link pathData} (absolute M/L/C, optional Z), or null. */
export function parsePath(d: string): PathAnchors | null {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
  if (!tokens) return null;
  const anchors: Anchor[] = [];
  let closed = false;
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
      if (closed) return null; // nothing may follow Z
      if (/[a-zA-Z]/.test(tokens[i]!)) cmd = tokens[i++]!;
      if (cmd === 'M' && !anchors.length) {
        anchors.push(corner(pt()));
        cmd = 'L';
      } else if (cmd === 'L' && anchors.length) {
        anchors.push(corner(pt()));
      } else if (cmd === 'C' && anchors.length) {
        const c1 = pt();
        const c2 = pt();
        const p = pt();
        anchors[anchors.length - 1]!.out = c1;
        anchors.push({ ...p, in: c2, out: { ...p } });
      } else if ((cmd === 'Z' || cmd === 'z') && anchors.length) {
        closed = true;
      } else return null;
    }
  } catch {
    return null;
  }
  if (closed && anchors.length > 2) {
    // The closing segment ends on the first anchor: merge it.
    const first = anchors[0]!;
    const last = anchors[anchors.length - 1]!;
    if (samePt(first, last)) {
      first.in = last.in;
      anchors.pop();
    }
  }
  return anchors.length >= 2 ? { anchors, closed } : null;
}

/** Anchors of open path data (as {@link parsePath}), or null. */
export function parsePathData(d: string): Anchor[] | null {
  return parsePath(d)?.anchors ?? null;
}

/** Apply `f` to every point of the anchors (positions and handles). */
export function mapAnchors(anchors: Anchor[], f: (p: Pt) => Pt): Anchor[] {
  return anchors.map((a) => ({ ...f(a), in: f(a.in), out: f(a.out) }));
}

/** Bounding box of the anchors' positions and handles (contains the curve). */
export function anchorBounds(anchors: Anchor[]): { x: number; y: number; w: number; h: number } {
  const pts = anchors.flatMap((a) => [a, a.in, a.out]);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// ---- freehand ----

/** Ramer–Douglas–Peucker simplification (`tolerance` in the points' units). */
export function simplify(points: Pt[], tolerance: number): Pt[] {
  if (points.length <= 2) return points.slice();
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const pa = points[a]!;
    const pb = points[b]!;
    const dx = pb.x - pa.x;
    const dy = pb.y - pa.y;
    const len = Math.hypot(dx, dy);
    let max = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const p = points[i]!;
      const d = len
        ? Math.abs(dy * p.x - dx * p.y + pb.x * pa.y - pb.y * pa.x) / len
        : Math.hypot(p.x - pa.x, p.y - pa.y);
      if (d > max) {
        max = d;
        at = i;
      }
    }
    if (max > tolerance && at > 0) {
      keep[at] = true;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Smooth anchors through the points (Catmull–Rom tangents as cubic Bézier handles); the ends of an
 * open path have no outer handle.
 */
export function smoothAnchors(points: Pt[], closed = false): Anchor[] {
  const n = points.length;
  return points.map((p, i) => {
    const prev = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]!;
    const next = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
    const tx = (next.x - prev.x) / 6;
    const ty = (next.y - prev.y) / 6;
    const atStart = !closed && i === 0;
    const atEnd = !closed && i === n - 1;
    return {
      x: p.x,
      y: p.y,
      in: atStart ? { ...p } : { x: p.x - tx, y: p.y - ty },
      out: atEnd ? { ...p } : { x: p.x + tx, y: p.y + ty },
    };
  });
}

/** A freehand stroke (raw pointer samples) as smooth anchors. */
export function fitFreehand(points: Pt[], tolerance = 2.5): Anchor[] {
  const simple = simplify(points, tolerance);
  // Two points are a straight line.
  return simple.length <= 2 ? simple.map(corner) : smoothAnchors(simple);
}
