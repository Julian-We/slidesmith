import { describe, expect, it } from 'vitest';
import {
  addCustomCssLink,
  fillImagePlaceholder,
  findCustomCssLink,
  findEditableBlocks,
  getTheme,
  instantiateTemplate,
  nameFromFile,
  parseTemplate,
  sanitizeFragment,
  serializeDeck,
  setTheme,
  slideToTemplate,
  templateImages,
} from '../src';
import { deck, parse, parser } from './helpers';

const HEAD_LOCAL = `
    <link rel="stylesheet" href="lib/reveal/reset.css">
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/white.css" id="theme">
    <link rel="stylesheet" href="theme/custom.css">
`;

describe('theme', () => {
  it('reads and switches a local theme, changing only the href', () => {
    const doc = deck('<section></section>', HEAD_LOCAL);
    expect(getTheme(doc)).toBe('white');
    const before = serializeDeck(doc);
    setTheme(doc, 'moon');
    expect(getTheme(doc)).toBe('moon');
    expect(serializeDeck(doc)).toBe(
      before.replace('lib/reveal/theme/white.css', 'lib/reveal/theme/moon.css'),
    );
  });

  it('keeps CDN paths and finds the theme without an id', () => {
    const doc = deck(
      '<section></section>',
      '<link rel="stylesheet" href="https://cdn.example/reveal.js@5/dist/reveal.css"><link rel="stylesheet" href="https://cdn.example/reveal.js@5/dist/theme/black.css?v=2">',
    );
    expect(getTheme(doc)).toBe('black');
    setTheme(doc, 'serif');
    expect(doc.querySelectorAll('link')[1]!.getAttribute('href')).toBe(
      'https://cdn.example/reveal.js@5/dist/theme/serif.css',
    );
  });

  it('ignores user CSS in theme/ and inserts a theme link after reveal.css when missing', () => {
    const doc = deck(
      '<section></section>',
      '\n    <link rel="stylesheet" href="lib/reveal/reveal.css">\n    <link rel="stylesheet" href="theme/custom.css">\n',
    );
    expect(getTheme(doc)).toBeNull();
    setTheme(doc, 'sky');
    const links = Array.from(doc.querySelectorAll('link')).map((l) => l.outerHTML);
    expect(links).toEqual([
      '<link rel="stylesheet" href="lib/reveal/reveal.css">',
      '<link rel="stylesheet" href="lib/reveal/theme/sky.css" id="theme">',
      '<link rel="stylesheet" href="theme/custom.css">',
    ]);
    expect(serializeDeck(doc)).toContain(
      'reveal.css">\n    <link rel="stylesheet" href="lib/reveal/theme/sky.css" id="theme">\n',
    );
    expect(() => setTheme(doc, 'nope')).toThrow();
  });

  it('finds and adds the custom.css link', () => {
    const doc = deck('<section></section>', HEAD_LOCAL);
    expect(findCustomCssLink(doc)?.getAttribute('href')).toBe('theme/custom.css');
    const bare = deck(
      '<section></section>',
      '\n    <link rel="stylesheet" href="lib/reveal/reveal.css">\n',
    );
    expect(findCustomCssLink(bare)).toBeNull();
    addCustomCssLink(bare);
    expect(findCustomCssLink(bare)).not.toBeNull();
    addCustomCssLink(bare);
    expect(bare.querySelectorAll('link')).toHaveLength(2);
  });
});

describe('sanitize', () => {
  it('removes scripts, handlers, srcdoc and unsafe URLs, keeps everything else', () => {
    const doc = parse(
      `<div id="r"><script>x()</script><img src="data:image/png;base64,AA" onerror="x()" class="k" style="color: red"><a href=" java\tscript:x()">a</a><a href="data:text/html,x">b</a><iframe srcdoc="<script>x()</script>"></iframe><svg><a xlink:href="javascript:x()"></a></svg><my-el foo="bar"></my-el></div>`,
    );
    const root = doc.getElementById('r')!;
    sanitizeFragment(root);
    expect(root.innerHTML).toBe(
      '<img src="data:image/png;base64,AA" class="k" style="color: red"><a>a</a><a>b</a><iframe></iframe><svg><a></a></svg><my-el foo="bar"></my-el>',
    );
  });
});

describe('templates', () => {
  it('names templates from data-template-name or the file name', () => {
    expect(nameFromFile('03-two-columns.html')).toBe('Two columns');
    expect(nameFromFile('my_logo slide.html')).toBe('My logo slide');
    const t = parseTemplate(
      '<section data-template-name="Agenda"><h2 data-placeholder="Title"></h2><script>x()</script></section>',
      'agenda.html',
      parser,
    );
    expect(t).toEqual({
      ok: true,
      name: 'Agenda',
      html: '<section data-template-name="Agenda"><h2 data-placeholder="Title"></h2></section>',
    });
  });

  it('rejects files without exactly one slide, or with a vertical stack', () => {
    const none = parseTemplate('<p>hi</p>', 'x.html', parser);
    expect(none).toMatchObject({ ok: false, error: expect.stringContaining('0 <section>') });
    const two = parseTemplate('<section></section><section></section>', 'x.html', parser);
    expect(two).toMatchObject({ ok: false, error: expect.stringContaining('2 <section>') });
    const stack = parseTemplate('<section><section></section></section>', 'x.html', parser);
    expect(stack).toMatchObject({ ok: false, error: expect.stringContaining('vertical') });
  });

  it('instantiates: renames taken ids, drops template attributes, scales positions', () => {
    const doc = deck('<section id="intro"><h2>x</h2></section>');
    const html =
      '<section data-template-name="T" id="intro"><h2 id="t" style="position: absolute; left: 120px; top: 80px; width: 1680px"></h2><img src="a.png" style="position: absolute; left: 960px; top: 540px; width: 480px; height: 270px"></section>';
    expect(instantiateTemplate(doc, html)).toBe(
      '<section id="intro-2"><h2 id="t" style="position: absolute; left: 120px; top: 80px; width: 1680px"></h2><img src="a.png" style="position: absolute; left: 960px; top: 540px; width: 480px; height: 270px"></section>',
    );
    const scaled = parse(instantiateTemplate(doc, html, { width: 1280, height: 720 }));
    expect(scaled.querySelector('h2')!.getAttribute('style')).toBe(
      'position: absolute; left: 80px; top: 53px; width: 1120px',
    );
    expect(scaled.querySelector('img')!.getAttribute('style')).toBe(
      'position: absolute; left: 640px; top: 360px; width: 320px; height: 180px; max-width: none; max-height: none',
    );
  });

  it('saves a slide as a template: text becomes prompts, notes are dropped', () => {
    const doc = deck(
      '<section id="s" data-auto-animate><h2 style="position: absolute; left: 1px; top: 2px; width: 3px">Our <b>agenda</b></h2><ul><li>One</li><li></li></ul><pre><code>keep()</code></pre><img src="assets/logo.png"><img src="data:image/png;base64,AA"><aside class="notes">secret</aside></section>',
    );
    const t = slideToTemplate(doc.querySelector('section')!, {
      name: 'Agenda',
      placeholders: true,
    });
    expect(t.outerHTML).toBe(
      '<section data-auto-animate="" data-template-name="Agenda"><h2 style="position: absolute; left: 1px; top: 2px; width: 3px" data-placeholder="Our agenda"></h2><ul><li data-placeholder="One"></li><li></li></ul><pre><code>keep()</code></pre><img src="assets/logo.png"><img src="data:image/png;base64,AA"></section>',
    );
    expect(templateImages(t).map((i) => i.getAttribute('src'))).toEqual(['assets/logo.png']);
    const keep = slideToTemplate(doc.querySelector('section')!, { name: 'A', placeholders: false });
    expect(keep.querySelector('h2')!.innerHTML).toBe('Our <b>agenda</b>');
    // The deck itself is untouched.
    expect(doc.querySelector('aside.notes')).not.toBeNull();
  });

  it('empty text placeholders are editable, image placeholders are not', () => {
    const doc = deck(
      '<section><h2 data-placeholder="Title"></h2><div data-placeholder="Text"></div><div data-ss-image-placeholder="Image"></div></section>',
    );
    const blocks = findEditableBlocks(doc.querySelector('section')!).map((b) => b.outerHTML);
    expect(blocks).toEqual([
      '<h2 data-placeholder="Title"></h2>',
      '<div data-placeholder="Text"></div>',
    ]);
  });

  it('fills an image placeholder, fitting the image into the box', () => {
    const doc = deck(
      '<section><div data-ss-image-placeholder="Image" style="position: absolute; left: 100px; top: 100px; width: 800px; height: 400px; z-index: 3; transform: rotate(5deg)"></div></section>',
    );
    const ph = () => doc.querySelector('[data-ss-image-placeholder]')!;
    const wide = fillImagePlaceholder(ph(), 'assets/w.png', { width: 1600, height: 400 });
    expect(wide.getAttribute('style')).toBe(
      'position: absolute; left: 100px; top: 200px; width: 800px; height: 200px; max-width: none; max-height: none; transform: rotate(5deg); z-index: 3',
    );
    expect(doc.querySelector('[data-ss-image-placeholder]')).toBeNull();
    const doc2 = deck(
      '<section><div data-ss-image-placeholder="" style="position: absolute; left: 0px; top: 0px; width: 800px; height: 400px"></div></section>',
    );
    const tall = fillImagePlaceholder(
      doc2.querySelector('[data-ss-image-placeholder]')!,
      'assets/t.png',
      {
        width: 300,
        height: 600,
      },
    );
    expect(tall.getAttribute('style')).toContain(
      'left: 300px; top: 0px; width: 200px; height: 400px',
    );
    expect(tall.getAttribute('alt')).toBe('');
  });
});
