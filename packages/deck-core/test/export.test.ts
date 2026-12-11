import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  concatBytes,
  createStarterDeck,
  createZip,
  crc32,
  cssUrls,
  exportFolder,
  exportSingleFile,
  katexConfig,
  mathPluginKind,
  platformDeflateRaw,
  removePlugins,
  resolveDeckUrl,
  rewriteCssUrls,
  serializeDeck,
  setThemeBlock,
  toBase64,
  type ExportLoader,
} from '../src';
import { parse, parser } from './helpers';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A starter deck with an image, a background image, an external picture, math and code. */
function richDeck(extra = ''): string {
  const html = createStarterDeck({ title: 'Export test' });
  return html.replace(
    /<section>[\s\S]*?<\/section>/,
    () => `<section data-background-image="assets/bg%20one.jpg">
          <h1>Title with $x^2$</h1>
          <img src="assets/cells.png" srcset="assets/cells.png 1x, assets/cells@2x.png 2x" alt="">
          <img src="https://example.org/remote.png" alt="">
          <img src="/Users/someone/outside.png" alt="">
          <div style="background: url('assets/tile.png')">tile</div>
          <pre><code class="language-js">const a = '$not math$';</code></pre>
          <svg data-ss-svg="svg1" viewBox="0 0 10 10"><g id="svg1-a" fill="url(#svg1-g)"><circle r="1"/></g></svg>
          ${extra}
          <aside class="notes">Notes</aside>
        </section>`,
  );
}

const FILES: Record<string, string> = {
  'lib/reveal/reset.css': 'html{}',
  'lib/reveal/reveal.css': '.reveal{}',
  'lib/reveal/theme/white.css':
    "@import url('fonts/source-sans.css'); .reveal{font-family:x} /* url(ignored.png) */",
  'lib/reveal/theme/fonts/source-sans.css': '@font-face{src:url(source-sans.woff)}',
  'lib/reveal/theme/fonts/source-sans.woff': 'WOFF',
  'lib/reveal/plugin/highlight/monokai.css': '.hljs{}',
  'theme/custom.css':
    '[data-placeholder]:empty{display:none} .reveal{background:url(../assets/paper.png)}',
  'assets/paper.png': 'PAPER',
  'assets/cells.png': 'PNG-CELLS',
  'assets/cells@2x.png': 'PNG-CELLS-2X',
  'assets/bg one.jpg': 'JPEG-BG',
  'assets/tile.png': 'TILE',
  'assets/unused.png': 'UNUSED',
  'assets/original.tif': 'TIFF',
  'lib/reveal/reveal.js': 'window.Reveal={};',
  'lib/reveal/plugin/highlight.js': 'window.RevealHighlight={};',
  'lib/reveal/plugin/math.js': 'window.RevealMath={KaTeX:{}};',
  'lib/reveal/plugin/notes.js': 'window.RevealNotes={}; "</script>"',
  'lib/svg-anim/svg-anim.js': 'window.SlidesmithSvgAnim={};',
  'lib/katex/dist/katex.min.css':
    '@font-face{src:url(fonts/KaTeX_Main-Regular.woff2) format("woff2")}',
  'lib/katex/dist/fonts/KaTeX_Main-Regular.woff2': 'WOFF2',
  'lib/katex/dist/katex.min.js': 'window.katex={};',
  'lib/katex/dist/contrib/auto-render.min.js': 'window.renderMathInElement=()=>{};',
};

const requested: string[] = [];
const loader: ExportLoader = async (path) => {
  requested.push(path);
  const text = FILES[path];
  return text === undefined ? null : { bytes: enc.encode(text) };
};

/** Stub renderer: `$…$` → `<span class="katex">…</span>`. */
const renderMath = (root: Element) => {
  for (const h of Array.from(root.querySelectorAll('h1'))) {
    h.innerHTML = h.innerHTML.replace(/\$([^$]+)\$/g, '<span class="katex">$1</span>');
  }
};

describe('resolveDeckUrl', () => {
  it('classifies and normalizes', () => {
    expect(resolveDeckUrl('assets/a%20b.png?v=2#x')).toEqual({
      type: 'local',
      path: 'assets/a b.png',
    });
    expect(resolveDeckUrl('./x/../y.css', 'theme/')).toEqual({
      type: 'local',
      path: 'theme/y.css',
    });
    expect(resolveDeckUrl('../assets/p.png', 'theme/')).toEqual({
      type: 'local',
      path: 'assets/p.png',
    });
    expect(resolveDeckUrl('../p.png')).toEqual({ type: 'outside' });
    expect(resolveDeckUrl('/abs.png')).toEqual({ type: 'outside' });
    expect(resolveDeckUrl('file:///x.png')).toEqual({ type: 'outside' });
    expect(resolveDeckUrl('https://cdn/x.js')).toEqual({ type: 'external' });
    expect(resolveDeckUrl('//cdn/x.js')).toEqual({ type: 'external' });
    expect(resolveDeckUrl('data:image/png;base64,AA')).toEqual({ type: 'ignore' });
    expect(resolveDeckUrl('#frag')).toEqual({ type: 'ignore' });
  });
});

describe('CSS urls', () => {
  it('finds url() and @import outside comments and rewrites them', () => {
    const css = `@import "a.css"; /* url(no.png) */ .x { background: url( 'b.png' ) } .y{src:url(c.woff2)}`;
    expect(cssUrls(css).sort()).toEqual(['a.css', 'b.png', 'c.woff2']);
    const out = rewriteCssUrls(css, (u) =>
      u === 'b.png' ? 'data:B' : u === 'a.css' ? 'data:A' : null,
    );
    expect(out).toContain('@import url("data:A")');
    expect(out).toContain('url("data:B")');
    expect(out).toContain('url(c.woff2)');
    expect(out).toContain('/* url(no.png) */');
  });
});

describe('exportFolder', () => {
  it('collects only the referenced files, following stylesheets and the KaTeX set', async () => {
    const html = richDeck();
    const { files, warnings } = await exportFolder(html, parser, loader);
    expect(dec.decode(files.get('index.html'))).toBe(html);
    const paths = Array.from(files.keys()).sort();
    expect(paths).toEqual(
      [
        'index.html',
        'assets/bg one.jpg',
        'assets/cells.png',
        'assets/cells@2x.png',
        'assets/paper.png',
        'assets/tile.png',
        'lib/katex/dist/contrib/auto-render.min.js',
        'lib/katex/dist/fonts/KaTeX_Main-Regular.woff2',
        'lib/katex/dist/katex.min.css',
        'lib/katex/dist/katex.min.js',
        'lib/reveal/plugin/highlight.js',
        'lib/reveal/plugin/highlight/monokai.css',
        'lib/reveal/plugin/math.js',
        'lib/reveal/plugin/notes.js',
        'lib/reveal/reset.css',
        'lib/reveal/reveal.css',
        'lib/reveal/reveal.js',
        'lib/reveal/theme/fonts/source-sans.css',
        'lib/reveal/theme/fonts/source-sans.woff',
        'lib/reveal/theme/white.css',
        'lib/svg-anim/svg-anim.js',
        'theme/custom.css',
      ].sort(),
    );
    expect(paths).not.toContain('assets/unused.png');
    expect(paths).not.toContain('assets/original.tif');
    expect(requested).not.toContain('lib/reveal/theme/ignored.png');
    expect(warnings).toEqual(
      expect.arrayContaining([
        { kind: 'external', detail: 'https://example.org/remote.png' },
        { kind: 'outside', detail: '/Users/someone/outside.png' },
      ]),
    );
  });

  it('warns about missing files and keeps going', async () => {
    const { files, warnings } = await exportFolder(
      richDeck('<img src="assets/gone.png" alt="">'),
      parser,
      loader,
    );
    expect(files.has('assets/gone.png')).toBe(false);
    expect(warnings).toContainEqual({ kind: 'missing', detail: 'assets/gone.png' });
  });

  it('points reveal.js from a CDN at the bundled copy', async () => {
    const html = `<!DOCTYPE html><html><head>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5/dist/reveal.css">
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5/dist/theme/white.css">
    </head><body><div class="reveal"><div class="slides"><section>Hi</section></div></div>
    <script src="https://cdn.jsdelivr.net/npm/reveal.js@5/dist/reveal.js"></script>
    <script>Reveal.initialize({});</script></body></html>`;
    const { files, warnings } = await exportFolder(html, parser, loader);
    const index = dec.decode(files.get('index.html'));
    expect(index).toContain('href="lib/reveal/reveal.css"');
    expect(index).toContain('src="lib/reveal/reveal.js"');
    expect(files.has('lib/reveal/reveal.js')).toBe(true);
    expect(files.has('lib/reveal/theme/white.css')).toBe(true);
    expect(warnings.filter((w) => w.kind === 'external')).toEqual([]);
  });
});

describe('exportSingleFile', () => {
  it('inlines everything and pre-renders math', async () => {
    const { html, size, largest, warnings } = await exportSingleFile(richDeck(), parser, loader, {
      renderMath,
    });
    const doc = parse(html);
    // No local references left.
    for (const el of Array.from(
      doc.querySelectorAll('[src], [href], [srcset], [data-background-image]'),
    )) {
      for (const attr of ['src', 'href', 'srcset', 'data-background-image']) {
        const v = el.getAttribute(attr);
        if (v === null) continue;
        expect(v, `${el.localName}[${attr}]`).toMatch(/^(data:|https:|\/Users\/|#)/);
      }
    }
    expect(doc.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0);
    expect(doc.querySelector('style#theme')).not.toBeNull();
    // The theme's @import became a data URI holding the imported CSS with its font inlined.
    const theme = doc.querySelector('style#theme')!.textContent!;
    const imported = /@import url\("data:text\/css;charset=utf-8;base64,([^"]+)"\)/.exec(theme)!;
    expect(atob(imported[1]!)).toContain('url("data:font/woff;base64,');
    // Scripts keep their order as data URIs; the notes plugin's "</script>" is no problem.
    const scripts = Array.from(doc.querySelectorAll('script[src]')).map((s) =>
      atob(s.getAttribute('src')!.replace(/^data:text\/javascript;base64,/, '')),
    );
    expect(scripts).toEqual([
      'window.Reveal={};',
      'window.RevealHighlight={};',
      'window.RevealNotes={}; "</script>"',
      'window.SlidesmithSvgAnim={};',
    ]);
    // Math: rendered, KaTeX CSS with fonts inlined, plugin gone from the init script.
    expect(doc.querySelector('h1 .katex')!.textContent).toBe('x^2');
    expect(doc.querySelector('pre code')!.textContent).toContain('$not math$');
    const katexCss = doc.querySelector('style[data-ss-export="katex"]')!.textContent!;
    expect(katexCss).toContain('data:font/woff2;base64,');
    const init = Array.from(doc.querySelectorAll('script:not([src])')).find((s) =>
      s.textContent!.includes('Reveal.initialize'),
    )!.textContent!;
    expect(init).not.toContain('RevealMath');
    expect(init).toContain('RevealHighlight, RevealNotes, SlidesmithSvgAnim');
    // Images, srcset, background image, inline style url().
    const img = doc.querySelector('img[alt=""]')!;
    expect(img.getAttribute('src')).toBe(`data:image/png;base64,${btoa('PNG-CELLS')}`);
    expect(img.getAttribute('srcset')).toMatch(
      /^data:image\/png;base64,\S+ 1x, data:image\/png;base64,\S+ 2x$/,
    );
    expect(doc.querySelector('section')!.getAttribute('data-background-image')).toBe(
      `data:image/jpeg;base64,${btoa('JPEG-BG')}`,
    );
    expect(doc.querySelector('div[style]')!.getAttribute('style')).toContain(
      'url("data:image/png;base64,',
    );
    // SVG-internal references stay.
    expect(doc.querySelector('#svg1-a')!.getAttribute('fill')).toBe('url(#svg1-g)');
    expect(size).toBe(new TextEncoder().encode(html).length);
    expect(largest).toHaveLength(3);
    expect(largest[0]!.size).toBeGreaterThanOrEqual(largest[1]!.size);
    expect(warnings).toContainEqual({ kind: 'external', detail: 'https://example.org/remote.png' });
    expect(warnings).toContainEqual({ kind: 'outside', detail: '/Users/someone/outside.png' });
  });

  it('lists what it cannot inline and warns when large', async () => {
    const big = 'x'.repeat(26 * 1024 * 1024);
    const bigLoader: ExportLoader = async (path) =>
      path === 'assets/huge.png' ? { bytes: enc.encode(big) } : loader(path);
    const { warnings, largest } = await exportSingleFile(
      richDeck(
        '<iframe src="assets/page.html"></iframe><img src="assets/huge.png" alt="h"><div data-background-video="assets/a.mp4,assets/b.webm"></div>',
      ),
      parser,
      bigLoader,
      { renderMath },
    );
    expect(warnings).toContainEqual({ kind: 'not-inlined', detail: 'assets/page.html' });
    expect(warnings).toContainEqual({ kind: 'not-inlined', detail: 'assets/a.mp4' });
    expect(warnings.some((w) => w.kind === 'large')).toBe(true);
    expect(largest[0]!.path).toBe('assets/huge.png');
  });
});

describe('removePlugins / math helpers', () => {
  it('removes list entries and script tags, keeping the rest byte for byte', () => {
    const doc = parse(createStarterDeck({ title: 'x' }));
    expect(mathPluginKind(doc)).toBe('katex');
    expect(katexConfig(doc)).toEqual({ local: 'lib/katex' });
    const before = serializeDeck(doc);
    expect(removePlugins(doc, ['math'])).toEqual({ ok: true, changed: true });
    const after = serializeDeck(doc);
    expect(after).not.toContain('plugin/math.js');
    expect(after).toContain('plugins: [RevealHighlight, RevealNotes, SlidesmithSvgAnim]');
    expect(
      before
        .replace(/\n\s*<script src="lib\/reveal\/plugin\/math.js"><\/script>/, '')
        .replace('RevealMath.KaTeX, ', ''),
    ).toBe(after);
    expect(mathPluginKind(doc)).toBeNull();
  });

  it('handles single, last and trailing-comma entries', () => {
    const run = (plugins: string) => {
      const doc = parse(
        `<html><head></head><body><script src="lib/reveal/reveal.js"></script><script src="lib/reveal/plugin/math.js"></script><script>Reveal.initialize({ plugins: ${plugins} });</script></body></html>`,
      );
      removePlugins(doc, ['math']);
      return doc.querySelector('script:not([src])')!.textContent;
    };
    expect(run('[RevealMath.KaTeX]')).toBe('Reveal.initialize({ plugins: [] });');
    expect(run('[RevealNotes, RevealMath.KaTeX]')).toBe(
      'Reveal.initialize({ plugins: [RevealNotes] });',
    );
    expect(run('[\n  RevealMath.KaTeX,\n  RevealNotes,\n]')).toBe(
      'Reveal.initialize({ plugins: [\n  RevealNotes,\n] });',
    );
    expect(run('[RevealMath.KaTeX,]')).toBe('Reveal.initialize({ plugins: [] });');
  });

  it('refuses unusual init scripts and reads computed katex options as null', () => {
    const doc = parse(
      '<html><body><script>const o = {}; Reveal.initialize({ ...o });</script></body></html>',
    );
    expect(removePlugins(doc, ['math']).ok).toBe(false);
    const computed = parse(
      '<html><body><script>Reveal.initialize({ katex: { local: base + "/k" }, plugins: [] });</script></body></html>',
    );
    expect(katexConfig(computed)).toBeNull();
  });
});

describe('zip', () => {
  /** Minimal reader: central directory → entries (stored or deflated). */
  function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    const out = new Map<string, Uint8Array>();
    for (let i = 0; i < count; i++) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      const method = view.getUint16(at + 10, true);
      const crc = view.getUint32(at + 16, true);
      const csize = view.getUint32(at + 20, true);
      const nameLen = view.getUint16(at + 28, true);
      const offset = view.getUint32(at + 42, true);
      const name = dec.decode(bytes.subarray(at + 46, at + 46 + nameLen));
      const localName = view.getUint16(offset + 26, true);
      const start = offset + 30 + localName + view.getUint16(offset + 28, true);
      const body = bytes.subarray(start, start + csize);
      const data = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
      expect(crc32(data)).toBe(crc);
      out.set(name, data);
      at += 46 + nameLen;
    }
    return out;
  }

  it('round-trips stored and deflated entries with UTF-8 names', async () => {
    const text = enc.encode('hello '.repeat(500));
    const png = enc.encode('not really a png but stored anyway '.repeat(20));
    const parts = await createZip(
      [
        { path: 'deck/index.html', data: text },
        { path: 'deck/assets/Zellen-µm.png', data: png },
        { path: 'deck/tiny.txt', data: enc.encode('x') },
      ],
      platformDeflateRaw,
    );
    const zip = concatBytes(parts);
    const entries = readZip(zip);
    expect(dec.decode(entries.get('deck/index.html'))).toBe('hello '.repeat(500));
    expect(dec.decode(entries.get('deck/assets/Zellen-µm.png'))).toBe(dec.decode(png));
    expect(dec.decode(entries.get('deck/tiny.txt'))).toBe('x');
    expect(zip.length).toBeLessThan(text.length); // the HTML was deflated
  });

  it('computes the standard CRC-32', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('theme designer fonts in exports', () => {
  const css = setThemeBlock(
    FILES['theme/custom.css']!,
    {
      mainFont: { kind: 'bundled', id: 'inter', family: 'Inter', category: 'sans-serif' },
      headingFont: { kind: 'file', family: 'My Font', src: 'assets/My Font.woff2' },
      background: { kind: 'image', src: 'assets/bg one.jpg' },
    },
    [
      {
        id: 'inter',
        family: 'Inter',
        category: 'sans-serif',
        files: [{ file: 'inter-latin-400-normal.woff2', weight: 400, style: 'normal' }],
      },
    ],
  )!;
  const themed: ExportLoader = async (path) => {
    const extra: Record<string, string> = {
      'theme/custom.css': css,
      'lib/fonts/inter/inter-latin-400-normal.woff2': 'wOF2-INTER',
      'assets/My Font.woff2': 'wOF2-MINE',
    };
    const text = extra[path] ?? FILES[path];
    return text === undefined ? null : { bytes: enc.encode(text) };
  };

  it('are part of the folder export and inlined in the single file', async () => {
    const { files } = await exportFolder(richDeck(), parser, themed);
    expect(dec.decode(files.get('lib/fonts/inter/inter-latin-400-normal.woff2'))).toBe(
      'wOF2-INTER',
    );
    expect(dec.decode(files.get('assets/My Font.woff2'))).toBe('wOF2-MINE');
    expect(files.has('assets/bg one.jpg')).toBe(true);
    const { html } = await exportSingleFile(richDeck(), parser, themed, { renderMath });
    expect(html).toContain(`data:font/woff2;base64,${toBase64(enc.encode('wOF2-INTER'))}`);
    expect(html).toContain(`data:font/woff2;base64,${toBase64(enc.encode('wOF2-MINE'))}`);
  });
});
