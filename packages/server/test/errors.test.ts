import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hostPathOf, mapFsError } from '../src/errors';
import { createLogger } from '../src/logger';

const dirs: string[] = [];
function tempDir(prefix = 'slidesmith-err-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      chmodSync(d, 0o755);
    } catch {
      // already removed
    }
    rmSync(d, { recursive: true, force: true });
  }
});

function configFor(deckDir: string) {
  return loadConfig({
    SLIDESMITH_DECK_DIR: deckDir,
    SLIDESMITH_HOST_DECK_PATH: '/Users/me/talk',
    SLIDESMITH_VENDOR_DIR: deckDir,
    SLIDESMITH_TEMPLATES_DIR: '/config/templates',
    SLIDESMITH_HOST_TEMPLATES_PATH: '/Users/me/.config/slidesmith/templates',
  });
}

function fsError(code: string, path?: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: something, open '${path}'`), { code, path });
}

const json = (body: unknown) => ({
  headers: { 'content-type': 'application/json' },
  payload: JSON.stringify(body),
});

describe('mapFsError', () => {
  const config = configFor('/deck');

  it('names host paths, never the container mounts', () => {
    expect(hostPathOf(config, '/deck')).toBe('/Users/me/talk');
    expect(hostPathOf(config, '/deck/assets/a b.png')).toBe('/Users/me/talk/assets/a b.png');
    expect(hostPathOf(config, '/deck/.0a1b2c.slidesmith-tmp')).toBe('/Users/me/talk');
    expect(hostPathOf(config, '/config/templates/x.html')).toBe(
      '/Users/me/.config/slidesmith/templates/x.html',
    );
    expect(hostPathOf(config, '/deckother/x')).toBeNull();
    expect(hostPathOf(config, '/tmp/x')).toBeNull();
  });

  it('maps each known error code', () => {
    const cases: [string, number, string][] = [
      ['EACCES', 403, 'no-permission'],
      ['EPERM', 403, 'no-permission'],
      ['EROFS', 403, 'read-only'],
      ['ENOSPC', 507, 'disk-full'],
      ['EDQUOT', 507, 'disk-full'],
      ['EIO', 503, 'io'],
      ['ETIMEDOUT', 503, 'io'],
      ['ESTALE', 410, 'deck-gone'],
    ];
    for (const [code, status, mapped] of cases) {
      const m = mapFsError(config, fsError(code, '/deck/index.html'));
      expect(m, code).toMatchObject({ status, code: mapped });
      expect(m!.message, code).toContain('/Users/me/talk');
      expect(m!.message, code).not.toMatch(/'\/deck|\s\/deck/);
    }
    expect(mapFsError(config, fsError('EACCES', '/deck/assets/x.png'))!.message).toContain(
      '/Users/me/talk/assets/x.png',
    );
  });

  it('reports a missing deck folder, but not a missing file inside it', () => {
    const dir = tempDir();
    const present = configFor(dir);
    expect(mapFsError(present, fsError('ENOENT', join(dir, 'x')))).toBeNull();
    expect(mapFsError(configFor(join(dir, 'gone')), fsError('ENOENT'))).toMatchObject({
      status: 410,
      code: 'deck-gone',
    });
  });

  it('leaves other errors alone', () => {
    expect(mapFsError(config, new Error('x'))).toBeNull();
    expect(mapFsError(config, fsError('EMFILE'))).toBeNull();
    expect(mapFsError(config, null)).toBeNull();
  });
});

describe('error responses', () => {
  async function created(dir: string) {
    writeFileSync(join(dir, 'index.html'), '<!DOCTYPE html><p>T</p>');
    const app = await buildApp(configFor(dir));
    const { version } = (await app.inject({ url: '/api/deck/source' })).json();
    return { app, version: version as string };
  }

  it('a save into a read-only folder gets a readable message with the host path', async () => {
    if (process.getuid?.() === 0) return; // root can always write
    const dir = tempDir();
    const { app, version } = await created(dir);
    chmodSync(dir, 0o555);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      ...json({ html: '<!DOCTYPE html><p>x</p>', baseVersion: version }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('no-permission');
    expect(res.json().message).toContain('/Users/me/talk');
    expect(res.json().message).not.toContain(dir);
  });

  it('a save after the deck folder was removed says so', async () => {
    const dir = tempDir();
    const { app, version } = await created(dir);
    rmSync(dir, { recursive: true, force: true });
    const res = await app.inject({
      method: 'PUT',
      url: '/api/deck/source',
      ...json({ html: '<!DOCTYPE html><p>x</p>', baseVersion: version }),
    });
    expect(res.json().error).toBe('deck-gone');
    expect(res.statusCode).toBe(410);
  });

  it('unexpected errors are a generic 500 without details; client errors keep theirs', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'index.html'), '<!DOCTYPE html>');
    const lines: string[] = [];
    const app = await buildApp(configFor(dir), {
      logger: createLogger('info', (l) => lines.push(l)),
    });
    app.get('/api/boom', async () => {
      throw new Error(`secret detail in ${dir}`);
    });
    const res = await app.inject({ url: '/api/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toBe('internal');
    expect(res.body).not.toContain('secret');
    expect(res.body).not.toContain(dir);
    expect(lines.join('\n')).toContain('secret detail');
    const bad = await app.inject({ method: 'PUT', url: '/api/deck/source', ...json({}) });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/html/);
  });
});

describe('logger', () => {
  it('writes readable lines, filters by level and never logs request lines', async () => {
    const lines: string[] = [];
    const log = createLogger('info', (l) => lines.push(l));
    log.debug('hidden');
    log.info('saved index.html (1.0 KB)');
    log.warn({ msg: 'careful' });
    log.error({ err: new Error('boom') }, 'it failed');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('saved index.html (1.0 KB)');
    expect(lines[1]).toBe('warning: careful');
    expect(lines[2]).toMatch(/^error: it failed: Error: boom/);

    const dir = tempDir();
    writeFileSync(join(dir, 'index.html'), '<!DOCTYPE html>');
    lines.length = 0;
    const app = await buildApp(configFor(dir), { logger: log });
    await app.inject({ url: '/api/health' });
    await app.inject({ url: '/api/deck/source' });
    expect(lines).toEqual([]);
  });

  it('debug level adds one line per request', async () => {
    const lines: string[] = [];
    const dir = tempDir();
    const app = await buildApp(
      { ...configFor(dir), logLevel: 'debug' },
      { logger: createLogger('debug', (l) => lines.push(l)) },
    );
    await app.inject({ url: '/api/health' });
    expect(lines.some((l) => /GET \/api\/health 200 \d+ ms/.test(l))).toBe(true);
  });
});
