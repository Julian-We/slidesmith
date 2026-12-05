import { describe, expect, it } from 'vitest';
import {
  imagejScale,
  setShapeStyle,
  anchorBounds,
  braceAnchors,
  braceTip,
  braceTipAt,
  bubbleAnchors,
  canConvertToPath,
  convertToPath,
  convertUnit,
  createFromPreset,
  createHighlightShape,
  duplicateElement,
  duplicateSlide,
  findCalibratedUnder,
  findEditableBlocks,
  fitFreehand,
  getSlideAt,
  linkScaleBar,
  niceValue,
  parsePath,
  pruneShapeText,
  readScale,
  readShape,
  renderShape,
  serializeDeck,
  setBox,
  setScale,
  setShapeParams,
  shapeGroup,
  shapeSvg,
  shapeText,
  sketchRingAnchors,
  syncScaleBars,
  ensureShapeText,
  writeStyleProps,
  LEADER_ATTR,
  SCALE_LABEL_ATTR,
} from '../src';
import { deck, parse } from './helpers';

function setup() {
  const doc = deck('<section></section><section></section>');
  return { doc, section: getSlideAt(doc, [0])! };
}

const body = (el: Element) =>
  shapeGroup(el)!.querySelector(':scope > path:not([data-ss-head]):not([data-ss-leader])')!;
const parsed = (el: Element) => parsePath(body(el).getAttribute('d')!)!;
const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;
const styleNum = (el: Element, prop: string) =>
  Number(new RegExp(`${prop}:\\s*(-?[\\d.]+)px`).exec(el.getAttribute('style')!)![1]);

describe('annotation geometry', () => {
  it('braces point where asked and keep their tip position', () => {
    for (const dir of ['left', 'right', 'up', 'down'] as const) {
      const w = dir === 'left' || dir === 'right' ? 40 : 300;
      const h = dir === 'left' || dir === 'right' ? 300 : 40;
      const a = braceAnchors('curly', dir, w, h, 0.3);
      const b = anchorBounds(a);
      expect(near(b.x, 0) && near(b.y, 0) && near(b.w, w) && near(b.h, h)).toBe(true);
      const tip = braceTip(dir, w, h, 0.3);
      expect(a.some((p) => near(p.x, tip.x, 0.01) && near(p.y, tip.y, 0.01))).toBe(true);
      expect(braceTipAt(dir, w, h, tip)).toBeCloseTo(0.3);
    }
    expect(braceTip('left', 40, 300, 0.3)).toEqual({ x: 0, y: 90 });
    expect(braceAnchors('square', 'left', 40, 300, 0.5)).toHaveLength(4);
  });

  it('a bubble tail leaves from the edge facing its tip', () => {
    const below = bubbleAnchors(200, 100, 20, 40, { x: 50, y: 180 });
    expect(below.some((p) => p.x === 50 && p.y === 180)).toBe(true);
    // The tail base sits on the bottom edge.
    const i = below.findIndex((p) => p.x === 50 && p.y === 180);
    expect(below[i - 1]!.y).toBe(100);
    expect(below[i + 1]!.y).toBe(100);
    const right = bubbleAnchors(200, 100, 20, 40, { x: 320, y: 50 });
    const j = right.findIndex((p) => p.x === 320);
    expect(right[j - 1]!.x).toBe(200);
    // Tip inside: no tail.
    expect(bubbleAnchors(200, 100, 20, 40, { x: 50, y: 50 })).toHaveLength(8);
  });

  it('hand-drawn rings are deterministic for a seed and overshoot their start', () => {
    const a = sketchRingAnchors(300, 200, 42);
    expect(sketchRingAnchors(300, 200, 42)).toEqual(a);
    expect(sketchRingAnchors(300, 200, 43)).not.toEqual(a);
    const b = anchorBounds(a);
    expect(b.w).toBeGreaterThan(280);
    expect(b.w).toBeLessThan(340);
  });
});

describe('annotation shapes', () => {
  it('create and render every annotation preset inside its box', () => {
    const { doc } = setup();
    const box = { left: 100, top: 100, width: 300, height: 120 };
    for (const id of [
      'brace',
      'bracket',
      'bubble',
      'ring',
      'sketch-ring',
      'block-arrow',
      'double-arrow',
      'chevron',
    ] as const) {
      const el = createFromPreset(doc, id, box, 'svg1');
      const b = anchorBounds(parsed(el).anchors);
      expect(b.x).toBeGreaterThanOrEqual(-12);
      expect(b.x + b.w).toBeLessThanOrEqual(300 + 12);
      if (id === 'bubble') expect(b.y + b.h).toBeGreaterThan(120); // the tail
    }
    const brace = createFromPreset(doc, 'brace', box, 'svg1');
    expect(readShape(brace)).toMatchObject({ type: 'brace', kind: 'curly', dir: 'down' });
    expect(shapeGroup(brace)!.getAttribute('style')).toContain('fill: none');
    const ring = createFromPreset(doc, 'sketch-ring', box, 'svg1');
    expect(readShape(ring)!.seed).toBeGreaterThan(0);
    expect(parsed(ring).closed).toBe(false);
    const arrow = createFromPreset(doc, 'block-arrow', box, 'svg1');
    expect(readShape(arrow)!.headLen).toBe(108);
  });

  it('block arrows keep their head length when resized', () => {
    const { doc } = setup();
    const el = createFromPreset(
      doc,
      'block-arrow',
      { left: 0, top: 0, width: 300, height: 100 },
      's',
    );
    setBox(el, { left: 0, top: 0, width: 600, height: 100 });
    const xs = parsed(el).anchors.map((p) => p.x);
    expect(xs).toContain(600 - 90);
  });

  it('label callouts: leader from the nearest edge to the target, marker, frame, text', () => {
    const { doc, section } = setup();
    const el = createFromPreset(
      doc,
      'label',
      { left: 500, top: 300, width: 200, height: 60 },
      's',
      {
        from: { x: 400, y: 330 },
        to: { x: 600, y: 330 },
      },
    );
    section.append(el);
    expect(readShape(el)!.target).toEqual([-100, 30]);
    const leader = shapeGroup(el)!.querySelector(`[${LEADER_ATTR}]`)!;
    const l = parsePath(leader.getAttribute('d')!)!.anchors;
    expect(l[0]).toMatchObject({ x: 0, y: 30 }); // left edge
    expect(l[1]!.x).toBeLessThan(-95); // ends at the dot
    expect(shapeGroup(el)!.querySelectorAll('[data-ss-head="fill"]')).toHaveLength(1);
    expect(body(el).getAttribute('d')).toBe('');
    setShapeParams(el, { frame: 'filled' });
    expect(body(el).getAttribute('style')).toContain('var(--r-background-color');
    setShapeParams(el, { frame: 'none' });
    expect(body(el).getAttribute('style') ?? '').not.toContain('fill');
    // Text is always there (with a placeholder) and is not pruned when empty.
    const text = shapeText(el)!;
    expect(text.getAttribute('data-placeholder')).toBe('Label');
    expect(findEditableBlocks(section)).toContain(text);
    pruneShapeText(el);
    expect(shapeText(el)).not.toBeNull();
    // Resizing keeps an outside target at its distance from the edge.
    setBox(el, { left: 500, top: 300, width: 300, height: 80 });
    expect(readShape(el)!.target).toEqual([-100, 40]);
  });

  it('brace text sits outside, next to the tip, and follows direction changes', () => {
    const { doc } = setup();
    const el = createFromPreset(doc, 'brace', { left: 0, top: 0, width: 40, height: 300 }, 's');
    const text = ensureShapeText(el);
    expect(text.getAttribute('style')).toContain('right: 100%');
    expect(text.getAttribute('style')).toContain('top: 50%');
    setShapeParams(el, { dir: 'right', tipAt: 0.25 });
    expect(text.getAttribute('style')).toContain('left: 100%');
    expect(text.getAttribute('style')).toContain('top: 25%');
    expect(text.getAttribute('style')).not.toContain('right: 100%');
    expect(text.getAttribute('style')).not.toContain('inset');
  });

  it('highlighter strokes are wide, translucent and multiply', () => {
    const { doc } = setup();
    const el = createHighlightShape(
      doc,
      fitFreehand([
        { x: 100, y: 100 },
        { x: 300, y: 104 },
      ]),
      's',
    );
    expect(readShape(el)!.type).toBe('highlight');
    expect(shapeSvg(el)!.getAttribute('style')).toContain('mix-blend-mode: multiply');
    expect(shapeGroup(el)!.getAttribute('style')).toMatch(/stroke-width: 28.*opacity: 0.45/);
    expect(styleNum(el, 'left')).toBe(86);
    const before = parsed(el).anchors[1]!.x;
    setBox(el, { left: 86, top: 86, width: (300 - 100 + 28) * 2, height: 32 });
    expect(parsed(el).anchors[1]!.x).toBeGreaterThan(before * 1.5);
    expect(canConvertToPath(readShape(el)!)).toBe(false);
  });

  it('open generated shapes convert to open paths', () => {
    const { doc } = setup();
    const el = createFromPreset(doc, 'brace', { left: 0, top: 0, width: 40, height: 300 }, 's');
    const d = body(el).getAttribute('d');
    expect(convertToPath(el)).toBe(true);
    expect(readShape(el)).toMatchObject({ type: 'path', closed: false });
    renderShape(el);
    expect(body(el).getAttribute('d')).toBe(d);
  });
});

describe('scale bars', () => {
  function calibrated() {
    const { doc, section } = setup();
    const img = doc.createElement('img');
    img.setAttribute('src', 'assets/cells.png');
    img.setAttribute(
      'style',
      'position: absolute; left: 100px; top: 100px; width: 800px; height: 600px',
    );
    section.append(img);
    // 400 canvas px measured as 100 µm → the whole 800 px box is 200 µm wide.
    setScale(img, 'µm', 200);
    return { doc, section, img };
  }

  it('converts metric units and rounds to nice values', () => {
    expect(convertUnit(1, 'mm', 'µm')).toBeCloseTo(1000);
    expect(convertUnit(5, 'µm', 'um')).toBeCloseTo(5);
    expect(convertUnit(1, 'px', 'µm')).toBeNull();
    expect(convertUnit(3, 'px', 'px')).toBe(3);
    expect([0.13, 1.4, 1.6, 3.4, 3.6, 7.6, 120].map(niceValue)).toEqual([0.1, 1, 2, 2, 5, 10, 100]);
  });

  it('a bar drawn on a calibrated image links to it and follows resizes and values', () => {
    const { doc, section, img } = calibrated();
    expect(readScale(img)).toEqual({ key: 's1', unit: 'µm', width: 200 });
    const box = { left: 600, top: 600, width: 180, height: 8 };
    expect(findCalibratedUnder(section, box)).toBe(img);
    const bar = createFromPreset(doc, 'scalebar', box, 's');
    section.append(bar);
    expect(linkScaleBar(bar, img)).toBe(true);
    // 180 px × 0.25 µm/px = 45 µm → 50 µm → 200 px.
    expect(readShape(bar)).toMatchObject({ ref: 's1', value: 50, unit: 'µm' });
    expect(styleNum(bar, 'width')).toBe(200);
    expect(bar.querySelector(`[${SCALE_LABEL_ATTR}]`)!.textContent).toBe('50 µm');
    // Image twice as wide → the same 50 µm is twice as long.
    setBox(img, { left: 100, top: 100, width: 1600, height: 1200 });
    syncScaleBars(section);
    expect(styleNum(bar, 'width')).toBe(400);
    // Another unit.
    setShapeParams(bar, { value: 0.02, unit: 'mm' });
    syncScaleBars(section);
    expect(styleNum(bar, 'width')).toBe(160);
    expect(bar.querySelector(`[${SCALE_LABEL_ATTR}]`)!.textContent).toBe('0.02 mm');
    // Resized by the user: a nice value from the new length.
    writeStyleProps(bar, { width: '700px' });
    syncScaleBars(section, [bar]);
    // 700 px × 0.125 µm/px = 87.5 µm = 0.0875 mm → 0.1 mm → 800 px.
    expect(readShape(bar)!.value).toBe(0.1);
    expect(styleNum(bar, 'width')).toBe(800);
    // Label above / hidden.
    setShapeParams(bar, { labelPos: 'above' });
    expect(bar.querySelector(`[${SCALE_LABEL_ATTR}]`)!.getAttribute('style')).toContain(
      'bottom: 100%',
    );
    setShapeParams(bar, { labelPos: 'none' });
    expect(bar.querySelector(`[${SCALE_LABEL_ATTR}]`)).toBeNull();
  });

  it('the label has the colour of the bar', () => {
    const { doc, section } = setup();
    const bar = createFromPreset(doc, 'scalebar', { left: 0, top: 0, width: 200, height: 8 }, 's');
    section.append(bar);
    const label = () => bar.querySelector(`[${SCALE_LABEL_ATTR}]`)!.getAttribute('style') ?? '';
    expect(label()).toContain('color: var(--r-main-color');
    setShapeStyle([bar], { fill: '#d55e00' });
    expect(label()).toContain('color: #d55e00');
    setShapeStyle([bar], { fill: null });
    expect(label()).toContain('color: var(--r-main-color');
  });

  it('reads ImageJ calibration from TIFF metadata', () => {
    const desc = 'ImageJ=1.54p\nunit=micron\nfinterval=0.0011\n';
    expect(imagejScale(desc, 9.709, 200)).toEqual({ unit: 'µm', width: 200 / 9.709 });
    expect(imagejScale('ImageJ=1.53\nunit=\\u00B5m\n', 2, 100)).toEqual({ unit: 'µm', width: 50 });
    expect(imagejScale('ImageJ=1.53\nunit=mm\n', 4, 100)).toEqual({ unit: 'mm', width: 25 });
    expect(imagejScale('ImageJ=1.53\nunit=pixel\n', 1, 100)).toBeNull();
    expect(imagejScale('ImageJ=1.53\n', 1, 100)).toBeNull();
    expect(imagejScale('Created by a camera', 72, 100)).toBeNull();
    expect(imagejScale(undefined, 72, 100)).toBeNull();
  });

  it('copies: a duplicated image gets a new key, a copied slide keeps the link', () => {
    const { doc, section, img } = calibrated();
    const bar = createFromPreset(
      doc,
      'scalebar',
      { left: 600, top: 600, width: 180, height: 8 },
      's',
    );
    section.append(bar);
    linkScaleBar(bar, img);
    const copy = duplicateElement(img);
    expect(readScale(copy)!.key).toBe('s2');
    expect(readShape(bar)!.ref).toBe('s1');
    duplicateSlide(doc, [0]);
    const next = getSlideAt(doc, [1])!;
    const img2 = next.querySelector('img')!;
    setBox(img2, { left: 100, top: 100, width: 400, height: 300 });
    syncScaleBars(next);
    expect(styleNum(next.querySelector('[data-ss-shape]')!, 'width')).toBe(100);
    expect(styleNum(bar, 'width')).toBe(200); // the original slide is unchanged
  });

  it('round-trips calibration and bars', () => {
    const { doc, section, img } = calibrated();
    const bar = createFromPreset(
      doc,
      'scalebar',
      { left: 600, top: 600, width: 180, height: 8 },
      's',
    );
    section.append(bar);
    linkScaleBar(bar, img);
    const again = parse(serializeDeck(doc));
    const s = getSlideAt(again, [0])!;
    expect(readScale(s.querySelector('img')!)).toEqual(readScale(img));
    expect(readShape(s.querySelector('[data-ss-shape]')!)).toEqual(readShape(bar));
  });
});
