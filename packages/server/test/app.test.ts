import { execFileSync } from 'node:child_process';
import { makePdf, makeTiff } from '../../../tests/fixtures/make-files';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { versionOf } from '../src/deck-files';

const hasPoppler = (() => {
  try {
    execFileSync('pdftocairo', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const dirs: string[] = [];
function tempDir(prefix = 'slidesmith-deck-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) {
    chmodSync(d, 0o755);
    rmSync(d, { recursive: true, force: true });
  }
});

/** A small fake vendor folder with the same layout as build/vendor. */
function fakeVendor(): string {
  const v = tempDir('slidesmith-vendor-');
  mkdirSync(join(v, 'reveal/theme'), { recursive: true });
  writeFileSync(join(v, 'reveal/reveal.js'), '/* reveal */');
  writeFileSync(join(v, 'reveal/reveal.css'), '/* css */');
  writeFileSync(join(v, 'reveal/theme/white.css'), '/* white */');
  writeFileSync(join(v, 'versions.json'), JSON.stringify({ 'reveal.js': '6.0.2' }));
  return v;
}

async function appFor(
  deckDir: string,
  vendorDir = fakeVendor(),
  templates: { builtin?: string; user?: string } = {},
) {
  return buildApp(
    loadConfig({
      SLIDESMITH_DECK_DIR: deckDir,
      SLIDESMITH_HOST_DECK_PATH: '/host/deck',
      SLIDESMITH_VENDOR_DIR: vendorDir,
      SLIDESMITH_BUILTIN_TEMPLATES_DIR: templates.builtin ?? tempDir('slidesmith-builtin-'),
      SLIDESMITH_TEMPLATES_DIR: templates.user ?? join(tempDir('slidesmith-config-'), 'templates'),
    }),
  );
}

const json = (body: unknown) => ({
  headers: { 'content-type': 'application/json' },
  payload: JSON.stringify(body),
});

describe('status and static serving', () => {
  it('reports health, version and the bundled reveal.js version', async () => {
    const app = await appFor(tempDir());
    const res = await app.inject({ url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, version: '0.1.0', reveal: '6.0.2' });
  });

  it('reports an empty deck folder', async () => {
    const app = await appFor(tempDir());
    const res = await app.inject({ url: '/api/deck' });
    expect(res.json()).toEqual({
      hostPath: '/host/deck',
      hasIndex: false,
      isEmpty: true,
      writable: true,
    });
  });

  it('ignores dotfiles for emptiness but notices other files', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, '.DS_Store'), '');
    const app = await appFor(dir);
    expect((await app.inject({ url: '/api/deck' })).json().isEmpty).toBe(true);
    writeFileSync(join(dir, 'notes.txt'), 'x');
    expect((await app.inject({ url: '/api/deck' })).json().isEmpty).toBe(false);
  });

  it('detects index.html and serves deck files, but never dotfiles', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>x</title>');
    writeFileSync(join(dir, '.secret'), 'nope');
    const app = await appFor(dir);
    expect((await app.inject({ url: '/api/deck' })).json().hasIndex).toBe(true);
    const page = await app.inject({ url: '/deck/index.html' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<title>x</title>');
    expect((await app.inject({ url: '/deck/.secret' })).statusCode).not.toBe(200);
    expect((await app.inject({ url: '/deck/../package.json' })).statusCode).not.toBe(200);
  });

  it('reports a read-only deck folder', async () => {
    if (process.getuid?.() === 0) return; // root can always write
    const dir = tempDir();
    chmodSync(dir, 0o555);
    const app = await appFor(dir);
    expect((await app.inject({ url: '/api/deck' })).json().writable).toBe(false);
  });

  it('serves the built-in sample deck', async () => {
    const app = await appFor(tempDir());
    const res = await app.inject({ url: '/sample/index.html' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('class="reveal"');
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const app = await appFor(tempDir());
    const res = await app.inject({ url: '/api/nope', headers: { accept: 'text/html' } });
    expect(res.statusCode).toBe(404);
  });

  it('rejects writes from other origins (CSRF) but allows the editor itself', async () => {
    const app = await appFor(tempDir());
    const post = (headers: Record<string, string>) =>
      app.inject({ method: 'POST', url: '/api/deck/lib', headers });
    expect((await post({ origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await post({ origin: 'null' })).statusCode).toBe(403);
    expect((await post({ 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    expect((await post({ origin: 'http://127.0.0.1:51234' })).statusCode).toBe(200);
    expect((await post({})).statusCode).toBe(200);
  });

  it('rejects requests for other host names (DNS rebinding)', async () => {
    const app = await appFor(tempDir());
    for (const host of ['evil.example', 'evil.example:3000', '127.0.0.1.evil.example']) {
      expect((await app.inject({ url: '/api/health', headers: { host } })).statusCode).toBe(403);
    }
    for (const host of ['127.0.0.1:51234', 'localhost:3000', 'localhost', '[::1]:8080']) {
      expect((await app.inject({ url: '/api/health', headers: { host } })).statusCode).toBe(200);
    }
  });
});

describe('deck creation', () => {
  it('creates index.html, lib/, assets/ and theme/custom.css', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    const res = await app.inject({
      method: 'POST',
      url: '/api/deck/create',
      ...json({ title: 'My Talk' }),
    });
    expect(res.statusCode).toBe(201);
    const { html, version } = res.json();
    expect(html).toContain('<h1>My Talk</h1>');
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe(html);
    expect(version).toBe(versionOf(html));
    expect(readFileSync(join(dir, 'lib/reveal/reveal.js'), 'utf8')).toBe('/* reveal */');
    expect(existsSync(join(dir, 'lib/versions.json'))).toBe(true);
    expect(statSync(join(dir, 'assets')).isDirectory()).toBe(true);
    expect(readFileSync(join(dir, 'theme/custom.css'), 'utf8')).toContain('--r-main-font-size');
  });

  it('creates a deck at another slide size; refuses invalid sizes', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    for (const size of [
      { width: 100, height: 1080 },
      { width: 1440.5, height: 1080 },
      { width: 1440 },
    ]) {
      const bad = await app.inject({
        method: 'POST',
        url: '/api/deck/create',
        ...json({ title: 'x', size }),
      });
      expect(bad.statusCode).toBe(400);
    }
    expect(existsSync(join(dir, 'index.html'))).toBe(false);
    const res = await app.inject({
      method: 'POST',
      url: '/api/deck/create',
      ...json({ title: 'x', size: { width: 1440, height: 1080 } }),
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().html).toContain('width: 1440,');
  });

  it('refuses to overwrite an existing index.html', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'index.html'), 'mine');
    const app = await appFor(dir);
    const res = await app.inject({
      method: 'POST',
      url: '/api/deck/create',
      ...json({ title: 'x' }),
    });
    expect(res.statusCode).toBe(409);
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('mine');
  });

  it('keeps existing custom.css and lib files', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'theme'));
    writeFileSync(join(dir, 'theme/custom.css'), '/* mine */');
    mkdirSync(join(dir, 'lib/reveal'), { recursive: true });
    writeFileSync(join(dir, 'lib/reveal/reveal.js'), '/* my reveal */');
    const app = await appFor(dir);
    await app.inject({ method: 'POST', url: '/api/deck/create', ...json({ title: 'x' }) });
    expect(readFileSync(join(dir, 'theme/custom.css'), 'utf8')).toBe('/* mine */');
    expect(readFileSync(join(dir, 'lib/reveal/reveal.js'), 'utf8')).toBe('/* my reveal */');
    expect(readFileSync(join(dir, 'lib/reveal/reveal.css'), 'utf8')).toBe('/* css */');
  });

  it('refuses to write through a symlinked lib folder', async () => {
    const dir = tempDir();
    const outside = tempDir('slidesmith-outside-');
    symlinkSync(outside, join(dir, 'lib'));
    const app = await appFor(dir);
    const res = await app.inject({
      method: 'POST',
      url: '/api/deck/create',
      ...json({ title: 'x' }),
    });
    expect(res.statusCode).toBe(403);
    expect(readdirSync(outside)).toEqual([]);
    expect(existsSync(join(dir, 'index.html'))).toBe(false);
  });
});

describe('saving', () => {
  async function created() {
    const dir = tempDir();
    const app = await appFor(dir);
    const { version } = (
      await app.inject({ method: 'POST', url: '/api/deck/create', ...json({ title: 'T' }) })
    ).json();
    return { dir, app, version: version as string };
  }

  it('returns the source with its version', async () => {
    const { app, version } = await created();
    const res = await app.inject({ url: '/api/deck/source' });
    expect(res.json().version).toBe(version);
  });

  it('returns 404 for the source of an empty folder', async () => {
    const app = await appFor(tempDir());
    expect((await app.inject({ url: '/api/deck/source' })).statusCode).toBe(404);
  });

  it('saves when the base version matches and returns the new version', async () => {
    const { dir, app, version } = await created();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      ...json({ html: '<!DOCTYPE html><p>new</p>', baseVersion: version }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().version).toBe(versionOf('<!DOCTYPE html><p>new</p>'));
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('<!DOCTYPE html><p>new</p>');
    // No temp files are left behind.
    expect(readdirSync(dir).filter((f) => f.includes('slidesmith-tmp'))).toEqual([]);
  });

  it('keeps the file mode of index.html', async () => {
    const { dir, app, version } = await created();
    chmodSync(join(dir, 'index.html'), 0o640);
    await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      ...json({ html: 'x', baseVersion: version }),
    });
    expect(statSync(join(dir, 'index.html')).mode & 0o777).toBe(0o640);
  });

  it('reports a conflict when the file changed on disk, and saves with force', async () => {
    const { dir, app, version } = await created();
    writeFileSync(join(dir, 'index.html'), 'edited by hand');
    const res = await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      ...json({ html: 'from editor', baseVersion: version }),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'conflict', version: versionOf('edited by hand') });
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('edited by hand');

    const forced = await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      ...json({ html: 'from editor', baseVersion: version, force: true }),
    });
    expect(forced.statusCode).toBe(200);
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe('from editor');
  });

  it('serializes concurrent saves: only one of two saves on the same version wins', async () => {
    const { app, version } = await created();
    const put = (html: string) =>
      app.inject({
        method: 'PUT',
        url: '/api/deck/source',
        ...json({ html, baseVersion: version }),
      });
    const codes = (await Promise.all([put('a'), put('b')])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
  });

  it('validates the request body', async () => {
    const { app } = await created();
    const res = await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      ...json({ html: 'x' }),
    });
    expect(res.statusCode).toBe(400);
    const plain = await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      headers: { 'content-type': 'text/plain' },
      payload: 'x',
    });
    expect(plain.statusCode).toBe(415);
  });

  it('copies missing lib files on request', async () => {
    const { dir, app } = await created();
    rmSync(join(dir, 'lib/reveal/theme'), { recursive: true });
    const res = await app.inject({ method: 'POST', url: '/api/deck/lib' });
    expect(res.json()).toEqual({ copied: 1 });
    expect(existsSync(join(dir, 'lib/reveal/theme/white.css'))).toBe(true);
  });
});

describe('assets', () => {
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const upload = (
    app: Awaited<ReturnType<typeof appFor>>,
    name: string,
    body: Buffer,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/assets',
      headers: {
        'content-type': 'application/octet-stream',
        'x-slidesmith-filename': encodeURIComponent(name),
        ...headers,
      },
      payload: body,
    });

  it('stores an image under a sanitized name and reuses identical files', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    const res = await upload(app, '../../My Photo (1).PNG', PNG);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ path: 'assets/My-Photo-1.png', reused: false });
    expect(readFileSync(join(dir, 'assets/My-Photo-1.png')).equals(PNG)).toBe(true);
    expect((await upload(app, 'My Photo (1).png', PNG)).json()).toEqual({
      path: 'assets/My-Photo-1.png',
      reused: true,
    });
  });

  it('gives a different file with the same name a numbered name', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets/pic.png'), 'other');
    const app = await appFor(dir);
    expect((await upload(app, 'pic.png', PNG)).json().path).toBe('assets/pic-2.png');
    expect(readFileSync(join(dir, 'assets/pic.png'), 'utf8')).toBe('other');
  });

  it('keeps Unicode names, names nameless files "image", hides dotfiles', async () => {
    const app = await appFor(tempDir());
    expect((await upload(app, 'Embryo_Übersicht.svg', SVG)).json().path).toBe(
      'assets/Embryo_Übersicht.svg',
    );
    expect((await upload(app, '.png', PNG)).statusCode).toBe(400); // no stem, no extension
    expect((await upload(app, '...png', PNG)).json().path).toBe('assets/image.png');
    expect((await upload(app, '.hidden.png', PNG)).json().path).toBe('assets/hidden.png');
  });

  it('rejects unknown types, mismatched content and empty files', async () => {
    const app = await appFor(tempDir());
    expect((await upload(app, 'page.html', Buffer.from('<html>'))).statusCode).toBe(400);
    expect((await upload(app, 'noext', PNG)).statusCode).toBe(400);
    expect((await upload(app, 'fake.png', SVG)).statusCode).toBe(400);
    expect((await upload(app, 'empty.png', Buffer.alloc(0))).statusCode).toBe(400);
  });

  it('refuses a symlinked assets folder, other content types and foreign origins', async () => {
    const dir = tempDir();
    const outside = tempDir('slidesmith-outside-');
    symlinkSync(outside, join(dir, 'assets'));
    const app = await appFor(dir);
    expect((await upload(app, 'a.png', PNG)).statusCode).toBe(403);
    expect(readdirSync(outside)).toEqual([]);
    const form = await app.inject({
      method: 'POST',
      url: '/api/assets',
      headers: { 'content-type': 'text/plain', 'x-slidesmith-filename': 'a.png' },
      payload: 'x',
    });
    expect(form.statusCode).toBe(415);
    expect((await upload(app, 'a.png', PNG, { origin: 'https://evil.example' })).statusCode).toBe(
      403,
    );
  });

  it('keeps TIFF and PDF originals (magic bytes checked)', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    expect((await upload(app, 'cells.tif', makeTiff(4, 2, 2))).json()).toMatchObject({
      path: 'assets/cells.tif',
    });
    expect((await upload(app, 'fig.pdf', makePdf())).json()).toMatchObject({
      path: 'assets/fig.pdf',
    });
    expect((await upload(app, 'fake.tiff', PNG)).statusCode).toBe(400);
    expect((await upload(app, 'fake.pdf', PNG)).statusCode).toBe(400);
    const pdf = await app.inject({ url: '/deck/assets/fig.pdf' });
    expect(pdf.headers['content-security-policy']).toContain('sandbox');
  });

  it('accepts font files with matching magic bytes', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    const bytes = (head: string) => Buffer.concat([Buffer.from(head, 'latin1'), Buffer.alloc(32)]);
    expect((await upload(app, 'My Font.woff2', bytes('wOF2'))).json()).toMatchObject({
      path: 'assets/My-Font.woff2',
    });
    expect((await upload(app, 'a.woff', bytes('wOFF'))).statusCode).toBe(201);
    expect((await upload(app, 'a.ttf', bytes('\0\x01\0\0'))).statusCode).toBe(201);
    expect((await upload(app, 'a.otf', bytes('OTTO'))).statusCode).toBe(201);
    expect((await upload(app, 'fake.woff2', PNG)).statusCode).toBe(400);
    expect((await upload(app, 'fake.ttf', PNG)).statusCode).toBe(400);
  });

  it('converts a PDF page to SVG (or explains that poppler is missing)', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    await upload(app, 'fig.pdf', makePdf(2));
    const convert = (body: object) =>
      app.inject({ method: 'POST', url: '/api/assets/pdf-to-svg', payload: body });
    expect((await convert({ path: '../x.pdf' })).statusCode).toBe(400);
    expect((await convert({ path: 'assets/none.pdf' })).statusCode).toBe(404);
    const info = await convert({ path: 'assets/fig.pdf' });
    if (!hasPoppler) {
      expect(info.statusCode).toBe(501);
      expect(info.json().message).toContain('poppler');
      return;
    }
    expect(info.json()).toEqual({ pages: 2 });
    const res = await convert({ path: 'assets/fig.pdf', page: 2 });
    expect(res.json()).toEqual({ pages: 2, path: 'assets/fig-p2.svg' });
    expect(readFileSync(join(dir, 'assets/fig-p2.svg'), 'utf8')).toMatch(/<svg[\s\S]*<\/svg>/);
    expect((await convert({ path: 'assets/fig.pdf', page: 3 })).statusCode).toBe(400);
  });

  it('serves SVG files from the deck with a sandboxing CSP', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    await upload(app, 'x.svg', SVG);
    const res = await app.inject({ url: '/deck/assets/x.svg' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-security-policy']).toContain('sandbox');
  });
});

describe('deck version', () => {
  it('reports the version of index.html on disk', async () => {
    const dir = tempDir();
    const app = await appFor(dir);
    expect((await app.inject({ url: '/api/deck/version' })).json()).toEqual({ version: null });
    writeFileSync(join(dir, 'index.html'), 'abc');
    expect((await app.inject({ url: '/api/deck/version' })).json()).toEqual({
      version: versionOf('abc'),
    });
  });
});

describe('custom.css', () => {
  it('reads null for a missing file, creates theme/ on save, and checks versions', async () => {
    const deck = tempDir();
    const app = await appFor(deck);
    expect((await app.inject({ url: '/api/deck/custom-css' })).json()).toEqual({
      css: null,
      version: null,
    });
    const put = (body: unknown) =>
      app.inject({ method: 'PUT', url: '/api/deck/custom-css', ...json(body) });
    const first = await put({ css: 'h2 { color: red; }', baseVersion: null });
    expect(first.statusCode).toBe(200);
    expect(readFileSync(join(deck, 'theme/custom.css'), 'utf8')).toBe('h2 { color: red; }');
    const { version } = first.json();
    expect(version).toBe(versionOf('h2 { color: red; }'));

    writeFileSync(join(deck, 'theme/custom.css'), 'changed outside');
    const stale = await put({ css: 'mine', baseVersion: version });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().version).toBe(versionOf('changed outside'));
    expect((await put({ css: 'mine', baseVersion: version, force: true })).statusCode).toBe(200);
    expect(readFileSync(join(deck, 'theme/custom.css'), 'utf8')).toBe('mine');
    expect(readdirSync(join(deck, 'theme'))).toEqual(['custom.css']); // no temp files left
  });

  it('refuses a symlinked theme folder and foreign origins', async () => {
    const deck = tempDir();
    symlinkSync(tempDir('slidesmith-elsewhere-'), join(deck, 'theme'));
    const app = await appFor(deck);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/deck/custom-css',
      ...json({ css: 'x', baseVersion: null }),
    });
    expect(res.statusCode).toBe(403);
    const foreign = await app.inject({
      method: 'PUT',
      url: '/api/deck/custom-css',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      payload: JSON.stringify({ css: 'x', baseVersion: null }),
    });
    expect(foreign.statusCode).toBe(403);
  });
});

describe('templates', () => {
  function folders() {
    const builtin = tempDir('slidesmith-builtin-');
    writeFileSync(join(builtin, '02-two.html'), '<section data-template-name="Two"></section>');
    writeFileSync(join(builtin, '01-one.html'), '<section></section>');
    writeFileSync(join(builtin, 'README.txt'), 'not a template');
    const user = join(tempDir('slidesmith-config-'), 'templates');
    return { builtin, user };
  }

  it('lists built-in templates in file order, then user templates', async () => {
    const f = folders();
    mkdirSync(f.user);
    writeFileSync(join(f.user, 'mine.html'), '<section>mine</section>');
    mkdirSync(join(f.user, 'folder.html'));
    const app = await appFor(tempDir(), undefined, f);
    const list = (await app.inject({ url: '/api/templates' })).json();
    expect(list.map((t: { id: string }) => t.id)).toEqual([
      'builtin:01-one.html',
      'builtin:02-two.html',
      'user:folder.html',
      'user:mine.html',
    ]);
    expect(list[3]).toEqual({
      id: 'user:mine.html',
      file: 'mine.html',
      source: 'user',
      html: '<section>mine</section>',
    });
    expect(list[2]).toMatchObject({ html: null, error: 'not a regular file' });
  });

  it('saves a user template under a safe name; 409 unless overwrite; refuses scripts', async () => {
    const f = folders();
    const app = await appFor(tempDir(), undefined, f);
    const post = (body: unknown) =>
      app.inject({ method: 'POST', url: '/api/templates', ...json(body) });
    const res = await post({ name: '../../My: Agenda', html: '<section>a</section>' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ id: 'user:My-Agenda.html', file: 'My-Agenda.html' });
    expect(readFileSync(join(f.user, 'My-Agenda.html'), 'utf8')).toBe('<section>a</section>');
    expect((await post({ name: 'My: Agenda', html: '<section>b</section>' })).statusCode).toBe(409);
    const over = await post({ name: 'My: Agenda', html: '<section>b</section>', overwrite: true });
    expect(over.statusCode).toBe(201);
    expect(readFileSync(join(f.user, 'My-Agenda.html'), 'utf8')).toBe('<section>b</section>');
    expect(
      (await post({ name: 'x', html: '<section><script>x()</script></section>' })).statusCode,
    ).toBe(400);
    expect((await post({ name: 'x', html: '<p>no slide</p>' })).statusCode).toBe(400);
    expect(readdirSync(f.user)).toEqual(['My-Agenda.html']);
  });

  it('never writes through a symlink in the templates folder', async () => {
    const f = folders();
    mkdirSync(f.user);
    const outside = join(tempDir('slidesmith-elsewhere-'), 'target.html');
    writeFileSync(outside, 'keep');
    symlinkSync(outside, join(f.user, 'link.html'));
    const app = await appFor(tempDir(), undefined, f);
    const res = await app.inject({
      method: 'POST',
      url: '/api/templates',
      ...json({ name: 'link', html: '<section>x</section>', overwrite: true }),
    });
    expect(res.statusCode).toBe(403);
    expect(readFileSync(outside, 'utf8')).toBe('keep');
    const del = await app.inject({ method: 'DELETE', url: '/api/templates/user:link.html' });
    expect(del.statusCode).toBe(403);
  });

  it('deletes user templates only', async () => {
    const f = folders();
    mkdirSync(f.user);
    writeFileSync(join(f.user, 'mine.html'), '<section></section>');
    const app = await appFor(tempDir(), undefined, f);
    const del = (id: string) =>
      app.inject({ method: 'DELETE', url: `/api/templates/${encodeURIComponent(id)}` });
    expect((await del('builtin:01-one.html')).statusCode).toBe(404);
    expect((await del('user:../x.html')).statusCode).toBe(404);
    expect((await del('user:missing.html')).statusCode).toBe(404);
    expect((await del('user:mine.html')).statusCode).toBe(204);
    expect(readdirSync(f.user)).toEqual([]);
    expect(readdirSync(f.builtin)).toHaveLength(3);
  });
});
