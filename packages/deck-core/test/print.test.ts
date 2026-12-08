import { describe, expect, it } from 'vitest';
import { createStarterDeck, NO_REVEAL_FOR_PRINT, printDeck, serializeDeck } from '../src';
import { parse } from './helpers';

const BASE = 'http://127.0.0.1:4000/deck/';

describe('printDeck', () => {
  it('adds the print shim right after reveal.js and a base URL, keeping the init script', () => {
    const source = createStarterDeck({ title: 'Talk' });
    const doc = parse(source);
    const before = serializeDeck(doc);
    const html = printDeck(doc, { separateFragments: false, notes: false }, BASE);
    // The source document is not changed.
    expect(serializeDeck(doc)).toBe(before);
    const out = parse(html);
    expect(out.querySelector('head > base')?.getAttribute('href')).toBe(BASE);
    const scripts = Array.from(out.querySelectorAll('script'));
    const core = scripts.findIndex((s) => s.getAttribute('src') === 'lib/reveal/reveal.js');
    expect(core).toBeGreaterThanOrEqual(0);
    const shim = out.querySelector('script[data-ss-print]')!;
    expect(shim.previousElementSibling).toBe(scripts[core]);
    expect(shim.textContent).toContain('"view":"print"');
    expect(shim.textContent).toContain('"pdfSeparateFragments":false');
    expect(shim.textContent).toContain('"pdfMaxPagesPerSlide":1');
    expect(shim.textContent).toContain('"showNotes":false');
    const init = (d: Document) =>
      Array.from(d.querySelectorAll('script:not([src]):not([data-ss-print])')).map(
        (s) => s.textContent,
      );
    expect(init(out)).toEqual(init(doc));
  });

  it('passes the page and notes options', () => {
    const doc = parse(createStarterDeck({ title: 'Talk' }));
    const shim = parse(
      printDeck(doc, { separateFragments: true, notes: true }, BASE),
    ).querySelector('script[data-ss-print]')!.textContent!;
    expect(shim).toContain('"pdfSeparateFragments":true');
    expect(shim).toContain('"showNotes":"separate-page"');
  });

  it('prints decks loading reveal.js from a CDN with the bundled copy', () => {
    const doc = parse(
      `<!DOCTYPE html><html><head><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5/dist/reveal.css"></head><body><div class="reveal"><div class="slides"><section>A</section></div></div><script src="https://cdn.jsdelivr.net/npm/reveal.js@5/dist/reveal.js"></script><script>Reveal.initialize({});</script></body></html>`,
    );
    const out = parse(printDeck(doc, { separateFragments: false, notes: false }, BASE));
    expect(out.querySelector('link')?.getAttribute('href')).toBe(
      'http://127.0.0.1:4000/vendor/reveal/reveal.css',
    );
    expect(out.querySelector('script[src]')?.getAttribute('src')).toBe(
      'http://127.0.0.1:4000/vendor/reveal/reveal.js',
    );
  });

  it('resolves an existing base element against the deck folder', () => {
    const doc = parse(
      `<!DOCTYPE html><html><head><base href="sub/"></head><body><div class="reveal"><div class="slides"><section>A</section></div></div><script src="lib/reveal/reveal.js"></script></body></html>`,
    );
    const out = parse(printDeck(doc, { separateFragments: false, notes: false }, BASE));
    expect(out.querySelectorAll('base')).toHaveLength(1);
    expect(out.querySelector('base')?.getAttribute('href')).toBe(`${BASE}sub/`);
  });

  it('refuses decks without reveal.js', () => {
    const doc = parse('<!DOCTYPE html><html><head></head><body><p>x</p></body></html>');
    expect(() => printDeck(doc, { separateFragments: false, notes: false }, BASE)).toThrow(
      NO_REVEAL_FOR_PRINT,
    );
  });
});
