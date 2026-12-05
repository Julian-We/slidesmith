import { access, constants, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import type { Config } from './config';
import {
  createDeck,
  DeckError,
  ensureLib,
  isFolderEmpty,
  readCustomCss,
  readDeckSource,
  saveAsset,
  writeCustomCss,
  writeDeckSource,
} from './deck-files';
import { deleteTemplate, listTemplates, saveTemplate } from './template-files';
import { pdfToSvg } from './pdf';

export interface DeckStatus {
  /** Path shown to the user (the host folder when started by the launcher). */
  hostPath: string;
  /** True if the folder contains an index.html. */
  hasIndex: boolean;
  /** True if the folder has no entries other than dotfiles. */
  isEmpty: boolean;
  /** True if the server can write to the deck folder. */
  writable: boolean;
}

async function canAccess(path: string, mode: number): Promise<boolean> {
  try {
    await access(path, mode);
    return true;
  } catch {
    return false;
  }
}

export async function getDeckStatus(config: Config): Promise<DeckStatus> {
  return {
    hostPath: config.hostDeckPath,
    hasIndex: await canAccess(join(config.deckDir, 'index.html'), constants.R_OK),
    isEmpty: await isFolderEmpty(config),
    writable: await canAccess(config.deckDir, constants.W_OK),
  };
}

async function vendorVersions(config: Config): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(join(config.vendorDir, 'versions.json'), 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Only requests addressed to localhost are served. This blocks DNS-rebinding attacks, where a
 * web page on another domain resolves its name to 127.0.0.1 to reach this API from the browser.
 */
const ALLOWED_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

function sendDeckError(reply: FastifyReply, err: unknown) {
  if (err instanceof DeckError) {
    const status = {
      conflict: 409,
      exists: 409,
      'no-deck': 404,
      'unsafe-path': 403,
      'bad-asset': 400,
      'bad-template': 400,
      'not-found': 404,
      'no-tool': 501,
    }[err.code];
    const extra = 'version' in err ? { version: (err as { version: unknown }).version } : {};
    return reply.code(status).send({ error: err.code, message: err.message, ...extra });
  }
  throw err;
}

export async function buildApp(config: Config, opts: { logger?: boolean } = {}) {
  const app: FastifyInstance = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 64 * 1024 * 1024, // decks with inlined SVG can be large
  });

  app.addHook('onRequest', async (request, reply) => {
    if (!ALLOWED_HOST.test(request.headers.host ?? '')) {
      return reply.code(403).send({ error: 'forbidden-host' });
    }
    // Cross-site request forgery: a page on another site may send simple POST requests to
    // localhost. Writes must come from the editor itself (same origin).
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const origin = request.headers.origin;
      let originHost: string | null;
      try {
        originHost = origin ? new URL(origin).host : null;
      } catch {
        originHost = 'invalid';
      }
      if (
        (originHost !== null && !ALLOWED_HOST.test(originHost)) ||
        request.headers['sec-fetch-site'] === 'cross-site'
      ) {
        return reply.code(403).send({ error: 'forbidden-origin' });
      }
    }
  });
  // Only JSON bodies are accepted (plain-text and form posts are what cross-site forms can send).
  app.removeContentTypeParser('text/plain');

  const versions = await vendorVersions(config);
  app.get('/api/health', async () => ({
    ok: true,
    version: config.version,
    reveal: versions['reveal.js'] ?? null,
  }));
  app.get('/api/deck', async () => getDeckStatus(config));

  app.get('/api/deck/source', async (_request, reply) => {
    const source = await readDeckSource(config);
    if (!source) return reply.code(404).send({ error: 'no-deck' });
    return source;
  });

  app.put<{ Body: { html: string; baseVersion: string | null; force?: boolean } }>(
    '/api/deck/source',
    {
      schema: {
        body: {
          type: 'object',
          required: ['html', 'baseVersion'],
          additionalProperties: false,
          properties: {
            html: { type: 'string', minLength: 1 },
            baseVersion: { type: ['string', 'null'] },
            force: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const { html, baseVersion, force } = request.body;
      try {
        return await writeDeckSource(config, html, baseVersion, force ?? false);
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

  app.post<{ Body: { title: string } }>(
    '/api/deck/create',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title'],
          additionalProperties: false,
          properties: { title: { type: 'string', maxLength: 500 } },
        },
      },
    },
    async (request, reply) => {
      try {
        const source = await createDeck(config, request.body.title);
        return reply.code(201).send(source);
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

  app.get('/api/deck/custom-css', async () => readCustomCss(config));

  app.put<{ Body: { css: string; baseVersion: string | null; force?: boolean } }>(
    '/api/deck/custom-css',
    {
      schema: {
        body: {
          type: 'object',
          required: ['css', 'baseVersion'],
          additionalProperties: false,
          properties: {
            css: { type: 'string' },
            baseVersion: { type: ['string', 'null'] },
            force: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const { css, baseVersion, force } = request.body;
      try {
        return await writeCustomCss(config, css, baseVersion, force ?? false);
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

  app.get('/api/templates', async () => listTemplates(config));

  app.post<{ Body: { name: string; html: string; overwrite?: boolean } }>(
    '/api/templates',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name', 'html'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200 },
            html: { type: 'string', minLength: 1 },
            overwrite: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const { name, html, overwrite } = request.body;
      try {
        return reply.code(201).send(await saveTemplate(config, name, html, overwrite ?? false));
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

  app.delete<{ Params: { id: string } }>('/api/templates/:id', async (request, reply) => {
    try {
      await deleteTemplate(config, request.params.id);
      return reply.code(204).send();
    } catch (err) {
      return sendDeckError(reply, err);
    }
  });

  app.get('/api/deck/version', async () => {
    const source = await readDeckSource(config);
    return { version: source?.version ?? null };
  });

  // Images: raw bytes, file name in a header. (octet-stream is not a "simple" content type, so
  // browsers preflight cross-site requests, which this server never allows.)
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: 64 * 1024 * 1024 },
    (_request, body, done) => done(null, body),
  );
  app.post('/api/assets', async (request, reply) => {
    if (!Buffer.isBuffer(request.body)) {
      return reply.code(415).send({ error: 'unsupported-media-type' });
    }
    let name: string;
    try {
      name = decodeURIComponent(String(request.headers['x-slidesmith-filename'] ?? ''));
    } catch {
      return reply.code(400).send({ error: 'bad-asset', message: 'Invalid file name' });
    }
    try {
      return reply.code(201).send(await saveAsset(config, name, request.body));
    } catch (err) {
      return sendDeckError(reply, err);
    }
  });

  // PDF → SVG (pdftocairo). Without a page, a PDF with several pages only reports its page count.
  app.post('/api/assets/pdf-to-svg', async (request, reply) => {
    const body = request.body as { path?: unknown; page?: unknown } | null;
    const path = typeof body?.path === 'string' ? body.path : '';
    const page = typeof body?.page === 'number' ? body.page : undefined;
    try {
      return await pdfToSvg(config, path, page);
    } catch (err) {
      return sendDeckError(reply, err);
    }
  });

  app.post('/api/deck/lib', async (_request, reply) => {
    try {
      return await ensureLib(config);
    } catch (err) {
      return sendDeckError(reply, err);
    }
  });

  // Read-only static mounts. Only the first registration decorates the reply.
  // Deck folder: dotfiles are never served.
  await app.register(fastifyStatic, {
    root: config.deckDir,
    prefix: '/deck/',
    dotfiles: 'deny',
    index: ['index.html'],
    cacheControl: false,
    etag: false,
    lastModified: false,
    // SVG files run scripts when opened directly. Deck files share the editor's origin, so an SVG
    // opened at /deck/… must not run scripts (as <img> it never does).
    setHeaders: (res, path) => {
      if (/\.(svg|pdf)$/i.test(path)) {
        res.header(
          'content-security-policy',
          "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
        );
      }
    },
  });
  if (existsSync(config.vendorDir)) {
    await app.register(fastifyStatic, {
      root: config.vendorDir,
      prefix: '/vendor/',
      decorateReply: false,
    });
  }
  await app.register(fastifyStatic, {
    root: config.sampleDir,
    prefix: '/sample/',
    decorateReply: false,
  });

  const hasEditor = existsSync(join(config.editorDir, 'index.html'));
  if (hasEditor) {
    await app.register(fastifyStatic, {
      root: config.editorDir,
      prefix: '/',
      decorateReply: false,
      wildcard: false,
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const isPage =
      request.method === 'GET' &&
      !request.url.startsWith('/api/') &&
      (request.headers.accept ?? '').includes('text/html');
    if (isPage && hasEditor) {
      // SPA fallback for client-side routes.
      return reply.type('text/html').sendFile('index.html', config.editorDir);
    }
    return reply.code(404).send({ error: 'Not found' });
  });

  return app;
}
