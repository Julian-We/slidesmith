import { describe, expect, it } from 'vitest';
import {
  addAnimStep,
  applyAiAnimation,
  getSlideAt,
  KEEP_TAG,
  listAnimSteps,
  notesHtmlForAi,
  outlineOf,
  prepareSlideForAi,
  readAnim,
  restoreFromAi,
  sanitizeNotesHtml,
  serializeDeck,
  slideTextForAi,
  svgSummaryForAi,
  validateAiAnimation,
} from '../src';
import { deck } from './helpers';

const SVG = `<svg data-ss-svg="svg1" data-ss-src="assets/embryo.svg" viewBox="0 0 100 100" style="position: absolute; left: 100px; top: 200px; width: 600px; height: 600px">
            <defs><linearGradient id="svg1-grad"><stop offset="0" stop-color="red"/></linearGradient></defs>
            <g id="svg1-heart"><circle cx="20" cy="20" r="5" fill="url(#svg1-grad)"/></g>
            <g id="svg1-PGCs"><circle id="svg1-PGCs--1" cx="50" cy="50" r="2"/><circle id="svg1-PGCs--2" cx="55" cy="50" r="2"/></g>
            <path id="svg1-gut" d="M 10 90 L 90 90" fill="none"/>
          </svg>`;

const SHAPE = `<div data-ss-shape='{"v":1,"type":"rect","radius":0}' style="position: absolute; left: 1200px; top: 300px; width: 320px; height: 200px"><svg data-ss-svg="svg2" viewBox="0 0 320 200" style="position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible"><g id="svg2-shape" style="fill: var(--r-link-color, #2a76dd); stroke: none"><path d="M 0 0 L 320 0 L 320 200 L 0 200 Z"/></g></svg><div data-ss-shape-text style="position: absolute; inset: 0">Box</div></div>`;

function setup() {
  const doc = deck(`
        <section id="s1" data-background-color="#fff" data-custom="keep">
          <h2 style="position: absolute; left: 100px; top: 60px; width: 1200px">Embryo</h2>
          ${SVG}
          ${SHAPE}
          <style>.mine { color: red }</style>
          <aside class="notes"><p>My notes</p></aside>
        </section>
        <section><h2>Next slide</h2></section>`);
  const section = getSlideAt(doc, [0])!;
  addAnimStep(section, { target: 'svg1-PGCs', trigger: 'click', type: 'move', by: [10, 0] });
  addAnimStep(section, { target: 'svg1-heart', trigger: 'entry', type: 'appear', duration: 400 });
  return { doc, section, svg: section.querySelector('svg')! };
}

describe('AI slide edits: prepare', () => {
  it('replaces SVGs and shapes by stubs and leaves out notes, styles, anim and placeholders', () => {
    const { section } = setup();
    const h2 = section.querySelector('h2')!;
    const { html, kept } = prepareSlideForAi(section, h2);
    expect(kept.size).toBe(2);
    expect(html).toContain(`<${KEEP_TAG} data-k="k1" data-kind="svg" data-label="embryo.svg"`);
    expect(html).toContain(
      'style="position: absolute; left: 100px; top: 200px; width: 600px; height: 600px"',
    );
    expect(html).toContain('data-kind="shape" data-label="rect: &quot;Box&quot;"');
    expect(html).toContain(
      '<h2 style="position: absolute; left: 100px; top: 60px; width: 1200px" data-ai-focus="">',
    );
    for (const gone of ['<svg', 'My notes', 'ss-anim', 'data-svg-step', '.mine', 'circle']) {
      expect(html).not.toContain(gone);
    }
    // The deck itself is untouched.
    expect(section.querySelector('[data-ai-focus]')).toBeNull();
  });

  it('lists the outline with the current slide marked', () => {
    const { doc, section } = setup();
    expect(outlineOf(doc, section)).toBe('→ 1. Embryo\n  2. Next slide');
  });
});

describe('AI slide edits: restore', () => {
  it('restores stubs byte for byte, applies moved boxes and re-attaches notes/anim/styles', () => {
    const { doc, section } = setup();
    const svgBefore = section.querySelector('svg')!.innerHTML;
    const { html, kept } = prepareSlideForAi(section);
    // The AI rewrites the title, moves the SVG stub, keeps the shape stub and adds a fragment.
    const answer =
      '```html\n' +
      html
        .replace(
          'Embryo</h2>',
          'Early embryo</h2><p class="fragment" style="position: absolute; left: 100px; top: 900px; width: 800px">PGCs migrate</p>',
        )
        .replace('left: 100px; top: 200px', 'left: 800px; top: 200px') +
      '\n```';
    const r = restoreFromAi(doc, answer, kept, section);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.section;
    expect(s.querySelector('h2')!.textContent).toBe('Early embryo');
    const svg = s.querySelector('svg[data-ss-svg="svg1"]')!;
    expect(svg.innerHTML).toBe(svgBefore);
    expect(svg.getAttribute('style')).toContain('left: 800px');
    expect(s.querySelector('[data-ss-shape] [data-ss-shape-text]')!.textContent).toBe('Box');
    expect(s.querySelector('aside.notes')!.textContent!.trim()).toBe('My notes');
    expect(s.querySelector('style')!.textContent).toContain('.mine');
    expect(readAnim(s).data.steps.map((x) => x.target)).toEqual(['svg1-heart', 'svg1-PGCs']);
    expect(s.querySelectorAll('[data-svg-step]')).toHaveLength(1);
    expect(s.getAttribute('data-custom')).toBe('keep');
    expect(s.getAttribute('data-background-color')).toBe('#fff');
    expect(s.querySelector('[data-ai-focus], ss-keep')).toBeNull();
  });

  it('prunes the steps of a deleted SVG and takes allowed section attributes from the AI', () => {
    const { doc, section } = setup();
    const { html, kept } = prepareSlideForAi(section);
    const answer = html
      .replace(/<ss-keep data-k="k1"[^>]*><\/ss-keep>/, '')
      .replace(
        'data-background-color="#fff"',
        'data-background-color="#123456" data-transition="zoom" onclick="x()"',
      );
    const r = restoreFromAi(doc, answer, kept, section);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.section.querySelector('svg[data-ss-svg="svg1"]')).toBeNull();
    expect(readAnim(r.section).data.steps).toEqual([]);
    expect(r.section.querySelector('script.ss-anim, [data-svg-step]')).toBeNull();
    expect(r.section.getAttribute('data-background-color')).toBe('#123456');
    expect(r.section.getAttribute('data-transition')).toBe('zoom');
    expect(r.section.hasAttribute('onclick')).toBe(false);
  });

  it('sanitizes and rejects bad answers', () => {
    const { doc, section } = setup();
    const { kept } = prepareSlideForAi(section);
    const bad = (answer: string) => restoreFromAi(doc, answer, kept, section);
    expect(bad('Sorry, I cannot.')).toEqual({
      ok: false,
      reason: 'The answer contains no <section>.',
    });
    expect(bad('<section><p>a</p></section><section><p>b</p></section>').ok).toBe(false);
    expect(bad('<section><section><p>a</p></section></section>').ok).toBe(false);
    expect(bad('<section>  </section>').ok).toBe(false);
    const r = restoreFromAi(
      doc,
      '<section><h2 onmouseover="x()">Hi</h2><script>alert(1)</script><style>h2{}</style><img src="https://example.com/a.png"><a href="javascript:x()">l</a><ss-keep data-k="k9"></ss-keep><ss-keep data-k="k2"/><p>after</p></section>',
      kept,
      section,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const html = r.section.innerHTML;
    for (const gone of ['onmouseover', 'alert(1)', 'h2{}', 'example.com', 'javascript:', 'k9']) {
      expect(html).not.toContain(gone);
    }
    // A self-closed stub does not swallow what follows.
    expect(r.section.querySelector('[data-ss-shape] + p')?.textContent).toBe('after');
  });

  it('a new slide copies kept SVGs with per-copy definitions and serializes cleanly', () => {
    const { doc, section } = setup();
    const { html, kept } = prepareSlideForAi(section);
    const answer = html
      .replace(/<h2[^>]*>Embryo<\/h2>/, '<h2>Later</h2>')
      .replace(/<ss-keep data-k="k2"[^>]*><\/ss-keep>/, '');
    const r = restoreFromAi(doc, answer, kept, null, { copy: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const svg = r.section.querySelector('svg')!;
    expect(svg.querySelector('linearGradient')!.id).toMatch(/^svg1-grad--c\d+$/);
    expect(svg.querySelector('#svg1-PGCs')).not.toBeNull();
    expect(r.section.querySelector('aside.notes, script')).toBeNull();
    expect(r.section.hasAttribute('id')).toBe(false);
    section.after(r.section);
    expect(serializeDeck(doc)).toContain('<h2>Later</h2>');
  });
});

describe('AI notes', () => {
  it('extracts slide text and current notes, sanitizes AI notes', () => {
    const { doc, section } = setup();
    expect(slideTextForAi(section)).toBe('Embryo\nBox');
    expect(notesHtmlForAi(section)).toBe('<p>My notes</p>');
    expect(
      sanitizeNotesHtml(
        doc,
        '```html\n<p class="x" onclick="y()">Say <b>this</b> <span>first</span></p><script>z()</script><ul><li><a href="#">one</a></li></ul>\n```',
      ),
    ).toBe('<p>Say <b>this</b> first</p><ul><li>one</li></ul>');
    expect(sanitizeNotesHtml(doc, 'Just text')).toBe('<p>Just text</p>');
  });
});

describe('AI animations', () => {
  const measure = {
    bbox: (el: Element) =>
      el.id === 'svg1-PGCs' ? ([48, 48, 9, 4] as [number, number, number, number]) : null,
    samples: (el: Element) =>
      el.id === 'svg1-gut'
        ? ([
            [10, 90],
            [90, 90],
          ] as [number, number][])
        : null,
  };

  it('summarises groups, paths and current steps with original ids', () => {
    const { section, svg } = setup();
    const sum = svgSummaryForAi(section, svg, measure);
    expect(sum.viewBox).toBe('0 0 100 100');
    expect(sum.groups).toEqual([
      { id: 'heart', parent: null, children: 0, bbox: null },
      { id: 'PGCs', parent: null, children: 2, bbox: [48, 48, 9, 4] },
    ]);
    expect(sum.paths).toEqual([
      {
        id: 'gut',
        drawn: false,
        points: [
          [10, 90],
          [90, 90],
        ],
      },
    ]);
    expect(sum.steps.map((s) => s.target)).toEqual(['heart', 'PGCs']);
    expect(JSON.stringify(sum)).not.toContain('"id":"a');
  });

  it('validates proposals: ids mapped, unknown targets and bad path data rejected', () => {
    const { svg } = setup();
    const ok = validateAiAnimation(
      {
        steps: [
          {
            target: 'PGCs',
            trigger: 'click',
            type: 'path',
            path: 'route',
            each: true,
            stagger: 200,
          },
          { target: 'heart', trigger: 'after-previous', type: 'loop', loop: 'pulse' },
          { target: 'PGCs', trigger: 'click', type: 'path', path: 'gut' },
        ],
        paths: [{ name: 'route', d: 'M 50 50 Q 30 80 10 90' }],
        note: 'One by one.',
      },
      svg,
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.value.steps[0]).toMatchObject({ target: 'svg1-PGCs', path: 'new:route', each: true });
    expect(ok.value.steps[2]!.path).toBe('svg1-gut');
    expect(ok.value.paths[0]!.d).toMatch(/^M 50 50 C [\d. ]+ 10 90$/);
    expect(
      validateAiAnimation(
        { steps: [{ target: 'liver', trigger: 'click', type: 'appear' }], paths: [] },
        svg,
      ),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('liver') });
    expect(
      validateAiAnimation(
        { steps: [{ target: 'heart', trigger: 'click', type: 'move' }], paths: [] },
        svg,
      ).ok,
    ).toBe(false);
    expect(
      validateAiAnimation({ steps: [], paths: [{ name: 'x', d: 'M 0 0 A 1 1 0 0 0 5 5' }] }, svg)
        .ok,
    ).toBe(false);
  });

  it('applies a proposal: replaces the SVG steps, adds the new path, keeps it playable', () => {
    const { section, svg } = setup();
    const v = validateAiAnimation(
      {
        steps: [
          { target: 'heart', trigger: 'click', type: 'appear' },
          {
            target: 'PGCs',
            trigger: 'click',
            type: 'path',
            path: 'route',
            each: true,
            stagger: 150,
          },
        ],
        paths: [{ name: 'route', d: 'M 50 50 L 10 90' }],
      },
      svg,
    );
    if (!v.ok) throw new Error(v.reason);
    applyAiAnimation(section, svg, v.value);
    const items = listAnimSteps(section);
    expect(items.map((it) => it.step.type)).toEqual(['appear', 'path']);
    // The lone click fade became a native fragment on the group.
    expect(svg.querySelector('#svg1-heart')!.classList.contains('fragment')).toBe(true);
    const drawn = svg.querySelector('[data-ss-motion-path]')!;
    expect(drawn.getAttribute('d')).toBe('M 50 50 L 10 90');
    expect(readAnim(section).data.steps[0]).toMatchObject({ path: drawn.id, each: true });
    expect(section.querySelectorAll('[data-svg-step]')).toHaveLength(1);
  });
});
