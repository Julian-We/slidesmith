import { describe, expect, it } from 'vitest';
import {
  anchorBounds,
  bendPoint,
  bendThrough,
  convertToPath,
  createFromPreset,
  createPathShape,
  duplicateElement,
  ensureShapeText,
  findEditableBlocks,
  fitFreehand,
  getSlideAt,
  lineEndsOnCanvas,
  parsePath,
  pathData,
  pruneShapeText,
  readShape,
  readShapeStyle,
  readShapeTextStyle,
  renderShape,
  serializeDeck,
  setAutoAnimateFromPrevious,
  setBox,
  setLineEnds,
  setShapeParams,
  setShapeStyle,
  setShapeTextStyle,
  shapeGroup,
  shapeSvg,
  simplify,
  writeLayerState,
  corner,
  NO_LAYER,
  THEME_COLOURS,
} from '../src';
import { deck, parse } from './helpers';

function setup() {
  const doc = deck('<section></section><section></section>');
  const section = getSlideAt(doc, [0])!;
  return { doc, section };
}

const body = (el: Element) => shapeGroup(el)!.querySelector('path:not([data-ss-head])')!;
const bounds = (el: Element) => anchorBounds(parsePath(body(el).getAttribute('d')!)!.anchors);
const near = (a: number, b: number, tol = 0.6) => Math.abs(a - b) <= tol;

describe('path data', () => {
  it('round-trips closed paths with curved closing segments', () => {
    const anchors = [
      { x: 0, y: 0, in: { x: -5, y: 5 }, out: { x: 5, y: -5 } },
      corner({ x: 50, y: 0 }),
      corner({ x: 50, y: 50 }),
    ];
    const d = pathData(anchors, true);
    expect(d).toMatch(/Z$/);
    const back = parsePath(d)!;
    expect(back.closed).toBe(true);
    expect(back.anchors).toHaveLength(3);
    expect(back.anchors[0]!.in).toEqual({ x: -5, y: 5 });
    expect(pathData(back.anchors, true)).toBe(d);
    expect(parsePath('M 0 0 L 10 10 Z L 5 5')).toBeNull();
  });

  it('simplifies and smooths freehand strokes', () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ x: i * 2, y: i < 25 ? 0 : (i - 25) * 2 }));
    expect(simplify(pts, 1)).toHaveLength(3);
    const anchors = fitFreehand(pts);
    expect(anchors).toHaveLength(3);
    expect(anchors[0]!.in).toEqual({ x: 0, y: 0 }); // open ends have no outer handle
    expect(anchors[1]!.out.x).toBeGreaterThan(anchors[1]!.x);
  });
});

describe('shapes', () => {
  it('creates a shape that fills its box, with theme colours and a prefixed group', () => {
    const { doc } = setup();
    const el = createFromPreset(
      doc,
      'rounded',
      { left: 100, top: 50, width: 400, height: 200 },
      'svg3',
    );
    expect(readShape(el)).toEqual({ v: 1, type: 'rect', radius: 24 });
    expect(shapeSvg(el)!.getAttribute('viewBox')).toBe('0 0 400 200');
    expect(shapeGroup(el)!.id).toBe('svg3-shape');
    expect(readShapeStyle(el).fill).toBe(THEME_COLOURS[2].value);
    expect(shapeGroup(el)!.getAttribute('style')).toContain('var(--r-link-color, #2a76dd)');
    const b = bounds(el);
    expect([b.x, b.y, b.w, b.h]).toEqual([0, 0, 400, 200]);
  });

  it('keeps radius and stroke width when resized (parametric)', () => {
    const { doc } = setup();
    const el = createFromPreset(
      doc,
      'rounded',
      { left: 0, top: 0, width: 400, height: 200 },
      'svg1',
    );
    setShapeStyle([el], { stroke: '#000000', strokeWidth: 6 });
    setBox(el, { left: 0, top: 0, width: 800, height: 100 });
    expect(shapeSvg(el)!.getAttribute('viewBox')).toBe('0 0 800 100');
    const a = parsePath(body(el).getAttribute('d')!)!.anchors;
    // First anchor = start of the top edge after the top-left corner: x = radius.
    expect(a.some((p) => near(p.x, 24) && near(p.y, 0))).toBe(true);
    expect(a.some((p) => near(p.x, 776) && near(p.y, 0))).toBe(true);
    expect(readShapeStyle(el).strokeWidth).toBe(6);
    // The radius is clamped to half the shorter side.
    setShapeParams(el, { radius: 500 });
    const c = parsePath(body(el).getAttribute('d')!)!.anchors;
    expect(c.some((p) => near(p.x, 50) && near(p.y, 0))).toBe(true);
  });

  it('generates polygons, stars, ellipses, triangles and squircles inside the box', () => {
    const { doc } = setup();
    const box = { left: 0, top: 0, width: 300, height: 200 };
    for (const id of ['ellipse', 'triangle', 'polygon', 'star', 'squircle'] as const) {
      const el = createFromPreset(doc, id, box, 'svg1');
      const parsed = parsePath(body(el).getAttribute('d')!)!;
      expect(parsed.closed).toBe(true);
      const b = bounds(el);
      expect(near(b.x, 0, 1) && near(b.y, 0, 1)).toBe(true);
      expect(near(b.w, 300, 1) && near(b.h, 200, 1)).toBe(true);
      if (id === 'polygon') expect(parsed.anchors).toHaveLength(6);
      if (id === 'star') expect(parsed.anchors).toHaveLength(10);
    }
    const squircle = createFromPreset(doc, 'squircle', box, 'svg1');
    expect(readShape(squircle)!.radius).toBe(44);
  });

  it('draws arrows with heads along the curve and keeps them on resize', () => {
    const { doc } = setup();
    const el = createFromPreset(
      doc,
      'curved-arrow',
      { left: 0, top: 0, width: 0, height: 0 },
      'svg1',
      {
        from: { x: 100, y: 300 },
        to: { x: 500, y: 300 },
      },
    );
    const p = readShape(el)!;
    expect(p.type).toBe('line');
    expect(p.bend).toBeCloseTo(-100);
    const ends = lineEndsOnCanvas(el)!;
    expect(ends.from).toEqual({ x: 100, y: 300 });
    expect(ends.to).toEqual({ x: 500, y: 300 });
    const heads = shapeGroup(el)!.querySelectorAll('[data-ss-head="fill"]');
    expect(heads).toHaveLength(1);
    expect(heads[0]!.getAttribute('style')).toContain(THEME_COLOURS[0].value);
    // The line is shortened under the head (it ends before x = 500 − box left).
    const line = parsePath(body(el).getAttribute('d')!)!.anchors;
    const left = Number(/left: (-?\d+)px/.exec(el.getAttribute('style')!)![1]);
    expect(line.at(-1)!.x + left).toBeLessThan(500);
    // The bend handle round-trips.
    const mid = bendPoint(ends.from, ends.to, ends.bend);
    expect(bendThrough(ends.from, ends.to, mid)).toBeCloseTo(ends.bend);
    // Moving an end point recomputes the box; heads follow the stroke colour.
    setLineEnds(el, { x: 100, y: 300 }, { x: 300, y: 500 }, 0);
    expect(lineEndsOnCanvas(el)!.to).toEqual({ x: 300, y: 500 });
    setShapeStyle([el], { stroke: '#d55e00' });
    expect(shapeGroup(el)!.querySelector('[data-ss-head]')!.getAttribute('style')).toContain(
      '#d55e00',
    );
    setShapeParams(el, { start: 'bar', end: 'open' });
    expect(shapeGroup(el)!.querySelectorAll('[data-ss-head="stroke"]')).toHaveLength(2);
  });

  it('scales paths and converts shapes to paths', () => {
    const { doc } = setup();
    const anchors = fitFreehand([
      { x: 100, y: 100 },
      { x: 150, y: 140 },
      { x: 200, y: 100 },
    ]);
    const el = createPathShape(doc, anchors, false, 'svg2');
    expect(readShape(el)).toEqual({ v: 1, type: 'path', closed: false });
    const before = bounds(el);
    setBox(el, { left: 0, top: 0, width: Math.round(before.w * 2), height: Math.round(before.h) });
    expect(near(bounds(el).w, before.w * 2, 1)).toBe(true);
    const star = createFromPreset(
      doc,
      'star',
      { left: 0, top: 0, width: 100, height: 100 },
      'svg3',
    );
    const d = body(star).getAttribute('d');
    expect(convertToPath(star)).toBe(true);
    expect(readShape(star)!.type).toBe('path');
    renderShape(star);
    expect(body(star).getAttribute('d')).toBe(d);
  });

  it('dash patterns scale with the stroke width', () => {
    const { doc } = setup();
    const el = createFromPreset(doc, 'line', { left: 0, top: 0, width: 300, height: 10 }, 'svg1');
    setShapeStyle([el], { dash: 'dashed' });
    expect(shapeGroup(el)!.getAttribute('style')).toContain('stroke-dasharray: 12 8');
    setShapeStyle([el], { strokeWidth: 2 });
    expect(shapeGroup(el)!.getAttribute('style')).toContain('stroke-dasharray: 6 4');
    expect(readShape(el)!.dash).toBe('dashed');
    setShapeStyle([el], { dash: 'solid' });
    expect(shapeGroup(el)!.getAttribute('style')).not.toContain('dasharray');
  });

  it('text inside shapes is an editable block; empty text is removed', () => {
    const { doc, section } = setup();
    const el = createFromPreset(doc, 'rect', { left: 0, top: 0, width: 300, height: 100 }, 'svg1');
    section.append(el);
    const text = ensureShapeText(el);
    expect(findEditableBlocks(section)).toEqual([text]);
    setShapeTextStyle(el, { h: 'left', v: 'bottom' });
    expect(readShapeTextStyle(el)).toMatchObject({ h: 'left', v: 'bottom' });
    pruneShapeText(el);
    expect(el.querySelector('[data-ss-shape-text]')).toBeNull();
  });

  it('filled arrowheads take the stroke colour of a layer state', () => {
    const { doc } = setup();
    const el = createFromPreset(doc, 'arrow', { left: 0, top: 0, width: 300, height: 40 }, 'svg1');
    const g = shapeGroup(el)!;
    const headBefore = g.querySelector('[data-ss-head]')!.getAttribute('style');
    writeLayerState(g, { ...NO_LAYER, stroke: '#ff0000', fill: '#00ff00' }, '');
    const headEl = g.querySelector('[data-ss-head]')!;
    expect(headEl.getAttribute('style')).toContain('fill: #ff0000');
    expect(headEl.getAttribute('style')).not.toContain('stroke: #ff0000');
    writeLayerState(g, { ...NO_LAYER }, '');
    expect(headEl.getAttribute('style')).toBe(headBefore);
    // Re-rendered heads (resize, new head type) keep the layer colour and restore it later.
    writeLayerState(g, { ...NO_LAYER, stroke: '#ff0000' }, '');
    setShapeParams(el, { start: 'open' });
    const heads = Array.from(g.querySelectorAll('[data-ss-head]'));
    expect(heads.map((h) => h.getAttribute('style'))).toEqual([
      expect.stringContaining('fill: #ff0000'),
      expect.stringContaining('stroke: #ff0000'),
    ]);
    writeLayerState(g, { ...NO_LAYER }, '');
    expect(g.querySelector('[data-ss-head="fill"]')!.getAttribute('style')).toBe(headBefore);
    expect(g.querySelector('[data-ss-head="stroke"]')!.getAttribute('style')).not.toContain(
      '#ff0000',
    );
  });

  it('duplicates get new prefixes; slide copies pair shapes for auto-animate; saves round-trip', () => {
    const { doc, section } = setup();
    const el = createFromPreset(
      doc,
      'ellipse',
      { left: 0, top: 0, width: 100, height: 100 },
      'svg1',
    );
    section.append(el);
    const copy = duplicateElement(el);
    expect(shapeSvg(copy)!.getAttribute('data-ss-svg')).toBe('svg2');
    expect(shapeGroup(copy)!.id).toBe('svg2-shape');
    const next = getSlideAt(doc, [1])!;
    next.append(el.cloneNode(true));
    setAutoAnimateFromPrevious(next, true);
    const pair = el.getAttribute('data-id');
    expect(pair).toMatch(/^ss-aa-/);
    expect(next.querySelector('[data-ss-shape]')!.getAttribute('data-id')).toBe(pair);
    const again = parse(serializeDeck(doc));
    const shape = getSlideAt(again, [0])!.querySelector('[data-ss-shape]')!;
    expect(readShape(shape)).toEqual(readShape(el));
    expect(shapeGroup(shape)!.getAttribute('style')).toBe(shapeGroup(el)!.getAttribute('style'));
  });
});
