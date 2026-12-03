import { describe, expect, it } from 'vitest';
import { createStarterDeck, enablePlugins, pluginStatus, serializeDeck } from '../src';
import { parse } from './helpers';

function deckWith(init: string, extraScripts = '', head = ''): string {
  return `<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/white.css" id="theme">${head}
  </head>
  <body>
    <div class="reveal"><div class="slides"><section>A</section></div></div>
    <script src="lib/reveal/reveal.js"></script>${extraScripts}
    <script>${init}</script>
  </body>
</html>
`;
}

function enable(html: string) {
  const doc = parse(html);
  const result = enablePlugins(doc);
  return {
    result,
    doc,
    out: serializeDeck(doc),
    script: doc.querySelectorAll('script:not([src])')[0]?.textContent,
  };
}

const TAGS = `
    <script src="lib/reveal/reveal.js"></script>
    <script src="lib/reveal/plugin/highlight.js"></script>
    <script src="lib/reveal/plugin/math.js"></script>
    <script src="lib/reveal/plugin/notes.js"></script>
    <script>`;

describe('enablePlugins', () => {
  it('the starter deck already has everything', () => {
    const doc = parse(createStarterDeck({ title: 'T' }));
    expect(pluginStatus(doc)).toMatchObject({ highlight: true, math: true, notes: true });
    expect(enablePlugins(doc)).toEqual({ ok: true, changed: false });
  });

  it('multi-line config without trailing comma', () => {
    const { result, out, doc } = enable(
      deckWith(`
      Reveal.initialize({
        hash: true,
        // comment kept
        width: 1920
      });
    `),
    );
    expect(result).toEqual({ ok: true, changed: true });
    expect(out).toContain(`
      Reveal.initialize({
        hash: true,
        // comment kept
        width: 1920,
        katex: { local: 'lib/katex' },
        plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes]
      });
    `);
    expect(out).toContain(TAGS);
    expect(out).toContain(`id="theme">
    <link rel="stylesheet" href="lib/reveal/plugin/highlight/monokai.css">`);
    expect(pluginStatus(doc)).toMatchObject({ highlight: true, math: true, notes: true });
    // Idempotent.
    expect(enablePlugins(doc)).toEqual({ ok: true, changed: false });
  });

  it('multi-line config with trailing comma', () => {
    const { script } = enable(deckWith(`Reveal.initialize({\n  hash: true,\n});`));
    expect(script).toBe(
      `Reveal.initialize({\n  hash: true,\n  katex: { local: 'lib/katex' },\n  plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes],\n});`,
    );
  });

  it('single-line config, empty config, no argument', () => {
    expect(enable(deckWith(`Reveal.initialize({ hash: true });`)).script).toBe(
      `Reveal.initialize({ hash: true, katex: { local: 'lib/katex' }, plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes] });`,
    );
    expect(enable(deckWith(`Reveal.initialize({});`)).script).toBe(
      `Reveal.initialize({ katex: { local: 'lib/katex' }, plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes] });`,
    );
    expect(enable(deckWith(`Reveal.initialize();`)).script).toBe(
      `Reveal.initialize({ katex: { local: 'lib/katex' }, plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes] });`,
    );
  });

  it('adds only missing plugins and keeps existing ones and their scripts', () => {
    const { script, out } = enable(
      deckWith(
        `Reveal.initialize({\n  plugins: [\n    RevealZoom,\n    RevealNotes,\n  ],\n});`,
        `\n    <script src="lib/reveal/plugin/zoom.js"></script>\n    <script src="lib/reveal/plugin/notes.js"></script>`,
      ),
    );
    expect(script).toBe(
      `Reveal.initialize({\n  plugins: [\n    RevealZoom,\n    RevealNotes,\n    RevealHighlight,\n    RevealMath.KaTeX,\n  ],\n  katex: { local: 'lib/katex' },\n});`,
    );
    expect(out).toContain(`<script src="lib/reveal/plugin/notes.js"></script>
    <script src="lib/reveal/plugin/highlight.js"></script>
    <script src="lib/reveal/plugin/math.js"></script>
    <script>`);
    expect(out.match(/notes\.js/g)).toHaveLength(1);
  });

  it('adds local to an existing katex option; leaves MathJax decks without katex', () => {
    expect(enable(deckWith(`Reveal.initialize({ katex: { version: 'x' } });`)).script).toBe(
      `Reveal.initialize({ katex: { version: 'x', local: 'lib/katex' }, plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes] });`,
    );
    expect(
      enable(deckWith(`Reveal.initialize({ katex: { local: 'elsewhere' } });`)).script,
    ).not.toContain('lib/katex');
    expect(enable(deckWith(`Reveal.initialize({ plugins: [RevealMath.MathJax3] });`)).script).toBe(
      `Reveal.initialize({ plugins: [RevealMath.MathJax3, RevealHighlight, RevealNotes] });`,
    );
  });

  it('keeps an existing highlight style', () => {
    const { out } = enable(
      deckWith(
        `Reveal.initialize();`,
        '',
        `\n    <link rel="stylesheet" href="lib/reveal/plugin/highlight/zenburn.css">`,
      ),
    );
    expect(out).not.toContain('monokai');
  });

  it('keeps the rest of the script byte for byte', () => {
    const init = `\n  // setup\n  const x = { a: 1 };\n  Reveal.initialize({ hash: true, dependencies: [] }).then(() => console.log("ready", x));\n  Reveal.on('slidechanged', e => {});\n`;
    const { script } = enable(deckWith(init));
    expect(script).toBe(
      init.replace(
        'dependencies: [] }',
        `dependencies: [], katex: { local: 'lib/katex' }, plugins: [RevealHighlight, RevealMath.KaTeX, RevealNotes] }`,
      ),
    );
  });

  it.each([
    [
      'module',
      `<script type="module">import Reveal from 'x'; Reveal.initialize();</script>`,
      /ES module/,
    ],
    ['new Reveal', `<script>const d = new Reveal(); d.initialize();</script>`, /new Reveal/],
    ['two calls', `<script>Reveal.initialize(); Reveal.initialize();</script>`, /more than once/],
    ['variable config', `<script>const c = {}; Reveal.initialize(c);</script>`, /plain \{/],
    ['spread', `<script>Reveal.initialize({ ...c });</script>`, /spread/],
    ['plugins variable', `<script>Reveal.initialize({ plugins: p });</script>`, /plugins option/],
    ['syntax error', `<script>Reveal.initialize({ </script>`, /parsed/],
    ['no call', `<script>console.log(Reveal)</script>`, /No Reveal\.initialize/],
  ])('refuses %s with a reason and manual instructions', (_name, scripts, reason) => {
    const html = deckWith('', '').replace('<script></script>', scripts);
    const doc = parse(html);
    const before = serializeDeck(doc);
    const result = enablePlugins(doc);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(reason);
    expect(result.manual).toContain('<script src="lib/reveal/plugin/math.js"></script>');
    expect(result.manual).toContain("katex: { local: 'lib/katex' }");
    expect(serializeDeck(doc)).toBe(before);
  });

  it('enables svg-anim alone (after the plugin scripts, deck-relative path)', () => {
    const doc = parse(
      deckWith(
        `Reveal.initialize({\n  plugins: [RevealNotes],\n});`,
        `\n    <script src="lib/reveal/plugin/notes.js"></script>`,
      ),
    );
    expect(enablePlugins(doc, ['svgAnim'])).toEqual({ ok: true, changed: true });
    const out = serializeDeck(doc);
    expect(out).toContain(
      `<script src="lib/reveal/plugin/notes.js"></script>\n    <script src="lib/svg-anim/svg-anim.js"></script>`,
    );
    expect(out).toContain(`plugins: [RevealNotes, SlidesmithSvgAnim],`);
    expect(out).not.toMatch(/katex|monokai/);
    expect(pluginStatus(doc)).toEqual({
      highlight: false,
      math: false,
      notes: true,
      svgAnim: true,
    });
    expect(enablePlugins(doc, ['svgAnim'])).toEqual({ ok: true, changed: false });
  });
});
