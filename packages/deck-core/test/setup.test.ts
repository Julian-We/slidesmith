import { describe, expect, it } from 'vitest';
import {
  createStarterDeck,
  formatSlide,
  getRevealOptions,
  getSlideNumberStyle,
  setSlideNumberStyle,
  PLAIN_SLIDE_NUMBER_CSS,
  STARTER_CUSTOM_CSS,
  insertChildIndented,
  paintOrder,
  serializeDeck,
  setRevealOption,
  setZOrder,
} from '../src';
import { deck, parse } from './helpers';

function withInit(init: string): Document {
  return parse(
    `<!DOCTYPE html><html><head></head><body><div class="reveal"><div class="slides"><section>A</section></div></div><script src="lib/reveal/reveal.js"></script><script>${init}</script></body></html>`,
  );
}
const script = (doc: Document) => doc.querySelectorAll('script')[1]!.textContent;

describe('reveal options', () => {
  it('reads defaults and literal values; flags non-literals', () => {
    const doc = withInit(
      `Reveal.initialize({ slideNumber: 'c/t', controls: false, progress: p });`,
    );
    const r = getRevealOptions(doc);
    expect(r.ok && r.values).toMatchObject({
      slideNumber: 'c/t',
      controls: false,
      progress: true,
      transition: 'slide',
    });
    expect(r.ok && r.unknown).toEqual(['progress']);
  });

  it('replaces a value or appends the option in the existing style', () => {
    const doc = parse(createStarterDeck({ title: 'T' }));
    expect(setRevealOption(doc, 'slideNumber', 'c/t')).toEqual({ ok: true, changed: true });
    expect(setRevealOption(doc, 'slideNumber', 'h.v')).toEqual({ ok: true, changed: true });
    expect(setRevealOption(doc, 'hash' as never, true)).toEqual({ ok: true, changed: false });
    expect(setRevealOption(doc, 'controls', false)).toEqual({ ok: true, changed: true });
    expect(serializeDeck(doc))
      .toContain(`        plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes, SlidesmithSvgAnim],
        slideNumber: 'h.v',
        controls: false,
      });`);
    expect(setRevealOption(doc, 'controls', false)).toEqual({ ok: true, changed: false });
  });

  it('keeps the quote style; works without a config; refuses unusual scripts', () => {
    const a = withInit(`Reveal.initialize({ transition: "fade" });`);
    setRevealOption(a, 'transitionSpeed', 'fast');
    expect(script(a)).toBe(`Reveal.initialize({ transition: "fade", transitionSpeed: "fast" });`);
    const b = withInit(`Reveal.initialize();`);
    setRevealOption(b, 'progress', false);
    expect(script(b)).toBe(`Reveal.initialize({ progress: false });`);
    const c = withInit(`const d = new Reveal(); d.initialize();`);
    expect(setRevealOption(c, 'progress', false).ok).toBe(false);
    expect(getRevealOptions(c).ok).toBe(false);
  });
});

describe('formatting', () => {
  it('inserts on its own line into an empty slide and before notes', () => {
    const doc = deck(`
        <section></section>`);
    const s = doc.querySelector('section')!;
    const p = doc.createElement('p');
    p.textContent = 'A';
    insertChildIndented(s, p);
    const q = doc.createElement('p');
    q.textContent = 'B';
    insertChildIndented(s, q);
    expect(s.outerHTML).toBe(`<section>
          <p>A</p>
          <p>B</p>
        </section>`);
    const notes = doc.createElement('aside');
    s.querySelector('p')!.after(notes);
    const r = doc.createElement('p');
    insertChildIndented(s, r, notes);
    expect(s.innerHTML.replace(/\n/g, '|')).toBe(
      '|          <p>A</p><p></p>|          <aside></aside>|          <p>B</p>|        ',
    );
  });

  it('formats block structure but never text, inline markup, pre or svg', () => {
    const doc = deck(
      `<section><h2>T <b>x</b> <i>y</i></h2><ul><li>a <em>b</em></li><li>c</li></ul><div style="position: absolute"><p>p</p></div><div><span>s</span><span>t</span></div><pre><code>  a\n b</code></pre><svg><g><rect/></g></svg><aside class="notes">n</aside></section>`,
    );
    const s = doc.querySelector('section')!;
    formatSlide(s, '    ');
    expect(s.outerHTML).toBe(`<section>
      <h2>T <b>x</b> <i>y</i></h2>
      <ul>
        <li>a <em>b</em></li>
        <li>c</li>
      </ul>
      <div style="position: absolute">
        <p>p</p>
      </div>
      <div><span>s</span><span>t</span></div>
      <pre><code>  a
 b</code></pre>
      <svg><g><rect></rect></g></svg>
      <aside class="notes">n</aside>
    </section>`);
    // Idempotent; text directly in a slide is left alone.
    const once = s.outerHTML;
    formatSlide(s, '    ');
    expect(s.outerHTML).toBe(once);
    const t = deck('<section>Slide 1 <b>x</b></section>').querySelector('section')!;
    formatSlide(t);
    expect(t.outerHTML).toBe('<section>Slide 1 <b>x</b></section>');
  });
});

describe('setZOrder', () => {
  it('writes z-index 1…n in the given order', () => {
    const doc = deck(
      '<section><p style="position: absolute">a</p><p style="position: absolute; z-index: 5">b</p><p style="position: absolute">c</p></section>',
    );
    const [a, b, c] = Array.from(doc.querySelectorAll('p'));
    expect(paintOrder(doc.querySelector('section')!)).toEqual([a, c, b]);
    expect(setZOrder(doc.querySelector('section')!, [b!, a!, c!])).toBe(true);
    expect([a, b, c].map((e) => e!.getAttribute('style'))).toEqual([
      'position: absolute; z-index: 2',
      'position: absolute; z-index: 1',
      'position: absolute; z-index: 3',
    ]);
    expect(setZOrder(doc.querySelector('section')!, [b!, a!, c!])).toBe(false);
  });
});

describe('slide number style in custom.css', () => {
  it('adds and removes only its own block', () => {
    const base = '/* mine */\nh1 { color: red; }\n';
    const plain = setSlideNumberStyle(base, 'plain')!;
    expect(plain).toBe(`${base}\n${PLAIN_SLIDE_NUMBER_CSS}`);
    expect(getSlideNumberStyle(plain)).toBe('plain');
    expect(setSlideNumberStyle(plain, 'plain')).toBe(plain);
    expect(setSlideNumberStyle(plain, 'box')).toBe(base);
    expect(getSlideNumberStyle(base)).toBe('box');
    expect(setSlideNumberStyle(null, 'plain')).toBe(PLAIN_SLIDE_NUMBER_CSS);
    expect(setSlideNumberStyle(base, 'box')).toBe(base);
    // Text after the block and edits inside it are handled; a missing end marker is refused.
    const edited = plain.replace('20px', '30px') + 'p { margin: 0; }\n';
    expect(setSlideNumberStyle(edited, 'box')).toBe(`${base}p { margin: 0; }\n`);
    expect(
      setSlideNumberStyle(plain.replace('/* end slidesmith: slide number */', ''), 'box'),
    ).toBe(null);
  });

  it('is part of new decks', () => {
    expect(getSlideNumberStyle(STARTER_CUSTOM_CSS)).toBe('plain');
    expect(STARTER_CUSTOM_CSS.endsWith(PLAIN_SLIDE_NUMBER_CSS)).toBe(true);
  });
});
