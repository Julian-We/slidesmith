import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';

const dirs: string[] = [];
function tempDeck(): string {
  const dir = mkdtempSync(join(tmpdir(), 'slidesmith-deck-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) {
    chmodSync(d, 0o755);
    rmSync(d, { recursive: true, force: true });
  }
});

async function appFor(deckDir: string) {
  return buildApp(
    loadConfig({ SLIDESMITH_DECK_DIR: deckDir, SLIDESMITH_HOST_DECK_PATH: '/host/deck' }),
  );
}

describe('server API', () => {
  it('reports health and version', async () => {
    const app = await appFor(tempDeck());
    const res = await app.inject({ url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, version: '0.1.0' });
  });

  it('reports an empty deck folder', async () => {
    const app = await appFor(tempDeck());
    const res = await app.inject({ url: '/api/deck' });
    expect(res.json()).toEqual({ hostPath: '/host/deck', hasIndex: false, writable: true });
  });

  it('detects index.html and serves deck files, but never dotfiles', async () => {
    const dir = tempDeck();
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
    const dir = tempDeck();
    chmodSync(dir, 0o555);
    const app = await appFor(dir);
    expect((await app.inject({ url: '/api/deck' })).json().writable).toBe(false);
  });

  it('serves the built-in sample deck', async () => {
    const app = await appFor(tempDeck());
    const res = await app.inject({ url: '/sample/index.html' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('class="reveal"');
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const app = await appFor(tempDeck());
    const res = await app.inject({ url: '/api/nope', headers: { accept: 'text/html' } });
    expect(res.statusCode).toBe(404);
  });
});
