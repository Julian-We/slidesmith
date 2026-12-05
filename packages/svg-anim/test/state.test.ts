import { describe, expect, it } from 'vitest';
import {
  INITIAL,
  NO_LAYER,
  compose,
  runTimings,
  runs,
  sequence,
  toLayer,
  type Resolver,
  type Step,
} from '../src/state';

// Elements are plain strings: a group "cells" with children c1, c2 and a sibling "gut".
const tree: Record<string, string[]> = { root: ['cells', 'gut'], cells: ['c1', 'c2'] };
const parent = (el: string) => Object.keys(tree).find((p) => tree[p]!.includes(el));
const r: Resolver<string> = {
  target: (id) => (id === 'missing' ? null : id),
  children: (el) => tree[el] ?? [],
  siblings: (el) => tree[parent(el) ?? ''] ?? [],
};
const step = (s: Partial<Step>): Step =>
  ({ id: 'a', target: 'cells', trigger: 'click', type: 'appear', ...s }) as Step;

describe('state sequence', () => {
  it('first appear hides initially; moves accumulate; each animates children', () => {
    const steps = [
      step({ id: 'a1', type: 'appear', effect: 'zoom' }),
      step({ id: 'a2', type: 'move', by: [10, -5], each: true }),
      step({ id: 'a3', type: 'move', by: [1, 1], each: true }),
      step({ id: 'a4', target: 'gut', type: 'disappear' }),
      step({ id: 'a5', target: 'missing', type: 'scale', to: 2 }),
    ];
    const seq = sequence(steps, r);
    expect(seq[0]!.get('cells')).toMatchObject({ opacity: 0, pop: 0.3 });
    expect(seq[0]!.get('gut')).toBeUndefined(); // visible until it disappears
    expect(seq[1]!.get('cells')).toMatchObject({ opacity: 1, pop: 1 });
    expect(seq[3]!.get('c2')).toMatchObject({ dx: 11, dy: -4 });
    expect(seq[4]!.get('gut')).toMatchObject({ opacity: 0 });
    expect(seq[5]).toEqual(seq[4]);
  });

  it('highlight: glow with colour; dim others dims the siblings only', () => {
    const seq = sequence(
      [
        step({ id: 'a1', type: 'highlight', color: 'red' }),
        step({ id: 'a2', target: 'c1', type: 'highlight', style: 'dim-others' }),
        step({ id: 'a3', type: 'color', fill: '#123', stroke: 'blue' }),
      ],
      r,
    );
    expect(seq[1]!.get('cells')).toMatchObject({ glow: 1, glowColor: 'red' });
    expect(seq[2]!.get('c2')).toMatchObject({ dim: true });
    expect(seq[2]!.get('c1')?.dim ?? false).toBe(false);
    expect(seq[3]!.get('cells')).toMatchObject({ fill: '#123', stroke: 'blue', glow: 1 });
    expect(INITIAL.opacity).toBe(1);
  });

  it('runs and timings: with-previous starts together, after-previous after the stagger', () => {
    const steps = [
      step({ id: 'a1', duration: 400 }),
      step({ id: 'a2', trigger: 'with-previous', delay: 100, duration: 200 }),
      step({ id: 'a3', trigger: 'after-previous', each: true, stagger: 50, duration: 300 }),
      step({ id: 'a4', trigger: 'after-previous' }),
      step({ id: 'e1', trigger: 'entry' }),
    ];
    const rs = runs(steps);
    expect(rs.map((x) => [x.trigger, x.start, x.steps.length])).toEqual([
      ['click', 0, 4],
      ['entry', 4, 1],
    ]);
    // Consecutive entry steps form one run, each timed from the slide entry.
    const entry = runs([
      step({ id: 'e1', trigger: 'entry', delay: 100 }),
      step({ id: 'e2', trigger: 'entry', delay: 300 }),
      step({ id: 'c1' }),
    ]);
    expect(entry.map((x) => x.steps.map((s) => s.id))).toEqual([['e1', 'e2'], ['c1']]);
    expect(runTimings(entry[0]!, () => 1).map((x) => x.start)).toEqual([100, 300]);
    const t = runTimings(rs[0]!, (s) => (s.each ? 2 : 1));
    expect(t.map((x) => x.start)).toEqual([0, 100, 300, 650]);
    expect(t[3]!.duration).toBe(600);
    expect(t[0]!.easing).toBe('ease-in-out');
  });
});

describe('Phase 5b states', () => {
  it('path steps add the resolver change from the current state; loops change nothing', () => {
    const withPath: Resolver<string> = {
      ...r,
      pathDelta: (_s, _el, from) => ({ dx: 100 - from.dx, dy: 0, rotate: 90 }),
    };
    const seq = sequence(
      [
        step({ id: 'a1', type: 'move', by: [30, 0] }),
        step({ id: 'a2', type: 'path', path: 'p', snap: true }),
        step({ id: 'a3', type: 'loop', loop: 'pulse' }),
      ],
      withPath,
    );
    expect(seq[2]!.get('cells')).toMatchObject({ dx: 100, dy: 0, rotate: 90 });
    expect(seq[3]).toEqual(seq[2]);
  });

  it('compose puts step states on a layer state; toLayer bakes one back', () => {
    const layer = { ...NO_LAYER, dx: 5, scale: 2, opacity: 0.5, fill: 'red', stroke: 'navy' };
    const s = compose(layer, { ...INITIAL, dx: 1, scale: 1.5, opacity: 0.5 });
    expect(s).toMatchObject({ dx: 6, scale: 3, opacity: 0.25, fill: 'red', stroke: 'navy' });
    expect(compose(layer, { ...INITIAL, fill: 'blue' }).fill).toBe('blue');
    expect(compose(layer, { ...INITIAL, stroke: 'lime' }).stroke).toBe('lime');
    expect(toLayer(s).stroke).toBe('navy');
    expect(toLayer({ ...s, pop: 0.5, dim: true })).toMatchObject({ scale: 1.5, opacity: 0.0625 });
  });
});
