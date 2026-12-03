import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addAnimStep,
  chooseSvgPrefix,
  duplicateElement,
  duplicateSlide,
  fragmentSteps,
  importSvg,
  isOutsideDeckUrl,
  isNativeFade,
  listAnimSteps,
  moveAnimStep,
  readAnim,
  removeAnimStep,
  runsOf,
  sanitizeSvg,
  scopeSvgCss,
  serializeDeck,
  setFragmentOrder,
  stepLabel,
  svgLayerTree,
  svgNaturalSize,
  updateAnimStep,
  validateAnim,
  parseSvgSource,
  type AnimStep,
} from '../src';
import { deck, parse, parser } from './helpers';

const embryo = readFileSync(new URL('../../../tests/fixtures/embryo.svg', import.meta.url), 'utf8');

function inline(doc: Document, section: Element, text = embryo, src = 'assets/embryo.svg') {
  const r = importSvg(doc, text, parser, { prefix: chooseSvgPrefix(doc, section, src), src });
  if (!r.ok) throw new Error(r.reason);
  section.append(r.svg);
  return r.svg;
}

describe('SVG import', () => {
  it('prefixes ids, generates child ids, keeps editor namespaces, survives a round trip', () => {
    const doc = deck('<section id="s"></section>');
    const section = doc.getElementById('s')!;
    const svg = inline(doc, section);
    expect(svg.getAttribute('data-ss-svg')).toBe('svg1');
    expect(svg.getAttribute('data-ss-src')).toBe('assets/embryo.svg');
    expect(svg.querySelector('#svg1-PGCs')).not.toBeNull();
    expect(svg.querySelector('#svg1-PGCs--1')?.localName).toBe('ellipse');
    expect(svg.hasAttribute('width')).toBe(false);
    expect(svg.getAttribute('viewBox')).toBe('0 0 1449 588');
    const html = serializeDeck(doc);
    expect(html).toContain('xmlns:affinity="https://www.affinity.studio/"');
    // Stable after a save/load cycle.
    expect(serializeDeck(parse(html))).toBe(html);
    const tree = svgLayerTree(parse(html).querySelector('svg')!);
    expect(tree.groups.map((g) => g.name)).toEqual(['embryo', 'PGCs']);
    expect(tree.groups[1]!.children.map((c) => c.name).slice(0, 2)).toEqual(['PGCs--1', 'PGCs--2']);
    expect(
      svgNaturalSize(
        parseSvgSource(embryo, parser).ok
          ? (parseSvgSource(embryo, parser) as { svg: Element }).svg
          : svg,
      ),
    ).toEqual({ width: 1449, height: 588 });
  });

  it('sanitizes scripts, handlers, external references; keeps internal ones', () => {
    const src = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" onload="x()">
      <script>alert(1)</script><foreignObject><div>x</div></foreignObject>
      <style>@import url(http://evil/x.css); .a { fill: url(http://evil/p.svg#g); } .b { fill: url(#grad) }</style>
      <defs><linearGradient id="grad"/></defs>
      <a href="javascript:alert(1)"><rect id="r" class="b" fill="url(#grad)" onclick="y()"/></a>
      <use xlink:href="#r"/><use href="other.svg#r"/>
      <image href="data:image/png;base64,AAAA"/><image href="http://evil/x.png"/>
      <set attributeName="href" to="javascript:alert(1)"/>
    </svg>`;
    const parsed = parseSvgSource(src, parser);
    if (!parsed.ok) throw new Error(parsed.reason);
    sanitizeSvg(parsed.svg);
    const out = parsed.svg.outerHTML;
    expect(out).not.toMatch(/script|foreignObject|onload|onclick|javascript|evil|@import|<set/i);
    expect(out).toContain('fill="url(#grad)"');
    expect(out).toContain('xlink:href="#r"');
    expect(out).toContain('href="data:image/png;base64,AAAA"');
    expect(out).toContain('.b { fill: url(#grad) }');
  });

  it('recognises file references outside the deck folder', () => {
    for (const src of ['/Users/x/a.svg', 'file:///tmp/a.svg', '../a.svg', '..']) {
      expect(isOutsideDeckUrl(src)).toBe(true);
    }
    for (const src of ['assets/a.svg', './a.svg', '//cdn/a.svg', 'https://x/a.svg', 'a..svg']) {
      expect(isOutsideDeckUrl(src)).toBe(false);
    }
  });

  it('scopes <style> rules to the SVG and renames id selectors', () => {
    const css = scopeSvgCss(
      '.st0{fill:red} #a, rect { stroke: url(#g) } @media print { .x { fill: blue } } @font-face { font-family: f }',
      'svg2',
      new Map([
        ['a', 'svg2-a'],
        ['g', 'svg2-g'],
      ]),
    );
    expect(css).toBe(
      '[data-ss-svg="svg2"] .st0 {fill:red} [data-ss-svg="svg2"] #svg2-a, [data-ss-svg="svg2"] rect { stroke: url(#svg2-g) } @media print { [data-ss-svg="svg2"] .x { fill: blue } } @font-face { font-family: f }',
    );
  });

  it('reuses the prefix on other slides; per-copy ids for referenced definitions', () => {
    const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"/></defs><g id="cells"><rect fill="url(#g)"/></g></svg>`;
    const doc = deck('<section id="a"></section><section id="b"></section>');
    const a = inline(doc, doc.getElementById('a')!, src, 'assets/x.svg');
    expect(a.innerHTML).toContain('url(#svg1-g)');
    const b = inline(doc, doc.getElementById('b')!, src, 'assets/x.svg');
    expect(b.getAttribute('data-ss-svg')).toBe('svg1');
    // A second copy on the same slide gets a new prefix.
    expect(chooseSvgPrefix(doc, doc.getElementById('b')!, 'assets/x.svg')).toBe('svg2');

    // Duplicating a slide keeps group ids but makes referenced definitions unique.
    const doc2 = deck('<section id="a"></section>');
    inline(doc2, doc2.getElementById('a')!, src, 'assets/x.svg');
    duplicateSlide(doc2, [0]);
    const [s1, s2] = Array.from(doc2.querySelectorAll('svg'));
    expect(s2!.querySelector('g')!.id).toBe('svg1-cells');
    expect(s2!.querySelector('linearGradient')!.id).toBe('svg1-g--c2');
    expect(s2!.querySelector('rect')!.getAttribute('fill')).toBe('url(#svg1-g--c2)');
    expect(s1!.querySelector('rect')!.getAttribute('fill')).toBe('url(#svg1-g)');

    // Duplicating the SVG element on its slide: a new prefix.
    const copy = duplicateElement(s1!);
    expect(copy.getAttribute('data-ss-svg')).toBe('svg2');
    expect(copy.querySelector('g')!.id).toBe('svg2-cells');
    expect(copy.querySelector('rect')!.getAttribute('fill')).toBe('url(#svg2-g)');
  });
});

describe('animation format', () => {
  const step = (s: Partial<AnimStep>): AnimStep =>
    ({ id: 'a1', target: 'svg1-PGCs', trigger: 'click', type: 'appear', ...s }) as AnimStep;

  it('validates steps and drops unknown keys', () => {
    expect(validateAnim({ version: 1, steps: [step({ x: 1 } as never)] })).toEqual({
      ok: true,
      value: { version: 1, steps: [step({})] },
    });
    const bad = validateAnim({
      version: 1,
      steps: [
        step({ type: 'move' }),
        step({ id: 'a2', type: 'color', fill: 'url(javascript:x)' }),
        step({ id: 'a3', easing: 'steps(2)' }),
        step({ id: 'a1' }),
      ],
    });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.errors).toEqual([
      'step 1: move needs by: [dx, dy]',
      'step 2: invalid fill',
      'step 3: invalid easing',
    ]);
    expect(validateAnim({ version: 2, steps: [] }).ok).toBe(false);
  });

  it('groups runs and recognises native fades', () => {
    const steps = [
      step({ id: 'a1' }),
      step({ id: 'a2', trigger: 'with-previous', type: 'move', by: [1, 2] }),
      step({ id: 'a3', trigger: 'entry', type: 'highlight' }),
      step({ id: 'a4', trigger: 'after-previous', type: 'scale', to: 2 }),
    ];
    expect(runsOf(steps).map((r) => [r.trigger, r.steps.map((s) => s.id)])).toEqual([
      ['click', ['a1', 'a2']],
      ['entry', ['a3', 'a4']],
    ]);
    expect(isNativeFade(step({}))).toBe(true);
    expect(isNativeFade(step({}), steps[1])).toBe(false);
    expect(isNativeFade(step({ each: true }))).toBe(false);
    expect(isNativeFade(step({ duration: 900 }))).toBe(false);
  });
});

describe('animation model', () => {
  function slide() {
    const doc = deck(`
        <section id="s">
          <h2 class="fragment">Title</h2>
        </section>`);
    const section = doc.getElementById('s')!;
    const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g id="cells"><circle/><circle/></g><g id="gut"/></svg>`;
    const r = importSvg(doc, src, parser, { prefix: 'svg1', src: null });
    if (!r.ok) throw new Error();
    section.querySelector('h2')!.after(r.svg);
    return { doc, section };
  }
  const labels = (section: Element) =>
    fragmentSteps(section).map((s) => s.items.map((it) => stepLabel(it)).join(' + '));

  it('adds native fades and runtime steps; they interleave with text fragments', () => {
    const { section } = slide();
    const native = addAnimStep(section, { target: 'svg1-gut', trigger: 'click', type: 'appear' });
    expect(native).toBe('native:svg1-gut');
    expect(section.querySelector('#svg1-gut')!.getAttribute('class')).toBe('fragment');
    const a1 = addAnimStep(section, {
      target: 'svg1-cells',
      trigger: 'click',
      type: 'move',
      by: [-10, 0],
      each: true,
      stagger: 150,
    });
    addAnimStep(section, {
      target: 'svg1-gut',
      trigger: 'with-previous',
      type: 'highlight',
      style: 'glow',
    });
    addAnimStep(section, { target: 'svg1-cells', trigger: 'entry', type: 'opacity', to: 0.5 });
    expect(a1).toBe('a1');
    expect(labels(section)).toEqual(['Title', 'gut: Appear', 'cells: Move (+1)']);
    expect(section.querySelector('[data-svg-step]')!.outerHTML).toBe(
      '<span class="fragment" data-svg-step="a1" hidden=""></span>',
    );
    // JSON in play order: the entry run first.
    expect(readAnim(section).data.steps.map((s) => s.id)).toEqual(['a3', 'a1', 'a2']);
    expect(listAnimSteps(section).map((it) => it.step.id)).toEqual([
      'a3',
      'native:svg1-gut',
      'a1',
      'a2',
    ]);
    expect(section.outerHTML).toContain('<script type="application/json" class="ss-anim">\n');
  });

  it('converts between native and runtime in place; removes; reorders', () => {
    const { section } = slide();
    addAnimStep(section, { target: 'svg1-gut', trigger: 'click', type: 'appear' });
    addAnimStep(section, { target: 'svg1-cells', trigger: 'click', type: 'disappear' });
    expect(labels(section)).toEqual(['Title', 'gut: Appear', 'cells: Disappear']);
    // Giving the gut fade a duration makes it a runtime step at the same position.
    const id = updateAnimStep(section, 'native:svg1-gut', {
      id: 'x',
      target: 'svg1-gut',
      trigger: 'click',
      type: 'appear',
      duration: 900,
    });
    expect(id).toBe('a1');
    expect(section.querySelector('#svg1-gut')!.hasAttribute('class')).toBe(false);
    expect(labels(section)).toEqual(['Title', 'gut: Appear', 'cells: Disappear']);
    // And back.
    expect(
      updateAnimStep(section, 'a1', {
        id: 'a1',
        target: 'svg1-gut',
        trigger: 'click',
        type: 'appear',
      }),
    ).toBe('native:svg1-gut');
    expect(readAnim(section).data.steps).toEqual([]);
    expect(labels(section)).toEqual(['Title', 'gut: Appear', 'cells: Disappear']);
    // Move the cells step before the title.
    moveAnimStep(section, 'native:svg1-cells', -1);
    moveAnimStep(section, 'native:svg1-cells', -1);
    expect(labels(section)).toEqual(['cells: Disappear', 'Title', 'gut: Appear']);
    removeAnimStep(section, 'native:svg1-cells');
    removeAnimStep(section, 'native:svg1-gut');
    expect(labels(section)).toEqual(['Title']);
    expect(section.querySelector('script, [data-svg-step], [data-fragment-index]')).toBeNull();
  });

  it('a removed run start hands its click to the first follower; build order sync', () => {
    const { section } = slide();
    addAnimStep(section, { target: 'svg1-cells', trigger: 'click', type: 'scale', to: 2 });
    addAnimStep(section, { target: 'svg1-gut', trigger: 'after-previous', type: 'rotate', to: 45 });
    addAnimStep(section, { target: 'svg1-gut', trigger: 'click', type: 'opacity', to: 0.2 });
    removeAnimStep(section, 'a1');
    expect(readAnim(section).data.steps.map((s) => [s.id, s.trigger])).toEqual([
      ['a2', 'click'],
      ['a3', 'click'],
    ]);
    expect(labels(section)).toEqual(['Title', 'gut: Rotate', 'gut: Opacity']);
    // Reordering in the build order reorders the JSON too.
    const steps = fragmentSteps(section);
    setFragmentOrder(section, [steps[2]!, steps[0]!, steps[1]!]);
    moveAnimStep(section, 'a3', 1); // a no-op move that syncs (a3 is already first)
    moveAnimStep(section, 'a3', -1);
    expect(readAnim(section).data.steps.map((s) => s.id)).toEqual(['a3', 'a2']);
  });
});
