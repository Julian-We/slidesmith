/**
 * Phase 8b-4: per-deck slide size — reading/writing `width`/`height` in the init script and
 * scaling positioned content (per axis; media keep their ratio; shapes re-render).
 */
import { describe, expect, it } from 'vitest';
import {
  countPositionedSlides,
  createFromPreset,
  createStarterDeck,
  getSlideAt,
  getSlideSize,
  instantiateTemplate,
  lineEndsOnCanvas,
  linkScaleBar,
  readShape,
  scaleSlideLayout,
  serializeDeck,
  setScale,
  setSlideSize,
  shapeSvg,
  slideToTemplate,
  TEMPLATE_SIZE_ATTR,
} from '../src';
import { deck, parse } from './helpers';

const init = (config: string) => `<script>\n      Reveal.initialize(${config});\n    </script>`;
const withInit = (slides: string, config: string) =>
  parse(
    `<!DOCTYPE html><html><head></head><body><div class="reveal"><div class="slides">${slides}</div></div>${init(config)}</body></html>`,
  );
const scriptOf = (doc: Document) => Array.from(doc.querySelectorAll('script')).at(-1)!.textContent!;
const styleNum = (el: Element, prop: string) => {
  const m = new RegExp(`(?:^|;)\\s*${prop}:\\s*(-?[\\d.]+)px`).exec(el.getAttribute('style')!);
  return m ? Number(m[1]) : null;
};

describe('slide size in the init script', () => {
  it('reads presets, custom sizes, the reveal default and refuses expressions', () => {
    const starter = parse(createStarterDeck({ title: 'T' }));
    expect(getSlideSize(starter)).toMatchObject({
      ok: true,
      width: 1920,
      height: 1080,
      explicit: true,
    });
    expect(getSlideSize(starter).ok && getSlideSize(starter)).toMatchObject({
      preset: { id: '16:9' },
    });
    const custom = withInit('<section></section>', '{ width: 1600, height: "900" }');
    expect(getSlideSize(custom)).toMatchObject({
      ok: true,
      width: 1600,
      height: 900,
      preset: null,
    });
    const none = withInit('<section></section>', '{ hash: true }');
    expect(getSlideSize(none)).toMatchObject({
      ok: true,
      width: 960,
      height: 700,
      explicit: false,
    });
    const pct = withInit('<section></section>', "{ width: '100%', height: 700 }");
    expect(getSlideSize(pct)).toMatchObject({ ok: false, reason: expect.stringContaining('100%') });
    const variable = withInit('<section></section>', '{ width: W, height: 700 }');
    expect(getSlideSize(variable).ok).toBe(false);
    expect(getSlideSize(deck('<section></section>')).ok).toBe(false);
  });

  it('a new deck can start at another size', () => {
    const doc = parse(createStarterDeck({ title: 'T', size: { width: 1440, height: 1080 } }));
    expect(getSlideSize(doc)).toMatchObject({ ok: true, width: 1440, preset: { id: '4:3' } });
  });

  it('edits width/height as text, keeping the rest of the script', () => {
    const doc = parse(createStarterDeck({ title: 'T' }));
    const before = scriptOf(doc);
    const r = setSlideSize(doc, { width: 1440, height: 1080 });
    expect(r).toEqual({ ok: true, changed: true, scaled: 0 });
    expect(scriptOf(doc)).toBe(before.replace('width: 1920', 'width: 1440'));
    expect(setSlideSize(doc, { width: 1440, height: 1080 })).toMatchObject({ changed: false });

    const none = withInit('<section></section>', '{\n        hash: true,\n      }');
    setSlideSize(none, { width: 1080, height: 1920 });
    expect(scriptOf(none)).toContain('hash: true,\n        width: 1080,\n        height: 1920,\n');
    expect(setSlideSize(none, { width: 100, height: 100 }).ok).toBe(false);
    expect(setSlideSize(none, { width: 1000.5, height: 1080 }).ok).toBe(false);
  });
});

describe('scaling positioned content', () => {
  const FROM = { width: 1920, height: 1080 };
  const TO = { width: 1440, height: 1080 }; // sx 0.75, sy 1

  it('text per axis, media keep their ratio centred, unknown styles untouched', () => {
    const doc = deck(`<section>
        <h2 style="color: red; position: absolute; left: 200px; top: 100px; width: 800px; transform: rotate(10deg); z-index: 3; --x: 1">T</h2>
        <img src="a.png" style="position: absolute; left: 400px; top: 200px; width: 800px; height: 400px; max-width: none; max-height: none; border: 1px solid">
        <p>flow text stays</p>
      </section>
      <section><h2>Flow slide</h2></section>`);
    const s = getSlideAt(doc, [0])!;
    const flow = getSlideAt(doc, [1])!.outerHTML;
    expect(countPositionedSlides(doc)).toBe(1);
    expect(scaleSlideLayout(s, FROM, TO)).toBe(true);
    const h2 = s.querySelector('h2')!;
    expect(h2.getAttribute('style')).toBe(
      'color: red; position: absolute; left: 150px; top: 100px; width: 600px; transform: rotate(10deg); z-index: 3; --x: 1',
    );
    const img = s.querySelector('img')!;
    // 800×400 × 0.75 = 600×300, centred in the 600×400 per-axis box.
    expect([
      styleNum(img, 'left'),
      styleNum(img, 'top'),
      styleNum(img, 'width'),
      styleNum(img, 'height'),
    ]).toEqual([300, 250, 600, 300]);
    expect(img.getAttribute('style')).toContain('border: 1px solid');
    expect(s.querySelector('p')!.getAttribute('style')).toBeNull();
    expect(getSlideAt(doc, [1])!.outerHTML).toBe(flow);
  });

  it('shapes keep their proportions (squares stay square) and re-render; lines too', () => {
    const doc = deck('<section></section>');
    const s = getSlideAt(doc, [0])!;
    const rect = createFromPreset(
      doc,
      'rect',
      { left: 400, top: 100, width: 400, height: 400 },
      'svg1',
    );
    const line = createFromPreset(
      doc,
      'line',
      { left: 0, top: 0, width: 100, height: 10 },
      'svg2',
      { from: { x: 100, y: 500 }, to: { x: 900, y: 700 } },
    );
    s.append(rect, line);
    scaleSlideLayout(s, FROM, TO);
    // 400×400 × 0.75 = 300×300, centred in the 300×400 per-axis box.
    expect([
      styleNum(rect, 'left'),
      styleNum(rect, 'top'),
      styleNum(rect, 'width'),
      styleNum(rect, 'height'),
    ]).toEqual([300, 150, 300, 300]);
    expect(shapeSvg(rect)!.getAttribute('viewBox')).toBe('0 0 300 300');
    const ends = lineEndsOnCanvas(line)!;
    expect(Math.abs(ends.from.x - 75)).toBeLessThanOrEqual(1);
    expect(Math.abs(ends.to.x - 675)).toBeLessThanOrEqual(1);
    // Uniform 0.75 about the centre of its box (y 500…700 → 525…675).
    expect(Math.abs(ends.from.y - 525)).toBeLessThanOrEqual(1);
    expect(Math.abs(ends.to.y - 675)).toBeLessThanOrEqual(1);
  });

  it('linked scale bars follow their image and keep their thickness', () => {
    const doc = deck('<section></section>');
    const s = getSlideAt(doc, [0])!;
    const img = doc.createElement('img');
    img.setAttribute(
      'style',
      'position: absolute; left: 100px; top: 100px; width: 800px; height: 600px',
    );
    s.append(img);
    setScale(img, 'µm', 200); // 4 px per µm
    const bar = createFromPreset(
      doc,
      'scalebar',
      { left: 600, top: 600, width: 200, height: 8 },
      's',
    );
    s.append(bar);
    linkScaleBar(bar, img);
    expect(readShape(bar)!.value).toBe(50);
    scaleSlideLayout(s, FROM, TO);
    expect(styleNum(img, 'width')).toBe(600); // 3 px per µm now
    expect(styleNum(bar, 'width')).toBe(150);
    expect(styleNum(bar, 'height')).toBe(8);
  });

  it('setSlideSize scales every slide (stacks too) and survives a round trip', () => {
    const doc = withInit(
      `<section><h2 style="position: absolute; left: 960px; top: 540px; width: 400px">A</h2></section>
       <section>
         <section><p style="position: absolute; left: 0px; top: 1000px; width: 1920px">B</p></section>
         <section><p>flow</p></section>
       </section>`,
      '{ width: 1920, height: 1080 }',
    );
    const r = setSlideSize(doc, { width: 1080, height: 1920 });
    expect(r).toEqual({ ok: true, changed: true, scaled: 2 });
    const a = getSlideAt(doc, [0])!.querySelector('h2')!;
    expect([styleNum(a, 'left'), styleNum(a, 'top'), styleNum(a, 'width')]).toEqual([
      540, 960, 225,
    ]);
    const b = getSlideAt(doc, [1, 0])!.querySelector('p')!;
    expect([styleNum(b, 'top'), styleNum(b, 'width')]).toEqual([1778, 1080]);
    const again = parse(serializeDeck(doc));
    expect(serializeDeck(again)).toBe(serializeDeck(doc));
    expect(getSlideSize(again)).toMatchObject({
      width: 1080,
      height: 1920,
      preset: { id: '9:16' },
    });
  });
});

describe('templates and slide sizes', () => {
  it('saves the canvas a template was made on and scales from it on insert', () => {
    const doc = deck(
      '<section><h2 style="position: absolute; left: 144px; top: 108px; width: 1152px">T</h2></section>',
    );
    const t = slideToTemplate(getSlideAt(doc, [0])!, {
      name: 'Mine',
      placeholders: false,
      canvas: { width: 1440, height: 1080 },
    });
    expect(t.getAttribute(TEMPLATE_SIZE_ATTR)).toBe('1440x1080');
    const html = instantiateTemplate(doc, t.outerHTML, { width: 1920, height: 1080 });
    const h2 = parse(`<body>${html}</body>`).querySelector('h2')!;
    expect([styleNum(h2, 'left'), styleNum(h2, 'width')]).toEqual([192, 1536]);
    expect(html).not.toContain(TEMPLATE_SIZE_ATTR);
    // Templates made on 1920×1080 carry no size attribute.
    const plain = slideToTemplate(getSlideAt(doc, [0])!, {
      name: 'Mine',
      placeholders: false,
      canvas: { width: 1920, height: 1080 },
    });
    expect(plain.hasAttribute(TEMPLATE_SIZE_ATTR)).toBe(false);
  });
});
