import { describe, expect, it } from 'vitest';
import { cleanEditedHtml, findEditableBlocks, NODE_ID_ATTR, parseSlidesEdit } from '../src';
import { deck, parse } from './helpers';

describe('findEditableBlocks', () => {
  const doc = deck(`
    <section id="s">
      <h1>Title</h1>
      <p>Para with <b>bold</b></p>
      <ul><li>One</li><li>Two<ul><li>Nested</li></ul></li><li></li></ul>
      <blockquote><p>Quoted</p></blockquote>
      <div class="box">Box text</div>
      <div class="layout"><p>Inside layout</p></div>
      <div class="empty"></div>
      <pre><code>code()</code></pre>
      <svg><text>svg text</text></svg>
      <aside class="notes"><p>Notes</p></aside>
      <div contenteditable="false"><p>Locked</p></div>
      <figure><img src="a.png"><figcaption>Caption</figcaption></figure>
      <p><img src="inline.png"> with image</p>
    </section>
    <section id="stack"><section id="v"><p>Vertical</p></section></section>
  `);

  const texts = (els: Element[]) => els.map((e) => (e.textContent ?? '').trim());

  it('returns leaf text blocks only', () => {
    expect(texts(findEditableBlocks(doc.getElementById('s')!))).toEqual([
      'Title',
      'Para with bold',
      'One',
      'Nested',
      '',
      'Quoted',
      'Box text',
      'Inside layout',
      'Caption',
    ]);
  });

  it('does not reach into nested slides', () => {
    expect(findEditableBlocks(doc.getElementById('stack')!)).toEqual([]);
    expect(texts(findEditableBlocks(doc.getElementById('v')!))).toEqual(['Vertical']);
  });
});

describe('cleanEditedHtml', () => {
  const model = parse('<p><b id="orig" class="x">bold</b> <span class="fragment">frag</span></p>');
  const originals = new Map<string, Element>([
    ['1', model.getElementById('orig')!],
    ['2', model.querySelector('.fragment')!],
  ]);
  const lookup = (id: string) => originals.get(id);
  const edited = (inner: string) => {
    const el = parse(`<p data-ss-node="0" contenteditable="true">${inner}</p>`).querySelector('p')!;
    return cleanEditedHtml(el, lookup);
  };

  it('restores original attributes of existing elements, dropping runtime ones', () => {
    expect(
      edited(
        `<b ${NODE_ID_ATTR}="1" class="x visible" style="color:red">bold!</b> <span ${NODE_ID_ATTR}="2" class="fragment visible current-fragment" data-fragment-index="0">frag</span>`,
      ),
    ).toBe('<b id="orig" class="x">bold!</b> <span class="fragment">frag</span>');
  });

  it('unwraps new spans/fonts and removes new empty inline elements', () => {
    expect(
      edited('A <span style="font-size: 42px">B</span> <font color="red">C</font><b></b>'),
    ).toBe('A B C');
  });

  it('keeps new formatting elements such as <b> and <i>', () => {
    expect(edited('plain <b>new bold</b> and <i>italic</i>')).toBe(
      'plain <b>new bold</b> and <i>italic</i>',
    );
  });

  it('removes a trailing <br> placeholder but keeps inner line breaks', () => {
    expect(edited('line 1<br>line 2<br>')).toBe('line 1<br>line 2');
    expect(edited('<br>')).toBe('');
  });

  it('turns typed non-breaking spaces into spaces but keeps deliberate ones', () => {
    expect(edited('Hello&nbsp;')).toBe('Hello ');
    expect(edited('&nbsp;Hello')).toBe(' Hello');
    expect(edited('a&nbsp; b')).toBe('a  b');
    expect(edited('Kitchen&nbsp;Sink')).toBe('Kitchen&nbsp;Sink');
    expect(edited('<b>x</b>&nbsp;<i>y</i>')).toBe('<b>x</b>&nbsp;<i>y</i>');
  });

  it('does not modify the edited element', () => {
    const el = parse('<p data-ss-node="0">x&nbsp;<br></p>').querySelector('p')!;
    cleanEditedHtml(el, lookup);
    expect(el.innerHTML).toBe('x&nbsp;<br>');
  });
});

describe('parseSlidesEdit', () => {
  const doc = deck('<section></section>');

  it('accepts one or more sections with comments and whitespace between them', () => {
    const r = parseSlidesEdit(
      '\n<section data-x="1"><h2>A</h2></section>\n<!-- c -->\n<section><section>V</section></section>\n',
      doc,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.sections).toHaveLength(2);
      expect(r.sections[0]!.ownerDocument).toBe(doc);
      expect(r.sections[0]!.getAttribute('data-x')).toBe('1');
    }
  });

  it('rejects text or other elements outside sections, and empty input', () => {
    expect(parseSlidesEdit('<section></section> stray', doc)).toMatchObject({ ok: false });
    expect(parseSlidesEdit('<div></div>', doc)).toMatchObject({ ok: false });
    expect(parseSlidesEdit('  ', doc)).toMatchObject({ ok: false });
  });
});
