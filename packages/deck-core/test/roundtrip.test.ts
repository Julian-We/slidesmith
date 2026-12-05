/**
 * Round-trip tests: load fixture decks → serialize → re-parse, and check nothing was lost.
 *
 * jsdom's parser is parse5, the reference HTML parser, so it behaves like the browser editor.
 * Assertions:
 *   1. Semantic equality: the DOM snapshot before and after a save is identical.
 *   2. Idempotence: saving twice gives a byte-identical file.
 *   3. Spot checks: specific tricky content is present verbatim in the saved file.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  listSlides,
  parseDeck,
  readScale,
  readShape,
  serializeDeck,
  snapshotNode,
  syncScaleBars,
} from '../src';

const fixturesDir = fileURLToPath(new URL('../../../tests/fixtures/', import.meta.url));
const decksDir = `${fixturesDir}decks/`;
const parser = new new JSDOM('').window.DOMParser();

function load(name: string): string {
  return readFileSync(`${decksDir}${name}`, 'utf8');
}

/** The embryo SVG as it will be inlined: XML prolog and DOCTYPE removed, everything else kept. */
function embryoInline(): string {
  return readFileSync(`${fixturesDir}embryo.svg`, 'utf8')
    .replace(/<\?xml[^>]*\?>\s*/, '')
    .replace(/<!DOCTYPE[^>]*>\s*/, '');
}

function kitchenSinkWithEmbryo(): string {
  return load('kitchen-sink.html').replace('<!-- EMBRYO_SVG -->', embryoInline());
}

function roundTrip(source: string) {
  const original = parseDeck(source, parser);
  const saved = serializeDeck(original);
  const reparsed = parseDeck(saved, parser);
  const savedAgain = serializeDeck(reparsed);
  return { original, saved, reparsed, savedAgain };
}

const deckCases: [string, () => string][] = [
  ...readdirSync(decksDir)
    .filter((f) => f.endsWith('.html'))
    .map((f): [string, () => string] => [f, () => load(f)]),
  ['kitchen-sink.html + inlined embryo.svg', kitchenSinkWithEmbryo],
];

describe.each(deckCases)('round trip: %s', (_name, source) => {
  it('keeps the DOM semantically identical after save', () => {
    const { original, reparsed } = roundTrip(source());
    expect(snapshotNode(reparsed)).toEqual(snapshotNode(original));
  });

  it('is idempotent: a second save is byte-identical', () => {
    const { saved, savedAgain } = roundTrip(source());
    expect(savedAgain).toBe(saved);
  });
});

describe('kitchen sink spot checks', () => {
  const { saved, reparsed } = roundTrip(kitchenSinkWithEmbryo());

  it('keeps comments before <html>, between slides and after </html>', () => {
    expect(saved).toContain('<!-- Leading comment before <html>: must survive. -->');
    expect(saved).toContain('<!-- Comment between slides -->');
    expect(saved).toContain('<!-- Trailing comment after </html>: must survive. -->');
  });

  it('keeps inline <style> and user <script> text byte-for-byte', () => {
    expect(saved).toContain('.reveal .callout::before { content: "<note> & \\"stuff\\""; }');
    expect(saved).toContain("const html = '<div>' + '<' + '/div>';");
    expect(saved).toContain('if (1 < 2) { console.log(html); }');
    expect(saved).toContain('{"@context": "https://schema.org", "name": "A </b> deck"}');
  });

  it('keeps custom elements, unknown attributes, boolean attributes and inline styles', () => {
    expect(saved).toContain('<my-widget foo="bar" data-x="single &quot;quoted&quot;" hidden="">');
    expect(saved).toContain('<my-slot name="a">Custom element content</my-slot>');
    expect(saved).toContain('style="color: rgb(10, 20, 30); font-variant: small-caps"');
    expect(saved).toContain('data-custom-root="yes"');
  });

  it('keeps <template> content', () => {
    const tpl = reparsed.getElementById('tpl') as HTMLTemplateElement;
    expect(tpl.content.querySelector('.from-template')?.innerHTML).toBe('Template <b>content</b>');
  });

  it('keeps reveal features: fragments, auto-animate, notes, backgrounds', () => {
    expect(reparsed.querySelectorAll('.fragment')).toHaveLength(4);
    expect(reparsed.querySelectorAll('[data-auto-animate]')).toHaveLength(2);
    expect(reparsed.querySelectorAll('[data-id="box"]')).toHaveLength(2);
    expect(reparsed.querySelector('aside.notes')?.innerHTML).toContain(
      '<em>markup</em> &amp; entities.',
    );
    expect(reparsed.getElementById('title')?.getAttribute('data-background-color')).toBe('#fdf6e3');
  });

  it('keeps code blocks verbatim, including escaped markup', () => {
    expect(saved).toContain('const a = 1 &lt; 2 &amp;&amp; 3 &gt; 2;');
    expect(saved).toContain('console.log("&lt;/section&gt; inside code is just text");');
    expect(reparsed.querySelector('code')?.getAttribute('data-line-numbers')).toBe('1|3-4');
  });

  it('keeps the slide structure (horizontal + vertical)', () => {
    const slides = listSlides(reparsed).map((s) => `${s.h}.${s.v}${s.isStack ? ' stack' : ''}`);
    expect(slides).toEqual(['0.0', '1.0 stack', '1.0', '1.1', '2.0', '3.0', '4.0', '5.0', '6.0']);
  });

  it('keeps shapes: parameters JSON, inline SVG styles with var(), heads and text', () => {
    expect(reparsed.querySelector('[data-ss-shape]')?.getAttribute('data-ss-shape')).toBe(
      '{"v":1,"type":"line","start":"none","end":"triangle","from":[16,16],"to":[316,16]}',
    );
    expect(saved).toContain(
      'style="fill: none; stroke: var(--r-main-color, #222); stroke-width: 4"',
    );
    expect(saved).toContain('data-ss-head="fill"');
    expect(reparsed.querySelector('[data-ss-shape-text]')?.innerHTML).toBe('Shape <b>text</b>');
  });

  it('keeps image calibration and linked scale bars (and they stay in sync)', () => {
    const img = reparsed.querySelector('img[data-ss-scale]')!;
    expect(readScale(img)).toEqual({ key: 's1', unit: 'µm', width: 200 });
    const bar = reparsed.querySelector('[data-ss-shape*="scalebar"]')!;
    expect(readShape(bar)).toMatchObject({ type: 'scalebar', value: 50, ref: 's1' });
    expect(bar.querySelector('[data-ss-scale-label]')!.textContent).toBe('50\u00a0µm');
    // 400 px = 200 µm → 50 µm = 100 px: syncing changes nothing.
    const section = bar.closest('section')!;
    const before = section.innerHTML;
    syncScaleBars(section);
    expect(section.innerHTML).toBe(before);
  });

  it('keeps the slidesmith animation JSON block untouched', () => {
    const json = reparsed.querySelector('script.ss-anim')?.textContent ?? '';
    expect(JSON.parse(json)).toEqual({
      version: 1,
      steps: [{ target: 'svg1-PGCs', type: 'fade-in', trigger: 'click' }],
    });
  });

  describe('inlined Affinity SVG (embryo.svg)', () => {
    it('keeps namespace declarations and xml:space', () => {
      expect(saved).toContain('xmlns:affinity="https://www.affinity.studio/"');
      expect(saved).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
      expect(saved).toContain('xml:space="preserve"');
    });

    it('keeps camelCase SVG attributes and nested transforms', () => {
      expect(saved).toContain('viewBox="0 0 1449 588"');
      expect(saved).toContain('<g transform="matrix(1,0,0,1,-322.410486,-950.464346)">');
      expect(saved).toContain(
        '<g transform="matrix(0.512195,0,0,0.512195,245.073171,709.658537)">',
      );
    });

    it('keeps SVG elements in the SVG namespace, with all 8 PGC cells', () => {
      const pgcs = reparsed.getElementById('PGCs');
      expect(pgcs?.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(pgcs?.children).toHaveLength(8);
      expect(pgcs?.querySelector('ellipse')?.getAttribute('rx')).toBe('5.5');
    });

    it('keeps xlink:href in the xlink namespace and foreignObject HTML content', () => {
      const use = reparsed.querySelector('use');
      expect(use?.getAttributeNS('http://www.w3.org/1999/xlink', 'href')).toBe('#grad-shape');
      expect(saved).toContain('<div xmlns="http://www.w3.org/1999/xhtml">HTML in SVG</div>');
      expect(saved).toContain('stop-color="red"');
    });
  });
});

describe('documented normalization of malformed markup', () => {
  // The HTML parser repairs invalid nesting the same way every browser does. That is allowed
  // normalization, not loss: all text and elements remain, and the result is stable from then on.
  const { saved, reparsed, savedAgain } = roundTrip(load('malformed.html'));

  it('keeps every piece of text', () => {
    const text = reparsed.body.textContent ?? '';
    for (const fragment of [
      'Paragraph containing a',
      'block that the parser moves out',
      'Unclosed paragraph',
      'Misnested',
      'Unclosed item',
      'Another',
      'No closing tags at all',
    ]) {
      expect(text).toContain(fragment);
    }
  });

  it('adds the missing structure and is stable afterwards', () => {
    expect(saved.startsWith('<html><head><title>Malformed hand edit</title>')).toBe(true);
    expect(listSlides(reparsed)).toHaveLength(2);
    expect(savedAgain).toBe(saved);
  });
});

describe('serializer quirks (regressions)', () => {
  const wrap = (body: string) => `<!DOCTYPE html><html><head></head><body>${body}</body></html>`;

  it.each([
    ['pre', '<pre>\n\nA</pre>'],
    ['textarea', '<textarea>\n\nA</textarea>'],
    ['pre inside template', '<template><pre>\n\nA</pre></template>'],
  ])('keeps leading newlines in %s across many saves', (_name, body) => {
    const original = parseDeck(wrap(body), parser);
    let html = serializeDeck(original);
    for (let i = 0; i < 5; i++) html = serializeDeck(parseDeck(html, parser));
    expect(snapshotNode(parseDeck(html, parser))).toEqual(snapshotNode(original));
  });

  it('does not modify the live DOM while serializing', () => {
    const doc = parseDeck(wrap('<pre>\n\nA</pre>'), parser);
    serializeDeck(doc);
    expect(doc.querySelector('pre')?.textContent).toBe('\nA');
  });

  it('does not grow <body> with whitespace when a comment follows </html>', () => {
    let html = '<!DOCTYPE html><html><head></head><body><p>x</p>\n</body></html>\n<!-- end -->\n';
    const first = serializeDeck(parseDeck(html, parser));
    for (let i = 0; i < 5; i++) html = serializeDeck(parseDeck(html, parser));
    expect(html).toBe(first);
    expect(html.endsWith('</html><!-- end -->')).toBe(true);
  });
});
