import { describe, expect, it } from 'vitest';
import {
  applyHistoryEntry,
  getSlideAt,
  getSlidesContainer,
  History,
  innerHtmlOf,
  listSlides,
  outerHtmlOf,
} from '../src';
import { deck } from './helpers';

describe('History', () => {
  const entry = (n: number) => ({
    kind: 'slides' as const,
    before: `${n}`,
    after: `${n + 1}`,
    label: `e${n}`,
  });

  it('undoes and redoes in order and clears redo on a new entry', () => {
    const h = new History();
    h.push(entry(1));
    h.push(entry(2));
    expect(h.undo()?.label).toBe('e2');
    expect(h.canRedo).toBe(true);
    expect(h.redo()?.label).toBe('e2');
    h.undo();
    h.push(entry(3));
    expect(h.canRedo).toBe(false);
    expect(h.undo()?.label).toBe('e3');
    expect(h.undo()?.label).toBe('e1');
    expect(h.undo()).toBeUndefined();
    expect(h.canUndo).toBe(false);
  });

  it('ignores no-op entries and keeps at most `limit` entries', () => {
    const h = new History(2);
    h.push({ kind: 'slides', before: 'a', after: 'a', label: 'noop' });
    expect(h.canUndo).toBe(false);
    h.push(entry(1));
    h.push(entry(2));
    h.push(entry(3));
    expect([h.undo()?.label, h.undo()?.label, h.undo()]).toEqual(['e3', 'e2', undefined]);
  });
});

describe('applyHistoryEntry', () => {
  it('restores a slide, including a <pre> with leading newlines', () => {
    const doc = deck(
      '<section><h2>A</h2><pre>\n\ncode</pre></section><section><section><p>V</p></section></section>',
    );
    const slide = getSlideAt(doc, [0])!;
    const before = innerHtmlOf(slide);
    slide.querySelector('h2')!.textContent = 'B';
    const after = innerHtmlOf(slide);
    const e = { kind: 'slide' as const, path: [0], before, after, label: 'edit' };
    applyHistoryEntry(doc, e, 'before');
    expect(slide.querySelector('h2')?.textContent).toBe('A');
    expect(slide.querySelector('pre')?.textContent).toBe('\ncode');
    applyHistoryEntry(doc, e, 'after');
    expect(slide.querySelector('h2')?.textContent).toBe('B');
    expect(slide.querySelector('pre')?.textContent).toBe('\ncode');
  });

  it('restores the slide structure', () => {
    const doc = deck('<section>1</section>');
    const container = getSlidesContainer(doc)!;
    const before = innerHtmlOf(container);
    container.insertAdjacentHTML('beforeend', '<section>2</section>');
    const e = { kind: 'slides' as const, before, after: innerHtmlOf(container), label: 'add' };
    applyHistoryEntry(doc, e, 'before');
    expect(listSlides(doc)).toHaveLength(1);
    applyHistoryEntry(doc, e, 'after');
    expect(listSlides(doc)).toHaveLength(2);
  });

  it('returns the HTML for document entries and throws for a missing slide', () => {
    const doc = deck('<section>1</section>');
    expect(
      applyHistoryEntry(doc, { kind: 'document', before: 'B', after: 'A', label: 'x' }, 'before'),
    ).toEqual({
      kind: 'document',
      html: 'B',
    });
    expect(() =>
      applyHistoryEntry(
        doc,
        { kind: 'slide', path: [5], before: '', after: 'x', label: 'x' },
        'before',
      ),
    ).toThrow();
  });
});

describe('innerHtmlOf / outerHtmlOf', () => {
  it('round-trip <pre> leading newlines through innerHTML and outerHTML', () => {
    const doc = deck('<section id="s"><pre>\n\nA</pre><textarea>\n\nB</textarea></section>');
    const s = doc.getElementById('s')!;
    const inner = innerHtmlOf(s);
    const outer = outerHtmlOf(s);
    s.innerHTML = inner;
    expect(s.querySelector('pre')?.textContent).toBe('\nA');
    expect(s.querySelector('textarea')?.textContent).toBe('\nB');
    const t = doc.createElement('template');
    t.innerHTML = outer;
    expect(t.content.querySelector('pre')?.textContent).toBe('\nA');
  });

  it('does not add a newline when the element itself is a <pre>', () => {
    const doc = deck('<section><pre id="p">\n\nA</pre></section>');
    const pre = doc.getElementById('p')!;
    pre.innerHTML = innerHtmlOf(pre);
    expect(pre.textContent).toBe('\nA');
    const t = doc.createElement('template');
    t.innerHTML = outerHtmlOf(pre);
    expect(t.content.firstElementChild?.textContent).toBe('\nA');
  });
});

describe('History merging', () => {
  it('merges consecutive entries with the same key within the window', () => {
    const h = new History(200, 1000);
    const e = (before: string, after: string) => ({
      kind: 'slide' as const,
      path: [0],
      before,
      after,
      label: 'Nudge',
    });
    h.push(e('a', 'b'), { mergeKey: 'nudge', now: 0 });
    h.push(e('b', 'c'), { mergeKey: 'nudge', now: 500 });
    h.push(e('c', 'd'), { mergeKey: 'nudge', now: 1400 });
    h.push(e('d', 'e'), { mergeKey: 'nudge', now: 3000 }); // window passed
    h.push(e('e', 'f'), { mergeKey: 'other', now: 3100 });
    expect(h.undo()).toMatchObject({ before: 'e', after: 'f' });
    expect(h.undo()).toMatchObject({ before: 'd', after: 'e' });
    expect(h.undo()).toMatchObject({ before: 'a', after: 'd' });
    expect(h.canUndo).toBe(false);
  });

  it('does not merge after an undo', () => {
    const h = new History();
    const e = (before: string, after: string) => ({
      kind: 'slide' as const,
      path: [0],
      before,
      after,
      label: 'x',
    });
    h.push(e('a', 'b'), { mergeKey: 'k', now: 0 });
    h.undo();
    h.push(e('a', 'c'), { mergeKey: 'k', now: 10 });
    expect(h.undo()).toMatchObject({ before: 'a', after: 'c' });
    expect(h.canUndo).toBe(false);
  });
});

describe('lib entries', () => {
  it('undo/redo without touching the document, never merged', () => {
    const doc = deck('<section><h1>A</h1></section>');
    const html = doc.documentElement.outerHTML;
    const h = new History();
    const entry = (id: string) => ({
      kind: 'lib' as const,
      updateId: id,
      before: `lib:${id}:before`,
      after: `lib:${id}:after`,
      label: 'Update lib/',
    });
    h.push(entry('a'), { mergeKey: 'x' });
    h.push(entry('b'), { mergeKey: 'x' });
    const top = h.undo()!;
    expect(top.kind === 'lib' && top.updateId).toBe('b');
    expect(applyHistoryEntry(doc, top, 'before')).toEqual({
      kind: 'lib',
      updateId: 'b',
      state: 'before',
    });
    expect(doc.documentElement.outerHTML).toBe(html);
    expect(h.canUndo).toBe(true);
  });
});
