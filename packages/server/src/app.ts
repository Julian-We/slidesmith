import { access, constants, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyReply,
} from 'fastify';
import type { Config } from './config';
import {
  createDeck,
  DeckError,
  isFolderEmpty,
  readCustomCss,
  readDeckSource,
  saveAsset,
  writeCustomCss,
  writeDeckSource,
} from './deck-files';
import { deleteTemplate, listTemplates, saveTemplate } from './template-files';
import { addFont, bundledFonts, ensureLib, libStatus, restoreLib, updateLib } from './lib-files';
import { pdfToSvg } from './pdf';
import { mapFsError } from './errors';
import {
  AI_MODELS,
  AiError,
  DEFAULT_AI_MODEL,
  fakeRunner,
  sdkRunner,
  serializedRunner,
  type AiModel,
  type AiRequest,
  type AiResult,
  type AiRunner,
} from './ai';
import {
  AI_ANIM_SCHEMA,
  ANIM_SYSTEM_PROMPT,
  animPrompt,
  NOTES_SYSTEM_PROMPT,
  notesPrompt,
  slidePrompt,
  slideSystemPrompt,
  type AnimAiInput,
  type SlideAiInput,
} from './ai-prompts';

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
      'lib-undo-gone': 410,
    }[err.code];
    const extra = 'version' in err ? { version: (err as { version: unknown }).version } : {};
    return reply.code(status).send({ error: err.code, message: err.message, ...extra });
  }
  throw err;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export async function buildApp(
  config: Config,
  opts: { logger?: boolean | FastifyBaseLogger; ai?: AiRunner } = {},
) {
  const ai = serializedRunner(
    opts.ai ??
      (process.env.SLIDESMITH_AI_FAKE
        ? fakeRunner(process.env.SLIDESMITH_AI_FAKE)
        : sdkRunner(process.env)),
  );
  const app = Fastify({
    ...(typeof opts.logger === 'object'
      ? { loggerInstance: opts.logger }
      : { logger: opts.logger ?? false }),
    // One line per request is noise in the launcher's terminal; debug logging adds its own.
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 64 * 1024 * 1024, // decks with inlined SVG can be large
  }) as unknown as FastifyInstance;

  if (config.logLevel === 'debug') {
    app.addHook('onResponse', async (request, reply) => {
      request.log.debug(
        `${request.method} ${request.url} ${reply.statusCode} ${Math.round(reply.elapsedTime)} ms`,
      );
    });
  }

  // File-system errors get a code and a message with the host path; anything else is a generic
  // 500 without details (they are logged in the terminal).
  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, request, reply) => {
    const mapped = mapFsError(config, err);
    if (mapped) {
      request.log.warn(mapped.message);
      return reply.code(mapped.status).send({ error: mapped.code, message: mapped.message });
    }
    const status = err.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({ error: err.code ?? 'bad-request', message: err.message });
    }
    request.log.error({ err }, `${request.method} ${request.url.split('?')[0]} failed`);
    return reply.code(500).send({
      error: 'internal',
      message: 'Something went wrong in slidesmith. Details are in the terminal where it runs.',
    });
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
        const saved = await writeDeckSource(config, html, baseVersion, force ?? false);
        request.log.info(`saved index.html (${formatSize(Buffer.byteLength(html))})`);
        return saved;
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

  app.post<{ Body: { title: string; size?: { width: number; height: number } } }>(
    '/api/deck/create',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title'],
          additionalProperties: false,
          properties: {
            title: { type: 'string', maxLength: 500 },
            size: {
              type: 'object',
              required: ['width', 'height'],
              additionalProperties: false,
              properties: {
                width: { type: 'integer', minimum: 320, maximum: 7680 },
                height: { type: 'integer', minimum: 320, maximum: 7680 },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const source = await createDeck(config, request.body.title, request.body.size);
        request.log.info('created a new deck (index.html, lib/, assets/, theme/custom.css)');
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
        const saved = await writeCustomCss(config, css, baseVersion, force ?? false);
        request.log.info('saved theme/custom.css');
        return saved;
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
        const saved = await saveTemplate(config, name, html, overwrite ?? false);
        request.log.info(`saved template "${name}"`);
        return reply.code(201).send(saved);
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
      const saved = await saveAsset(config, name, request.body);
      request.log.info(
        `${saved.reused ? 'reused' : 'added'} ${saved.path} (${formatSize(request.body.length)})`,
      );
      return reply.code(201).send(saved);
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

  // ---- AI (Phase 6): explicit user actions only ----

  app.get('/api/ai/status', async () => ({
    available: ai.available(),
    models: AI_MODELS,
    defaultModel: DEFAULT_AI_MODEL,
  }));

  /** Run one AI call for a request; aborted when the client goes away. */
  const aiCall = async (
    reply: FastifyReply,
    req: Omit<AiRequest, 'signal'>,
  ): Promise<AiResult | undefined> => {
    const controller = new AbortController();
    reply.raw.on('close', () => {
      if (!reply.raw.writableFinished) controller.abort();
    });
    try {
      return await ai.run({ ...req, signal: controller.signal });
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      void reply.code(err.status).send({
        error: err.code,
        message: err.message,
        ...(err.resetsAt ? { resetsAt: err.resetsAt } : {}),
      });
      return undefined;
    }
  };
  const modelOf = (v: unknown): AiModel =>
    (AI_MODELS as readonly unknown[]).includes(v) ? (v as AiModel) : DEFAULT_AI_MODEL;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const AI_BODY = { bodyLimit: 4 * 1024 * 1024 };

  app.post('/api/ai/slide', AI_BODY, async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>;
    const instruction = text(b.instruction, 4000).trim();
    const slide = text(b.slide, 400_000);
    if (!instruction || !slide.includes('<section')) {
      return reply
        .code(400)
        .send({ error: 'bad-request', message: 'Instruction and slide needed' });
    }
    const c = (b.canvas ?? {}) as { width?: unknown; height?: unknown };
    const canvas = {
      width: Number.isFinite(c.width) ? Math.round(c.width as number) : 1920,
      height: Number.isFinite(c.height) ? Math.round(c.height as number) : 1080,
    };
    const r = b.refine as { suggestion?: unknown; instructions?: unknown } | undefined;
    const input: SlideAiInput = {
      mode: b.mode === 'new' ? 'new' : 'edit',
      instruction,
      slide,
      outline: text(b.outline, 20000),
      theme: text(b.theme, 100),
      canvas,
      focus: text(b.focus, 200) || undefined,
      refine:
        r && typeof r.suggestion === 'string' && Array.isArray(r.instructions)
          ? {
              suggestion: text(r.suggestion, 400_000),
              instructions: r.instructions.map((s) => text(s, 4000)).slice(0, 20),
            }
          : undefined,
    };
    const out = await aiCall(reply, {
      system: slideSystemPrompt(canvas),
      prompt: slidePrompt(input),
      model: modelOf(b.model),
    });
    return out && { text: out.text };
  });

  app.post('/api/ai/notes', AI_BODY, async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>;
    const actions = ['draft', 'improve', 'shorten', 'custom'] as const;
    const action = actions.find((a) => a === b.action);
    const instruction = text(b.instruction, 4000).trim();
    if (!action || (action === 'custom' && !instruction)) {
      return reply.code(400).send({ error: 'bad-request', message: 'Unknown notes action' });
    }
    const r = b.refine as { proposal?: unknown; instructions?: unknown } | undefined;
    const out = await aiCall(reply, {
      system: NOTES_SYSTEM_PROMPT,
      prompt: notesPrompt({
        action,
        instruction,
        slideText: text(b.slideText, 40000),
        notes: text(b.notes, 40000),
        outline: text(b.outline, 20000),
        refine:
          r && typeof r.proposal === 'string' && Array.isArray(r.instructions)
            ? {
                proposal: text(r.proposal, 40000),
                instructions: r.instructions.map((s) => text(s, 4000)).slice(0, 20),
              }
            : undefined,
      }),
      model: modelOf(b.model),
    });
    return out && { text: out.text };
  });

  app.post('/api/ai/animation', AI_BODY, async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>;
    const instruction = text(b.instruction, 4000).trim();
    if (!instruction || !b.summary || typeof b.summary !== 'object') {
      return reply.code(400).send({ error: 'bad-request', message: 'Instruction and SVG needed' });
    }
    const r = b.refine as { proposal?: unknown; instructions?: unknown } | undefined;
    const out = await aiCall(reply, {
      system: ANIM_SYSTEM_PROMPT,
      prompt: animPrompt({
        instruction,
        summary: b.summary as AnimAiInput['summary'],
        refine:
          r && Array.isArray(r.instructions)
            ? {
                proposal: r.proposal,
                instructions: r.instructions.map((s) => text(s, 4000)).slice(0, 20),
              }
            : undefined,
      }),
      model: modelOf(b.model),
      schema: AI_ANIM_SCHEMA as unknown as Record<string, unknown>,
    });
    if (!out) return;
    let result = out.structured;
    if (result === undefined) {
      // Fallback: JSON in the text (fenced or bare).
      const m = /\{[\s\S]*\}/.exec(out.text);
      try {
        result = m ? JSON.parse(m[0]) : undefined;
      } catch {
        result = undefined;
      }
    }
    if (result === undefined) {
      return reply
        .code(502)
        .send({ error: 'ai-failed', message: 'The answer was not valid JSON.' });
    }
    return { result };
  });

  app.post('/api/deck/lib', async (request, reply) => {
    try {
      const result = await ensureLib(config);
      if (result.copied) request.log.info(`copied ${result.copied} files into lib/`);
      return result;
    } catch (err) {
      return sendDeckError(reply, err);
    }
  });

  app.get('/api/deck/lib', async () => libStatus(config));

  app.get('/api/fonts', async () => bundledFonts(config));

  app.post<{ Body: { id: string } }>(
    '/api/deck/lib/fonts',
    {
      schema: {
        body: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: { id: { type: 'string', maxLength: 80 } },
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await addFont(config, request.body.id);
        if (result.copied) request.log.info(`added font ${request.body.id} to lib/fonts/`);
        return result;
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

  app.post<{ Body: { replace: string[] } }>(
    '/api/deck/lib/update',
    {
      schema: {
        body: {
          type: 'object',
          required: ['replace'],
          additionalProperties: false,
          properties: {
            replace: { type: 'array', maxItems: 1000, items: { type: 'string', maxLength: 300 } },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await updateLib(config, request.body.replace);
        if (result.changed) request.log.info(`updated ${result.changed} files in lib/`);
        return result;
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

  app.post<{ Body: { updateId: string; state: 'before' | 'after' } }>(
    '/api/deck/lib/restore',
    {
      schema: {
        body: {
          type: 'object',
          required: ['updateId', 'state'],
          additionalProperties: false,
          properties: {
            updateId: { type: 'string', maxLength: 64 },
            state: { type: 'string', enum: ['before', 'after'] },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const result = await restoreLib(config, request.body.updateId, request.body.state);
        request.log.info(
          request.body.state === 'before' ? 'restored lib/ (undo)' : 'updated lib/ again (redo)',
        );
        return result;
      } catch (err) {
        return sendDeckError(reply, err);
      }
    },
  );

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
