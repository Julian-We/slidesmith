import { access, constants } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config';

export interface DeckStatus {
  /** Path shown to the user (the host folder when started by the launcher). */
  hostPath: string;
  /** True if the folder contains an index.html. */
  hasIndex: boolean;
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
    writable: await canAccess(config.deckDir, constants.W_OK),
  };
}

export async function buildApp(config: Config, opts: { logger?: boolean } = {}) {
  const app: FastifyInstance = Fastify({ logger: opts.logger ?? false });

  app.get('/api/health', async () => ({ ok: true, version: config.version }));
  app.get('/api/deck', async () => getDeckStatus(config));

  // Read-only static mounts. Only the first registration decorates the reply.
  // Deck folder: dotfiles are never served.
  await app.register(fastifyStatic, {
    root: config.deckDir,
    prefix: '/deck/',
    dotfiles: 'deny',
    index: ['index.html'],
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
