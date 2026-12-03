import { describe, expect, it } from 'vitest';
import {
  deleteSlide,
  dropTarget,
  duplicateSlide,
  getSlidesContainer,
  insertSlideAfter,
  insertVerticalBelow,
  keyboardMoveTarget,
  listSlides,
  moveSlide,
} from '../src';
import { deck } from './helpers';

/** Compact structure: "A [B C] D" = A, a stack with B and C, D (by h2 text). */
function shape(doc: Document): string {
  const container = getSlidesContainer(doc)!;
  return Array.from(container.children)
    .filter((e) => e.localName === 'section')
    .map((s) => {
      const inner = Array.from(s.children).filter((e) => e.localName === 'section');
      const name = (e: Element) => e.querySelector('h2')?.textContent ?? '?';
      return inner.length ? `[${inner.map(name).join(' ')}]` : name(s);
    })
    .join(' ');
}

const s = (n: string) => `<section><h2>${n}</h2></section>`;
const make = () => deck(`\n${s('A')}\n<section>\n${s('B')}\n${s('C')}\n</section>\n${s('D')}\n`);

describe('adding and duplicating', () => {
  it('adds a slide after a slide or after a whole stack', () => {
    const doc = make();
    expect(insertSlideAfter(doc, [0])).toEqual([1]);
    expect(shape(doc)).toBe('A New slide [B C] D');
    expect(insertSlideAfter(doc, [2, 1])).toEqual([3]);
    expect(shape(doc)).toBe('A New slide [B C] New slide D');
  });

  it('adds vertical slides (wrapping a top-level slide into a stack)', () => {
    const doc = make();
    expect(insertVerticalBelow(doc, [0])).toEqual([0, 1]);
    expect(shape(doc)).toBe('[A New slide] [B C] D');
    expect(insertVerticalBelow(doc, [1, 0])).toEqual([1, 1]);
    expect(shape(doc)).toBe('[A New slide] [B New slide C] D');
    expect(insertVerticalBelow(doc, [1])).toEqual([1, 3]);
  });

  it('duplicates slides with fresh ids but the same data-id', () => {
    const doc = deck('<section id="intro"><h2 data-id="t">A</h2></section>');
    expect(duplicateSlide(doc, [0])).toEqual([1]);
    const [, copy] = Array.from(getSlidesContainer(doc)!.children);
    expect(copy!.id).toBe('intro-2');
    expect(copy!.querySelector('h2')!.getAttribute('data-id')).toBe('t');
  });

  it('keeps the indentation of the slides container', () => {
    const doc = deck('\n      <section><h2>A</h2></section>\n    ');
    insertSlideAfter(doc, [0]);
    expect(getSlidesContainer(doc)!.innerHTML).toBe(
      '\n      <section><h2>A</h2></section>\n      <section><h2>New slide</h2></section>\n    ',
    );
  });
});

describe('deleting', () => {
  it('deletes slides, unwraps a stack left with one slide, refuses to delete the last slide', () => {
    const doc = make();
    expect(deleteSlide(doc, [1, 0])).toEqual([1]);
    expect(shape(doc)).toBe('A C D');
    expect(deleteSlide(doc, [0])).toEqual([0]);
    expect(deleteSlide(doc, [0])).toEqual([0]);
    expect(shape(doc)).toBe('D');
    expect(deleteSlide(doc, [0])).toBeNull();
    expect(shape(doc)).toBe('D');
  });

  it('keeps a stack that has attributes of its own', () => {
    const doc = deck(`<section data-background="#000">${s('B')}${s('C')}</section>`);
    deleteSlide(doc, [0, 1]);
    expect(shape(doc)).toBe('[B]');
  });

  it('deletes a whole stack', () => {
    const doc = make();
    deleteSlide(doc, [1]);
    expect(shape(doc)).toBe('A D');
  });
});

describe('moving', () => {
  it('moves horizontally', () => {
    const doc = make();
    expect(moveSlide(doc, [0], { kind: 'horizontal', before: 3 })).toEqual([2]);
    expect(shape(doc)).toBe('[B C] D A');
    expect(moveSlide(doc, [0], { kind: 'horizontal', before: 3 })).toEqual([2]);
    expect(shape(doc)).toBe('D A [B C]');
  });

  it('moves into a stack, out of a stack, and wraps a slide into a new stack', () => {
    const doc = make();
    expect(moveSlide(doc, [0], { kind: 'vertical', ref: [1, 0], where: 'after' })).toEqual([0, 1]);
    expect(shape(doc)).toBe('[B A C] D');
    expect(moveSlide(doc, [0, 2], { kind: 'horizontal', before: 0 })).toEqual([0]);
    expect(shape(doc)).toBe('C [B A] D');
    expect(moveSlide(doc, [2], { kind: 'vertical', ref: [0], where: 'before' })).toEqual([0, 0]);
    expect(shape(doc)).toBe('[D C] [B A]');
    // Moving one slide out of a two-slide stack unwraps the other.
    expect(moveSlide(doc, [1, 0], { kind: 'horizontal', before: 2 })).toEqual([2]);
    expect(shape(doc)).toBe('[D C] A B');
  });

  it('refuses to move a stack vertically', () => {
    const doc = make();
    expect(moveSlide(doc, [1], { kind: 'vertical', ref: [0], where: 'after' })).toBeNull();
    expect(shape(doc)).toBe('A [B C] D');
  });
});

describe('drop targets and keyboard moves', () => {
  it('maps sidebar drop positions to targets', () => {
    const doc = make();
    // rows: A, [stack], B, C, D
    expect(listSlides(doc).map((r) => r.path.join('.'))).toEqual(['0', '1', '1.0', '1.1', '2']);
    expect(dropTarget(doc, 0, false)).toEqual({ kind: 'horizontal', before: 0 });
    expect(dropTarget(doc, 1, false)).toEqual({ kind: 'horizontal', before: 1 });
    expect(dropTarget(doc, 1, true)).toEqual({ kind: 'vertical', ref: [0], where: 'after' });
    expect(dropTarget(doc, 2, false)).toEqual({ kind: 'vertical', ref: [1, 0], where: 'before' });
    expect(dropTarget(doc, 3, false)).toEqual({ kind: 'vertical', ref: [1, 0], where: 'after' });
    expect(dropTarget(doc, 4, false)).toEqual({ kind: 'horizontal', before: 2 });
    expect(dropTarget(doc, 4, true)).toEqual({ kind: 'vertical', ref: [1, 1], where: 'after' });
    expect(dropTarget(doc, 5, false)).toEqual({ kind: 'horizontal', before: 3 });
  });

  it('maps Alt+arrow moves', () => {
    const doc = make();
    expect(keyboardMoveTarget(doc, [0], 'up')).toBeNull();
    expect(keyboardMoveTarget(doc, [0], 'down')).toEqual({ kind: 'horizontal', before: 2 });
    expect(keyboardMoveTarget(doc, [2], 'in')).toEqual({
      kind: 'vertical',
      ref: [1, 1],
      where: 'after',
    });
    expect(keyboardMoveTarget(doc, [1, 0], 'out')).toEqual({ kind: 'horizontal', before: 2 });
    expect(keyboardMoveTarget(doc, [1, 0], 'down')).toEqual({
      kind: 'vertical',
      ref: [1, 1],
      where: 'after',
    });
    moveSlide(doc, [2], keyboardMoveTarget(doc, [2], 'in')!);
    expect(shape(doc)).toBe('A [B C D]');
  });
});
