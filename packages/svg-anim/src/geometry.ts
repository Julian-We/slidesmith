/**
 * Geometry in the correct SVG coordinate systems.
 *
 * Design-tool SVGs nest transforms (Affinity adds an outer `matrix(...)` group, inner groups add
 * more). All calculations use `getCTM()`, which maps an element's user space up to its nearest
 * SVG viewport, so the results do not depend on how reveal.js scales the slide (CSS transform or
 * zoom). `getScreenCTM()` would mix in that scaling and is deliberately not used.
 */
import {
  IDENTITY,
  applyToPoint,
  fromDomMatrix,
  invert,
  multiply,
  toCss,
  translate,
  type Matrix,
  type Point,
} from './matrix';

/** The element's own `transform` attribute as a single matrix (identity if none). */
export function baseTransform(el: SVGGraphicsElement): Matrix {
  const consolidated = el.transform.baseVal.consolidate();
  return consolidated ? fromDomMatrix(consolidated.matrix) : { ...IDENTITY };
}

/**
 * The coordinate system the element's `transform` attribute is expressed in: its parent's user
 * space, mapped to the viewport. For a direct child of the root `<svg>` this is the root's CTM.
 */
export function parentCtm(el: SVGGraphicsElement): Matrix {
  const parent = el.parentNode;
  if (parent && (parent as Element).localName === 'svg') {
    // Browsers disagree on what an <svg>'s own getCTM() includes (Firefox leaves out its
    // viewBox), so measure the parent's user space with a temporary child instead.
    const probe = el.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
    parent.appendChild(probe);
    const ctm = (probe as SVGGElement).getCTM();
    probe.remove();
    if (ctm) return fromDomMatrix(ctm);
  }
  if (parent && 'getCTM' in parent) {
    const ctm = (parent as SVGGraphicsElement).getCTM();
    if (ctm) return fromDomMatrix(ctm);
  }
  return { ...IDENTITY };
}

/** Matrix mapping points from `from`'s user space into `to`'s parent space. */
export function mapIntoParentOf(from: SVGGraphicsElement, to: SVGGraphicsElement): Matrix {
  const fromCtm = from.getCTM();
  if (!fromCtm) throw new Error('Element is not rendered (no CTM)');
  return multiply(invert(parentCtm(to)), fromDomMatrix(fromCtm));
}

/** Bounding-box centre of `el` in its parent's user space (its own transform applied). */
export function centerInParent(el: SVGGraphicsElement): Point {
  const box = el.getBBox(); // in el's own user space, before its transform attribute
  return applyToPoint(baseTransform(el), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

/**
 * Sample `path` evenly by length and return the points in `target`'s parent space, which is the
 * space a CSS transform on `target` operates in.
 */
export function samplePathForTarget(
  path: SVGGeometryElement,
  target: SVGGraphicsElement,
  samples: number,
): Point[] {
  const toParent = mapIntoParentOf(path, target);
  const length = path.getTotalLength();
  const points: Point[] = [];
  for (let i = 0; i < samples; i++) {
    const p = path.getPointAtLength((length * i) / (samples - 1));
    points.push(applyToPoint(toParent, { x: p.x, y: p.y }));
  }
  return points;
}

/**
 * Web Animations keyframes that move `target`'s bounding-box centre along `path`.
 *
 * Each keyframe is `translate(delta) · base`. The target's original transform is kept: a CSS
 * transform replaces the SVG `transform` attribute, so it must be folded in explicitly.
 * Apply them together with `transform-box: view-box; transform-origin: 0 0`
 * (see {@link motionStyle}).
 */
export function motionPathKeyframes(
  target: SVGGraphicsElement,
  path: SVGGeometryElement,
  samples = 60,
): Keyframe[] {
  const base = baseTransform(target);
  const start = centerInParent(target);
  return samplePathForTarget(path, target, samples).map((p, i) => ({
    offset: i / (samples - 1),
    transform: toCss(multiply(translate(p.x - start.x, p.y - start.y), base)),
  }));
}

/** Inline styles that make CSS transforms on SVG elements match SVG `transform` semantics. */
export const motionStyle = {
  transformBox: 'view-box',
  transformOrigin: '0 0',
} as const;
