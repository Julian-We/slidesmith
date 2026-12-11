/**
 * Phase 8b-3: `lib/` status (current / outdated / edited / different / missing), updates with
 * ticked files, undo/redo records, and `ensureLib` recording what it copied.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

const dirs: string[] = [];
function tempDir(prefix = 'slidesmith-lib-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const put = (root: string, rel: string, content: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
};
const read = (root: string, rel: string) => readFileSync(join(root, rel), 'utf8');

const BUNDLED = {
  'reveal/reveal.js': '/* reveal 6.0.2 */',
  'reveal/theme/white.css': '/* white 6.0.2 */',
  'katex/dist/katex.min.js': '/* katex 0.19.1 */',
  'svg-anim/svg-anim.js': '/* svg-anim 0.2.0 */',
};

function vendor(): string {
  const v = tempDir('slidesmith-vendor-');
  for (const [rel, content] of Object.entries(BUNDLED)) put(v, rel, content);
  put(
    v,
    'versions.json',
    JSON.stringify({ 'reveal.js': '6.0.2', katex: '0.19.1', 'svg-anim': '0.2.0' }),
  );
  // A bundled font: only copied into decks that use it.
  put(v, 'fonts/inter/inter-latin-400-normal.woff2', 'wOF2 inter 400');
  put(v, 'fonts/inter/LICENSE', 'OFL');
  put(v, 'fonts/fonts.json', JSON.stringify([{ id: 'inter', family: 'Inter', files: [] }]));
  return v;
}

async function setup() {
  const deck = tempDir();
  writeFileSync(join(deck, 'index.html'), '<!DOCTYPE html><html><body>deck</body></html>');
  const app = await buildApp(
    loadConfig({
      SLIDESMITH_DECK_DIR: deck,
      SLIDESMITH_HOST_DECK_PATH: '/host/deck',
      SLIDESMITH_VENDOR_DIR: vendor(),
      SLIDESMITH_BUILTIN_TEMPLATES_DIR: tempDir(),
      SLIDESMITH_TEMPLATES_DIR: join(tempDir(), 'templates'),
    }),
  );
  const status = async () => (await app.inject({ url: '/api/deck/lib' })).json();
  const post = (url: string, body: unknown) =>
    app.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });
  return { deck, app, status, post };
}

const byStatus = (s: { files: { path: string; status: string }[] }) =>
  Object.fromEntries(s.files.map((f) => [f.path, f.status]));

describe('lib/ status', () => {
  it('a fresh lib/ from ensureLib is current and records every file', async () => {
    const { deck, status, post } = await setup();
    expect((await post('/api/deck/lib', {})).json()).toEqual({ copied: 4 });
    const manifest = JSON.parse(read(deck, 'lib/versions.json'));
    expect(manifest['reveal.js']).toBe('6.0.2');
    expect(manifest.files['svg-anim/svg-anim.js']).toBe(sha(BUNDLED['svg-anim/svg-anim.js']));
    const s = await status();
    expect(s.files).toEqual([]);
    expect(s.counts.current).toBe(4);
    expect(s.deck['svg-anim']).toBe('0.2.0');
    expect(s.bundled['svg-anim']).toBe('0.2.0');
    expect(s.fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });

  it('classifies missing, outdated (legacy and recorded), edited and different files', async () => {
    const { deck, status } = await setup();
    // Legacy manifest (no per-file records): differing files count as slidesmith's.
    put(deck, 'lib/versions.json', JSON.stringify({ 'reveal.js': '6.0.1', 'svg-anim': '0.1.0' }));
    put(deck, 'lib/reveal/reveal.js', '/* reveal 6.0.1 */');
    put(deck, 'lib/svg-anim/svg-anim.js', BUNDLED['svg-anim/svg-anim.js']);
    let s = await status();
    expect(byStatus(s)).toEqual({
      'reveal/reveal.js': 'outdated',
      'reveal/theme/white.css': 'missing',
      'katex/dist/katex.min.js': 'missing',
    });
    expect(s.deck['reveal.js']).toBe('6.0.1');

    // With records: recorded hash = outdated, recorded but changed = edited, not recorded =
    // different.
    put(
      deck,
      'lib/versions.json',
      JSON.stringify({
        'reveal.js': '6.0.1',
        files: {
          'reveal/reveal.js': sha('/* reveal 6.0.1 */'),
          'reveal/theme/white.css': sha('/* white 6.0.1 */'),
        },
      }),
    );
    put(deck, 'lib/reveal/theme/white.css', '/* white 6.0.1, edited */');
    put(deck, 'lib/katex/dist/katex.min.js', '/* katex from elsewhere */');
    s = await status();
    expect(byStatus(s)).toEqual({
      'reveal/reveal.js': 'outdated',
      'reveal/theme/white.css': 'edited',
      'katex/dist/katex.min.js': 'different',
    });
    expect(s.counts).toMatchObject({ outdated: 1, edited: 1, different: 1, current: 1 });
  });

  it('without versions.json every differing file is different', async () => {
    const { deck, status } = await setup();
    put(deck, 'lib/reveal/reveal.js', '/* reveal 4 */');
    const s = await status();
    expect(s.deck).toBeNull();
    expect(byStatus(s)['reveal/reveal.js']).toBe('different');
  });

  it('ensureLib converts a legacy manifest and only adds missing files', async () => {
    const { deck, post, status } = await setup();
    put(deck, 'lib/versions.json', JSON.stringify({ 'reveal.js': '6.0.1' }));
    put(deck, 'lib/reveal/reveal.js', '/* reveal 6.0.1 */');
    expect((await post('/api/deck/lib', {})).json()).toEqual({ copied: 3 });
    expect(read(deck, 'lib/reveal/reveal.js')).toBe('/* reveal 6.0.1 */');
    const manifest = JSON.parse(read(deck, 'lib/versions.json'));
    expect(manifest['reveal.js']).toBe('6.0.1');
    expect(manifest.files['reveal/reveal.js']).toBe(sha('/* reveal 6.0.1 */'));
    expect(byStatus(await status())).toEqual({ 'reveal/reveal.js': 'outdated' });
  });
});

describe('lib/ update', () => {
  async function mixedDeck() {
    const t = await setup();
    put(
      t.deck,
      'lib/versions.json',
      JSON.stringify({
        'reveal.js': '6.0.1',
        files: {
          'reveal/reveal.js': sha('/* reveal 6.0.1 */'),
          'reveal/theme/white.css': sha('/* white 6.0.1 */'),
        },
      }),
    );
    put(t.deck, 'lib/reveal/reveal.js', '/* reveal 6.0.1 */');
    put(t.deck, 'lib/reveal/theme/white.css', '/* white, edited */');
    put(t.deck, 'lib/katex/dist/katex.min.js', '/* katex from elsewhere */');
    put(t.deck, 'lib/extra/mine.js', '/* not slidesmith’s */');
    return t;
  }

  it('replaces outdated, adds missing, keeps unticked edited/different files; undo and redo', async () => {
    const { deck, post, status } = await mixedDeck();
    const before = read(deck, 'index.html');
    const res = await post('/api/deck/lib/update', { replace: [] });
    expect(res.statusCode).toBe(200);
    const { updateId, changed } = res.json();
    expect(changed).toBe(2); // reveal.js + svg-anim (missing)
    expect(read(deck, 'lib/reveal/reveal.js')).toBe(BUNDLED['reveal/reveal.js']);
    expect(read(deck, 'lib/svg-anim/svg-anim.js')).toBe(BUNDLED['svg-anim/svg-anim.js']);
    expect(read(deck, 'lib/reveal/theme/white.css')).toBe('/* white, edited */');
    expect(read(deck, 'lib/katex/dist/katex.min.js')).toBe('/* katex from elsewhere */');
    expect(read(deck, 'lib/extra/mine.js')).toBe('/* not slidesmith’s */');
    expect(read(deck, 'index.html')).toBe(before);
    const manifest = JSON.parse(read(deck, 'lib/versions.json'));
    expect(manifest['reveal.js']).toBe('6.0.2');
    // The kept edited file keeps its old record (still "edited").
    expect(manifest.files['reveal/theme/white.css']).toBe(sha('/* white 6.0.1 */'));
    expect(byStatus(await status())).toEqual({
      'reveal/theme/white.css': 'edited',
      'katex/dist/katex.min.js': 'different',
    });

    // Undo: old bytes back, the file the update created removed, the manifest restored.
    expect((await post('/api/deck/lib/restore', { updateId, state: 'before' })).statusCode).toBe(
      200,
    );
    expect(read(deck, 'lib/reveal/reveal.js')).toBe('/* reveal 6.0.1 */');
    expect(existsSync(join(deck, 'lib/svg-anim/svg-anim.js'))).toBe(false);
    expect(JSON.parse(read(deck, 'lib/versions.json'))['reveal.js']).toBe('6.0.1');
    // Redo.
    await post('/api/deck/lib/restore', { updateId, state: 'after' });
    expect(read(deck, 'lib/reveal/reveal.js')).toBe(BUNDLED['reveal/reveal.js']);
    expect(read(deck, 'lib/svg-anim/svg-anim.js')).toBe(BUNDLED['svg-anim/svg-anim.js']);
  });

  it('replaces ticked edited and different files', async () => {
    const { deck, post, status } = await mixedDeck();
    const res = await post('/api/deck/lib/update', {
      replace: ['reveal/theme/white.css', 'katex/dist/katex.min.js'],
    });
    expect(res.json().changed).toBe(4);
    expect(read(deck, 'lib/reveal/theme/white.css')).toBe(BUNDLED['reveal/theme/white.css']);
    expect(read(deck, 'lib/katex/dist/katex.min.js')).toBe(BUNDLED['katex/dist/katex.min.js']);
    expect((await status()).files).toEqual([]);
  });

  it('nothing to do: no undo record', async () => {
    const { post } = await setup();
    await post('/api/deck/lib', {});
    expect((await post('/api/deck/lib/update', { replace: [] })).json()).toEqual({
      updateId: null,
      changed: 0,
    });
  });

  it('refuses paths slidesmith does not ship, links, and unknown undo records', async () => {
    const { deck, post } = await setup();
    for (const rel of ['../index.html', 'extra/mine.js', '/etc/passwd']) {
      const res = await post('/api/deck/lib/update', { replace: [rel] });
      expect(res.statusCode).toBe(403);
    }
    // A symbolic link in lib/ is never written through.
    const outside = tempDir();
    writeFileSync(join(outside, 'target.js'), 'outside');
    mkdirSync(join(deck, 'lib/svg-anim'), { recursive: true });
    symlinkSync(join(outside, 'target.js'), join(deck, 'lib/svg-anim/svg-anim.js'));
    const res = await post('/api/deck/lib/update', { replace: ['svg-anim/svg-anim.js'] });
    expect(res.statusCode).toBe(403);
    expect(readFileSync(join(outside, 'target.js'), 'utf8')).toBe('outside');

    const gone = await post('/api/deck/lib/restore', { updateId: 'nope', state: 'before' });
    expect(gone.statusCode).toBe(410);
    expect(gone.json().error).toBe('lib-undo-gone');
  });
});

describe('bundled fonts', () => {
  it('are listed, not copied into new decks, and added on request (recorded)', async () => {
    const { deck, app, post, status } = await setup();
    expect((await app.inject({ url: '/api/fonts' })).json()).toEqual([
      { id: 'inter', family: 'Inter', files: [] },
    ]);
    await post('/api/deck/lib', {});
    expect(existsSync(join(deck, 'lib/fonts'))).toBe(false);
    expect(existsSync(join(deck, 'lib/fonts/fonts.json'))).toBe(false);
    expect((await status()).files).toEqual([]);

    expect((await post('/api/deck/lib/fonts', { id: 'inter' })).json()).toEqual({ copied: 2 });
    expect(read(deck, 'lib/fonts/inter/inter-latin-400-normal.woff2')).toBe('wOF2 inter 400');
    const manifest = JSON.parse(read(deck, 'lib/versions.json'));
    expect(manifest.files['fonts/inter/LICENSE']).toBe(sha('OFL'));
    expect(manifest['reveal.js']).toBe('6.0.2');
    expect((await status()).files).toEqual([]);
    expect((await post('/api/deck/lib/fonts', { id: 'inter' })).json()).toEqual({ copied: 0 });

    // A used font is part of lib/ updates.
    put(deck, 'lib/fonts/inter/LICENSE', 'old');
    expect(byStatus(await status())).toEqual({ 'fonts/inter/LICENSE': 'edited' });

    for (const id of ['nope', '../reveal', 'inter/../x']) {
      expect((await post('/api/deck/lib/fonts', { id })).statusCode).toBe(404);
    }
  });
});
