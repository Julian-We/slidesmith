import { describe, expect, it } from 'vitest';
import {
  copyName,
  createImagePlaceholder,
  createStarterDeck,
  getSlidesContainer,
  placeholderPrompt,
  readBox,
  serializeDeck,
  setTextPlaceholder,
  templateDocument,
  templateFromSection,
} from '../src';
import { deck, parse } from './helpers';

const TEMPLATE = `<section data-template-name="Title" class="t">
  <h1 data-placeholder="Title" style="position: absolute; left: 192px; top: 108px; width: 960px"></h1>
  <img src="data:image/png;base64,AAAA" data-asset-name="a.png" alt="" style="position: absolute; left: 960px; top: 540px; width: 480px; height: 270px; max-width: none; max-height: none">
</section>`;

describe('template mode', () => {
  it('builds a document with the deck head and only the template, at the deck size', () => {
    const doc = parse(
      createStarterDeck({ title: 'Deck', size: { width: 1440, height: 1080 } }).replace(
        '</section>',
        '</section><section><h2>Two</h2></section>',
      ),
    );
    const before = getSlidesContainer(doc)!.querySelectorAll(':scope > section').length;
    const t = templateDocument(doc, TEMPLATE, { width: 1440, height: 1080 });
    const slides = getSlidesContainer(t)!;
    const sections = slides.querySelectorAll(':scope > section');
    expect(sections).toHaveLength(1);
    const section = sections[0]!;
    expect(section.getAttribute('class')).toBe('t');
    expect(section.hasAttribute('data-template-name')).toBe(false);
    expect(readBox(section.querySelector('h1')!)).toMatchObject({ left: 144, width: 720 });
    // Head and init script kept; the deck itself untouched.
    expect(t.head.innerHTML).toBe(doc.head.innerHTML);
    expect(serializeDeck(t)).toContain('width: 1440');
    expect(getSlidesContainer(doc)!.querySelectorAll(':scope > section')).toHaveLength(before);
  });

  it('writes template markup without scripts, steps, notes or ids', () => {
    const d = deck(`<section id="s1" data-transition="fade">
      <h1 data-placeholder="Title"></h1>
      <p>Kept text</p>
      <span class="fragment" data-fragment-index="0" data-svg-step="x"></span>
      <script type="application/json" class="ss-anim">{"version":1,"steps":[]}</script>
      <aside class="notes">Notes</aside>
    </section>`);
    const t = templateFromSection(d.querySelector('section')!, {
      name: 'Mine',
      canvas: { width: 1440, height: 1080 },
    });
    expect(t.getAttribute('data-template-name')).toBe('Mine');
    expect(t.getAttribute('data-template-size')).toBe('1440x1080');
    expect(t.getAttribute('data-transition')).toBe('fade');
    expect(t.hasAttribute('id')).toBe(false);
    expect(t.outerHTML).not.toMatch(/<script|data-svg-step|notes/);
    expect(t.querySelector('h1')!.getAttribute('data-placeholder')).toBe('Title');
    expect(t.querySelector('p')!.textContent).toBe('Kept text');
    const plain = templateFromSection(d.querySelector('section')!, {
      name: 'Mine',
      canvas: { width: 1920, height: 1080 },
    });
    expect(plain.hasAttribute('data-template-size')).toBe(false);
  });

  it('turns text into a placeholder and back', () => {
    const d = deck('<section><h2>Speaker <b>name</b></h2></section>');
    const h2 = d.querySelector('h2')!;
    expect(placeholderPrompt(h2)).toBe('Speaker name');
    setTextPlaceholder(h2, placeholderPrompt(h2));
    expect(h2.outerHTML).toBe('<h2 data-placeholder="Speaker name"></h2>');
    setTextPlaceholder(h2, 'Who');
    expect(h2.getAttribute('data-placeholder')).toBe('Who');
    setTextPlaceholder(h2, null);
    expect(h2.outerHTML).toBe('<h2>Who</h2>');
    expect(placeholderPrompt(d.createElement('p'))).toBe('Text');
  });

  it('creates an image placeholder box and copy names', () => {
    const d = deck('<section></section>');
    const box = createImagePlaceholder(d, { width: 1920, height: 1080 });
    expect(box.getAttribute('data-ss-image-placeholder')).toBe('Image');
    expect(readBox(box)).toMatchObject({ left: 576, top: 324, width: 768, height: 432 });
    expect(copyName('Title', [])).toBe('Title (copy)');
    expect(copyName('Title', ['title (copy)'])).toBe('Title (copy 2)');
    expect(copyName('Title (copy)', ['Title (copy)', 'Title (copy 2)'])).toBe('Title (copy 3)');
  });
});
