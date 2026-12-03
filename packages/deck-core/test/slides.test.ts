import { describe, expect, it } from 'vitest';
import { closestSlide, getSlideAt, listSlides, slidePath, slideTitle } from '../src';
import { deck } from './helpers';

const doc = deck(`
  <section id="a"><h2>  First   slide </h2></section>
  <section id="stack">
    <section id="b1"><p>Only a paragraph with some text</p><aside class="notes">notes</aside></section>
    <section id="b2"><h3>Second <em>vertical</em></h3></section>
  </section>
  <section id="c"><aside class="notes">Notes only</aside></section>
`);

describe('slide paths and titles', () => {
  it('lists slides with paths', () => {
    expect(listSlides(doc).map((s) => [s.element.id, s.path.join('.'), s.isStack])).toEqual([
      ['a', '0', false],
      ['stack', '1', true],
      ['b1', '1.0', false],
      ['b2', '1.1', false],
      ['c', '2', false],
    ]);
  });

  it('finds slides by path and back', () => {
    expect(getSlideAt(doc, [1, 1])?.id).toBe('b2');
    expect(getSlideAt(doc, [1])?.id).toBe('stack');
    expect(getSlideAt(doc, [9])).toBeNull();
    expect(getSlideAt(doc, [])).toBeNull();
    expect(slidePath(doc.getElementById('b2')!)).toEqual([1, 1]);
    expect(slidePath(doc.getElementById('a')!)).toEqual([0]);
  });

  it('finds the slide containing a node', () => {
    const em = doc.querySelector('#b2 em')!;
    expect(closestSlide(em.firstChild!)?.id).toBe('b2');
    expect(closestSlide(doc.body)).toBeNull();
  });

  it('derives titles from headings, else text, ignoring notes', () => {
    expect(slideTitle(doc.getElementById('a')!)).toBe('First slide');
    expect(slideTitle(doc.getElementById('b1')!)).toBe('Only a paragraph with some text');
    expect(slideTitle(doc.getElementById('b2')!)).toBe('Second vertical');
    expect(slideTitle(doc.getElementById('c')!)).toBe('');
    expect(slideTitle(doc.getElementById('b1')!, 10)).toBe('Only a pa…');
  });
});
