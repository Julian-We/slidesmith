import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Runtime configuration from environment variables.
 *
 * Paths default to the repo layout, so the same values work for `src/` (dev via tsx) and
 * `dist/` (bundled): both sit at `packages/server/<dir>/`.
 */
export interface Config {
  host: string;
  port: number;
  /** The deck folder. In the container this is the bind mount `/deck`. */
  deckDir: string;
  /** Host path of the deck folder, for display only (set by the launcher). */
  hostDeckPath: string;
  /** Pinned reveal.js, plugins, KaTeX and svg-anim (output of scripts/copy-vendor.mjs). */
  vendorDir: string;
  /** Built editor SPA. */
  editorDir: string;
  /** Built-in sample deck used by the Phase 0 preview. */
  sampleDir: string;
  /** Built-in slide templates (read-only). */
  builtinTemplatesDir: string;
  /** User slide templates (the container mounts the host config folder here, read-write). */
  templatesDir: string;
  /** Host path of the templates folder, for messages only (set by the launcher). */
  hostTemplatesPath: string;
  /** Log level: `info` (readable lines: start, saves, warnings) or `debug` (every request). */
  logLevel: 'info' | 'debug';
  version: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const deckDir = resolve(env.SLIDESMITH_DECK_DIR ?? '/deck');
  // The image sets /config/templates; outside the container (dev) a folder in the repo.
  const templatesDir = resolve(env.SLIDESMITH_TEMPLATES_DIR ?? `${repoRoot}/dev-templates`);
  return {
    // Bind to localhost unless told otherwise. The container sets HOST=0.0.0.0 and the
    // launcher publishes the port on 127.0.0.1 only.
    host: env.HOST ?? '127.0.0.1',
    port: Number(env.PORT ?? 3000),
    deckDir,
    hostDeckPath: env.SLIDESMITH_HOST_DECK_PATH ?? deckDir,
    vendorDir: resolve(env.SLIDESMITH_VENDOR_DIR ?? `${repoRoot}/build/vendor`),
    editorDir: resolve(env.SLIDESMITH_EDITOR_DIR ?? `${repoRoot}/packages/editor/dist`),
    sampleDir: resolve(env.SLIDESMITH_SAMPLE_DIR ?? `${repoRoot}/packages/server/static/sample`),
    builtinTemplatesDir: resolve(env.SLIDESMITH_BUILTIN_TEMPLATES_DIR ?? `${repoRoot}/templates`),
    templatesDir,
    hostTemplatesPath: env.SLIDESMITH_HOST_TEMPLATES_PATH ?? templatesDir,
    logLevel: env.SLIDESMITH_LOG === 'debug' ? 'debug' : 'info',
    version: env.SLIDESMITH_VERSION ?? '0.1.0',
  };
}
