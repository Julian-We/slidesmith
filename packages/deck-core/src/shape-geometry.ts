/**
 * Pure geometry for shapes (Phase 5c): anchors for rounded rectangles, ellipses, polygons,
 * lines/curves, arrowheads and the annotation shapes (braces, bubbles, rings, block arrows,
 * callout leaders). Everything is in box coordinates (1 unit = 1 canvas px).
 */
import { corner, pathData, smoothAnchors, type Anchor, type Pt } from './path-data';
import type { HeadType } from './shapes';

// ---- geometry ----

export const K = 0.5522847498; // circle arc approximation

export function closedAnchors(points: Pt[]): Anchor[] {
  return points.map(corner);
}

/** Map points so their bounding box fills 0…w × 0…h. */
export function fitToBox(points: Pt[], w: number, h: number): Pt[] {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const sx = w / (Math.max(...xs) - x0 || 1);
  const sy = h / (Math.max(...ys) - y0 || 1);
  return points.map((p) => ({ x: (p.x - x0) * sx, y: (p.y - y0) * sy }));
}

export function ellipseAnchors(cx: number, cy: number, rx: number, ry: number): Anchor[] {
  return [
    { x: cx, y: cy - ry, in: { x: cx - K * rx, y: cy - ry }, out: { x: cx + K * rx, y: cy - ry } },
    { x: cx + rx, y: cy, in: { x: cx + rx, y: cy - K * ry }, out: { x: cx + rx, y: cy + K * ry } },
    { x: cx, y: cy + ry, in: { x: cx + K * rx, y: cy + ry }, out: { x: cx - K * rx, y: cy + ry } },
    { x: cx - rx, y: cy, in: { x: cx - rx, y: cy + K * ry }, out: { x: cx - rx, y: cy - K * ry } },
  ];
}

/** Largest usable corner radius. */
export function maxRadius(w: number, h: number): number {
  return Math.min(w, h) / 2;
}

/**
 * Anchors of a rectangle with rounded corners. `smoothing` > 0 gives continuous-curvature corners
 * (two cubics per corner meeting on the diagonal; the curve reaches `r·(1+smoothing)` into the
 * edges and joins them without a curvature jump).
 */
export function roundedRect(w: number, h: number, radius: number, smoothing: number): Anchor[] {
  const reach0 = radius * (1 + smoothing);
  const limit = maxRadius(w, h);
  const scale = reach0 > limit ? limit / reach0 : 1;
  const r = radius * scale;
  const reach = reach0 * scale;
  if (r <= 0.01)
    return closedAnchors([
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h },
      { x: 0, y: h },
    ]);
  // Corners clockwise from the top right: corner point, direction along the incoming edge (u)
  // and along the outgoing edge (v).
  const corners: [Pt, Pt, Pt][] = [
    [
      { x: w, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ],
    [
      { x: w, y: h },
      { x: 0, y: 1 },
      { x: -1, y: 0 },
    ],
    [
      { x: 0, y: h },
      { x: -1, y: 0 },
      { x: 0, y: -1 },
    ],
    [
      { x: 0, y: 0 },
      { x: 0, y: -1 },
      { x: 1, y: 0 },
    ],
  ];
  // Local frame: a point (a, b) = C − a·u + b·v.
  const at = (c: Pt, u: Pt, v: Pt, a: number, b: number): Pt => ({
    x: c.x - a * u.x + b * v.x,
    y: c.y - a * u.y + b * v.y,
  });
  const out: Anchor[] = [];
  for (const [c, u, v] of corners) {
    if (smoothing <= 0) {
      // Circular arc: one cubic.
      out.push({ ...at(c, u, v, r, 0), in: at(c, u, v, r, 0), out: at(c, u, v, r - K * r, 0) });
      out.push({ ...at(c, u, v, 0, r), in: at(c, u, v, 0, r - K * r), out: at(c, u, v, 0, r) });
      continue;
    }
    const m = r - r / Math.SQRT2; // the middle point (on the circle of radius r), both coordinates
    const p2 = 2 * m; // handle into the middle point, on the edge line (zero curvature at the start)
    const p1 = (reach + p2) / 2;
    out.push({ ...at(c, u, v, reach, 0), in: at(c, u, v, reach, 0), out: at(c, u, v, p1, 0) });
    out.push({ ...at(c, u, v, m, m), in: at(c, u, v, p2, 0), out: at(c, u, v, 0, p2) });
    out.push({ ...at(c, u, v, 0, reach), in: at(c, u, v, 0, p1), out: at(c, u, v, 0, reach) });
  }
  return out;
}

export function polygonPoints(n: number, inner?: number): Pt[] {
  const count = inner === undefined ? n : n * 2;
  const pts: Pt[] = [];
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    const r = inner !== undefined && i % 2 ? inner : 1;
    pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  return pts;
}

export const norm = (v: Pt): Pt => {
  const l = Math.hypot(v.x, v.y);
  return l ? { x: v.x / l, y: v.y / l } : { x: 1, y: 0 };
};

/** The control points of a (possibly bent) line as a cubic. */
export function lineCurve(from: Pt, to: Pt, bend = 0): [Pt, Pt, Pt, Pt] {
  const d = { x: to.x - from.x, y: to.y - from.y };
  const n = norm({ x: d.y, y: -d.x });
  const q = { x: (from.x + to.x) / 2 + n.x * bend, y: (from.y + to.y) / 2 + n.y * bend };
  const c1 = { x: from.x + (2 / 3) * (q.x - from.x), y: from.y + (2 / 3) * (q.y - from.y) };
  const c2 = { x: to.x + (2 / 3) * (q.x - to.x), y: to.y + (2 / 3) * (q.y - to.y) };
  return [from, c1, c2, to];
}

/** The bend control point (on the curve's middle) for a handle. */
export function bendPoint(from: Pt, to: Pt, bend = 0): Pt {
  const [p0, c1, c2, p3] = lineCurve(from, to, bend);
  return {
    x: (p0.x + 3 * c1.x + 3 * c2.x + p3.x) / 8,
    y: (p0.y + 3 * c1.y + 3 * c2.y + p3.y) / 8,
  };
}

/** Bend for which the curve's middle passes through `p` (inverse of {@link bendPoint}). */
export function bendThrough(from: Pt, to: Pt, p: Pt): number {
  const d = { x: to.x - from.x, y: to.y - from.y };
  const n = norm({ x: d.y, y: -d.x });
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  // The curve's middle (a quadratic's midpoint) is mid + bend·n / 2.
  return ((p.x - mid.x) * n.x + (p.y - mid.y) * n.y) / 0.5;
}

export function head(
  type: HeadType,
  tip: Pt,
  dir: Pt,
  len: number,
): { d: string; filled: boolean; cut: number } | null {
  const n = { x: -dir.y, y: dir.x };
  const pt = (a: number, b: number): Pt => ({
    x: tip.x + dir.x * a + n.x * b,
    y: tip.y + dir.y * a + n.y * b,
  });
  switch (type) {
    case 'triangle':
      return {
        d: pathData(closedAnchors([pt(0, 0), pt(-len, len * 0.45), pt(-len, -len * 0.45)]), true),
        filled: true,
        cut: len * 0.7,
      };
    case 'open':
      return {
        d: pathData([pt(-len, len * 0.5), pt(0, 0), pt(-len, -len * 0.5)].map(corner)),
        filled: false,
        cut: 0,
      };
    case 'circle': {
      const r = len * 0.3;
      return { d: pathData(ellipseAnchors(tip.x, tip.y, r, r), true), filled: true, cut: r };
    }
    case 'bar':
      return {
        d: pathData([pt(0, len * 0.4), pt(0, -len * 0.4)].map(corner)),
        filled: false,
        cut: 0,
      };
    default:
      return null;
  }
}

/** Geometry of a parametric shape in a w × h box (`strokeWidth` sizes arrowheads). */

// ---- annotation shapes (Phase 5c-2) ----

export type BraceKind = 'curly' | 'square' | 'round';
export type Direction = 'left' | 'right' | 'up' | 'down';

/**
 * Map a point of the canonical brace frame (tip side at x = 0, depth `d` along x, length `l`
 * along y) into a w × h box for a brace pointing `dir`.
 */
function braceMap(dir: Direction, w: number, h: number): (p: Pt) => Pt {
  switch (dir) {
    case 'right':
      return (p) => ({ x: w - p.x, y: p.y });
    case 'up':
      return (p) => ({ x: p.y, y: p.x });
    case 'down':
      return (p) => ({ x: p.y, y: h - p.x });
    default:
      return (p) => ({ x: p.x, y: p.y });
  }
}

/** Depth and length of a brace's frame in a w × h box. */
export function braceFrame(dir: Direction, w: number, h: number): { d: number; l: number } {
  return dir === 'left' || dir === 'right' ? { d: w, l: h } : { d: h, l: w };
}

/** Where the curly tip sits (box coordinates); `tipAt` 0…1 along the length. */
export function braceTip(dir: Direction, w: number, h: number, tipAt = 0.5): Pt {
  const { l } = braceFrame(dir, w, h);
  return braceMap(dir, w, h)({ x: 0, y: l * clampTip(tipAt) });
}

/** `tipAt` for a point (box coordinates), the inverse of {@link braceTip}. */
export function braceTipAt(dir: Direction, w: number, h: number, p: Pt): number {
  const { l } = braceFrame(dir, w, h);
  const along = dir === 'left' || dir === 'right' ? p.y : p.x;
  return clampTip(along / (l || 1));
}

const clampTip = (t: number) => Math.min(0.9, Math.max(0.1, t));

/** An open path for a brace/bracket/parenthesis. */
export function braceAnchors(
  kind: BraceKind,
  dir: Direction,
  w: number,
  h: number,
  tipAt = 0.5,
): Anchor[] {
  const { d, l } = braceFrame(dir, w, h);
  const map = braceMap(dir, w, h);
  const A = (x: number, y: number, inX = x, inY = y, outX = x, outY = y): Anchor => ({
    ...map({ x, y }),
    in: map({ x: inX, y: inY }),
    out: map({ x: outX, y: outY }),
  });
  if (kind === 'square') return [A(d, 0), A(0, 0), A(0, l), A(d, l)];
  if (kind === 'round') {
    // One cubic whose middle reaches x = 0.
    return [A(d, 0, d, 0, -d / 3, l / 3), A(d, l, -d / 3, (2 * l) / 3, d, l)];
  }
  const t = l * clampTip(tipAt);
  const m = d / 2;
  const r = Math.max(0.5, Math.min(m, l / 8, t / 2, (l - t) / 2));
  const k = K;
  const pts: Anchor[] = [
    A(d, 0, d, 0, d - k * (d - m), 0),
    A(m, r, m, r - k * r, m, r),
    A(m, t - r, m, t - r, m, t - r + k * r),
    A(0, t, k * m, t, k * m, t),
    A(m, t + r, m, t + r - k * r, m, t + r),
    A(m, l - r, m, l - r, m, l - r + k * r),
    A(d, l, d - k * (d - m), l, d, l),
  ];
  return pts;
}

/**
 * A rounded box (`radius`) with a pointer tail of base width `tail` to `tip` (box coordinates).
 * No tail when the tip is inside the box.
 */
export function bubbleAnchors(
  w: number,
  h: number,
  radius: number,
  tail: number,
  tip: Pt,
): Anchor[] {
  const rect = roundedRect(w, h, radius, 0);
  if (tip.x >= 0 && tip.x <= w && tip.y >= 0 && tip.y <= h) return rect;
  const dx = (tip.x - w / 2) / (w || 1);
  const dy = (tip.y - h / 2) / (h || 1);
  const edge: Direction =
    Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
  const r = Math.min(radius, maxRadius(w, h));
  const span = edge === 'left' || edge === 'right' ? h : w;
  const half = Math.max(1, Math.min(tail / 2, span / 2 - r - 1));
  const along = edge === 'left' || edge === 'right' ? tip.y : tip.x;
  const c = Math.min(span - r - half, Math.max(r + half, along));
  // The straight edge segment between two handle-less anchors on that edge.
  const onEdge = (p: Pt) =>
    edge === 'up'
      ? Math.abs(p.y) < 1e-6
      : edge === 'down'
        ? Math.abs(p.y - h) < 1e-6
        : edge === 'left'
          ? Math.abs(p.x) < 1e-6
          : Math.abs(p.x - w) < 1e-6;
  const n = rect.length;
  for (let i = 0; i < n; i++) {
    const a = rect[i]!;
    const b = rect[(i + 1) % n]!;
    if (!onEdge(a) || !onEdge(b)) continue;
    const straight = samePt(a.out, a) && samePt(b.in, b);
    if (!straight) continue;
    // Base points in the edge's direction of travel (clockwise).
    const base: [Pt, Pt] =
      edge === 'up'
        ? [
            { x: c - half, y: 0 },
            { x: c + half, y: 0 },
          ]
        : edge === 'right'
          ? [
              { x: w, y: c - half },
              { x: w, y: c + half },
            ]
          : edge === 'down'
            ? [
                { x: c + half, y: h },
                { x: c - half, y: h },
              ]
            : [
                { x: 0, y: c + half },
                { x: 0, y: c - half },
              ];
    return [
      ...rect.slice(0, i + 1),
      corner(base[0]),
      corner(tip),
      corner(base[1]),
      ...rect.slice(i + 1),
    ];
  }
  return rect;
}

const samePt = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/** Deterministic pseudo-random numbers in [0, 1) (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A hand-drawn ring in a w × h box: a slightly irregular loop that starts at the upper left and
 * overshoots its start by about 25°, from `seed` (the same seed gives the same ring).
 */
export function sketchRingAnchors(w: number, h: number, seed: number): Anchor[] {
  const rand = seededRandom(seed);
  const start = -2.3 + rand() * 0.5;
  const total = 2 * Math.PI + (20 + rand() * 12) * (Math.PI / 180);
  const n = 14;
  const wobble = Array.from({ length: n + 1 }, () => (rand() - 0.5) * 0.06);
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const a = start + total * f;
    // Starts a little inside and ends a little outside, so the overshoot doesn't retrace.
    const s = 0.97 + 0.06 * f + wobble[i]!;
    pts.push({ x: w / 2 + (w / 2) * s * Math.cos(a), y: h / 2 + (h / 2) * s * Math.sin(a) });
  }
  return smoothAnchors(pts, false);
}

export type BlockArrowKind = 'single' | 'double' | 'chevron';

/** Head length actually used (clamped to the box). */
export function blockHead(kind: BlockArrowKind, w: number, h: number, headLen?: number): number {
  const want = headLen ?? h * 0.75;
  const max = kind === 'double' ? w * 0.45 : w * 0.9;
  return Math.max(1, Math.min(want, max));
}

/** A block arrow pointing right (rotate the element for other directions). */
export function blockArrowAnchors(
  kind: BlockArrowKind,
  w: number,
  h: number,
  shaft = 0.5,
  headLen?: number,
): Anchor[] {
  const H = blockHead(kind, w, h, headLen);
  const s = Math.min(1, Math.max(0.05, shaft)) * h;
  const top = (h - s) / 2;
  const bottom = (h + s) / 2;
  const pts: Pt[] =
    kind === 'chevron'
      ? [
          { x: 0, y: 0 },
          { x: w - H, y: 0 },
          { x: w, y: h / 2 },
          { x: w - H, y: h },
          { x: 0, y: h },
          { x: Math.min(H, w - H), y: h / 2 },
        ]
      : kind === 'double'
        ? [
            { x: 0, y: h / 2 },
            { x: H, y: 0 },
            { x: H, y: top },
            { x: w - H, y: top },
            { x: w - H, y: 0 },
            { x: w, y: h / 2 },
            { x: w - H, y: h },
            { x: w - H, y: bottom },
            { x: H, y: bottom },
            { x: H, y: h },
          ]
        : [
            { x: 0, y: top },
            { x: w - H, y: top },
            { x: w - H, y: 0 },
            { x: w, y: h / 2 },
            { x: w - H, y: h },
            { x: w - H, y: bottom },
            { x: 0, y: bottom },
          ];
  return closedAnchors(pts);
}

/** The block arrow's parameter handle: head base / shaft edge (box coordinates). */
export function blockHandle(
  kind: BlockArrowKind,
  w: number,
  h: number,
  shaft = 0.5,
  headLen?: number,
): Pt {
  const H = blockHead(kind, w, h, headLen);
  if (kind === 'chevron') return { x: Math.min(H, w - H), y: h / 2 };
  return { x: w - H, y: (h - Math.min(1, Math.max(0.05, shaft)) * h) / 2 };
}

/** The point of a w × h box's outline closest to `p` (null when `p` is inside). */
export function nearestOnBox(w: number, h: number, p: Pt): Pt | null {
  if (p.x > 0 && p.x < w && p.y > 0 && p.y < h) return null;
  return { x: Math.min(w, Math.max(0, p.x)), y: Math.min(h, Math.max(0, p.y)) };
}
