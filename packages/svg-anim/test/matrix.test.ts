import { describe, expect, it } from 'vitest';
import {
  IDENTITY,
  applyToPoint,
  invert,
  multiply,
  rotate,
  scale,
  toCss,
  translate,
  type Matrix,
} from '../src/matrix';

const close = (m: Matrix, expected: Matrix) => {
  for (const k of ['a', 'b', 'c', 'd', 'e', 'f'] as const) expect(m[k]).toBeCloseTo(expected[k], 9);
};

// The two transforms from embryo.svg: the outer Affinity translate and the inner 0.512 scale.
const outer: Matrix = { a: 1, b: 0, c: 0, d: 1, e: -322.410486, f: -950.464346 };
const inner: Matrix = { a: 0.512195, b: 0, c: 0, d: 0.512195, e: 245.073171, f: 709.658537 };

describe('matrix', () => {
  it('multiplies in SVG order (right-hand matrix applies first)', () => {
    const p = applyToPoint(multiply(translate(10, 0), scale(2)), { x: 1, y: 1 });
    expect(p).toEqual({ x: 12, y: 2 });
  });

  it('inverts nested Affinity transforms', () => {
    const chain = multiply(outer, inner);
    close(multiply(chain, invert(chain)), IDENTITY);
    const p = { x: 486, y: 1463 };
    const back = applyToPoint(invert(chain), applyToPoint(chain, p));
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });

  it('maps the small embryo circle centre through both transforms', () => {
    const p = applyToPoint(multiply(outer, inner), { x: 486, y: 1463 });
    expect(p.x).toBeCloseTo(486 * 0.512195 + 245.073171 - 322.410486, 6);
    expect(p.y).toBeCloseTo(1463 * 0.512195 + 709.658537 - 950.464346, 6);
  });

  it('rotates counter-clockwise in math terms (clockwise on screen, y down)', () => {
    const p = applyToPoint(rotate(90), { x: 1, y: 0 });
    expect(p.x).toBeCloseTo(0, 12);
    expect(p.y).toBeCloseTo(1, 12);
  });

  it('rejects singular matrices', () => {
    expect(() => invert(scale(0))).toThrow();
  });

  it('formats CSS matrix values', () => {
    expect(toCss(outer)).toBe('matrix(1, 0, 0, 1, -322.410486, -950.464346)');
  });
});
