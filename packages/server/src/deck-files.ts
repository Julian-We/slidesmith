/**
 * All file system writes of the server. Everything stays inside the deck folder (and the user
 * templates folder, see template-files.ts):
 * - paths are resolved and checked against the folder,
 * - no write goes through a symbolic link (a link could point outside the folder),
 * - existing files are never overwritten, except `index.html` and `theme/custom.css` through a
 *   version-checked save.
 */
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createStarterDeck, CUSTOM_CSS_PATH, STARTER_CUSTOM_CSS } from '@slidesmith/deck-core';
import type { Config } from './config';

export class DeckError extends Error {
  constructor(
    readonly code:
      | 'conflict'
      | 'exists'
      | 'no-deck'
      | 'unsafe-path'
      | 'bad-asset'
      | 'bad-template'
      | 'not-found'
      | 'no-tool',
    message: string,
  ) {
    super(message);
  }
}

export interface DeckSource {
  html: string;
  /** SHA-256 of the file bytes; used to detect changes made outside slidesmith. */
  version: string;
}

export function versionOf(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Resolve `rel` inside the deck folder and refuse paths that leave it or pass through links. */
export function deckPath(config: Config, rel: string): Promise<string> {
  return resolveInside(config.deckDir, rel);
}

/** Resolve `rel` inside `rootDir` and refuse paths that leave it or pass through links. */
export async function resolveInside(rootDir: string, rel: string): Promise<string> {
  const root = resolve(rootDir);
  const target = resolve(root, rel);
  if (target !== root && !target.startsWith(root + sep)) {
    throw new DeckError('unsafe-path', `Path leaves the folder: ${rel}`);
  }
  let current = root;
  for (const part of relative(root, target).split(sep).filter(Boolean)) {
    current = join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) {
        throw new DeckError('unsafe-path', `Refusing to write through a symbolic link: ${rel}`);
      }
    } catch (err) {
      if (err instanceof DeckError) throw err;
      break; // does not exist yet: nothing below it can be a link
    }
  }
  return target;
}

export async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** A deck file's text and version, or null if it doesn't exist. */
async function readVersioned(
  config: Config,
  rel: string,
): Promise<{ text: string; version: string } | null> {
  try {
    const bytes = await readFile(join(config.deckDir, rel));
    return { text: bytes.toString('utf8'), version: versionOf(bytes) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function readDeckSource(config: Config): Promise<DeckSource | null> {
  const file = await readVersioned(config, 'index.html');
  return file && { html: file.text, version: file.version };
}

/** `theme/custom.css` (null css/version if the file doesn't exist yet). */
export async function readCustomCss(
  config: Config,
): Promise<{ css: string | null; version: string | null }> {
  const file = await readVersioned(config, CUSTOM_CSS_PATH);
  return { css: file?.text ?? null, version: file?.version ?? null };
}

// Saves are serialized so the version check and the write cannot interleave.
let writeQueue: Promise<unknown> = Promise.resolve();
export function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(fn, fn);
  writeQueue = run.catch(() => undefined);
  return run;
}

/** Write a file atomically: temp file in the same folder, then rename over the target. */
export async function atomicWrite(target: string, data: string): Promise<void> {
  const tmp = join(dirname(target), `.${randomBytes(6).toString('hex')}.slidesmith-tmp`);
  try {
    await writeFile(tmp, data, { flag: 'wx' });
    try {
      await chmod(tmp, (await stat(target)).mode & 0o777);
    } catch {
      // new file: keep the default mode
    }
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/**
 * Save `index.html` if it still has `baseVersion` (or `force` is set). Throws a `conflict`
 * DeckError carrying the current version otherwise.
 */
export function writeDeckSource(
  config: Config,
  html: string,
  baseVersion: string | null,
  force = false,
): Promise<{ version: string }> {
  return serialized(async () => {
    // A missing deck folder (moved or deleted) is an ENOENT here, reported as `deck-gone`,
    // rather than a conflict about a missing index.html.
    await stat(config.deckDir);
    const target = await deckPath(config, 'index.html');
    const current = await readDeckSource(config);
    if (!force && (current?.version ?? null) !== baseVersion) {
      throw Object.assign(new DeckError('conflict', 'index.html changed outside slidesmith'), {
        version: current?.version ?? null,
      });
    }
    await atomicWrite(target, html);
    return { version: versionOf(html) };
  });
}

/** Save `theme/custom.css` (created with `theme/` if missing) with the same version check. */
export function writeCustomCss(
  config: Config,
  css: string,
  baseVersion: string | null,
  force = false,
): Promise<{ version: string }> {
  return serialized(async () => {
    await stat(config.deckDir);
    await mkdir(await deckPath(config, 'theme'), { recursive: true });
    const target = await deckPath(config, CUSTOM_CSS_PATH);
    const current = await readVersioned(config, CUSTOM_CSS_PATH);
    if (!force && (current?.version ?? null) !== baseVersion) {
      throw Object.assign(
        new DeckError('conflict', `${CUSTOM_CSS_PATH} changed outside slidesmith`),
        { version: current?.version ?? null },
      );
    }
    await atomicWrite(target, css);
    return { version: versionOf(css) };
  });
}

/** Copy vendored files into `lib/` that are missing there. Existing files are left alone. */
export async function ensureLib(config: Config): Promise<{ copied: number }> {
  const src = resolve(config.vendorDir);
  if (!(await exists(src))) throw new Error(`Vendored runtime not found at ${src}`);
  let copied = 0;
  const walk = async (rel: string) => {
    const dest = await deckPath(config, join('lib', rel));
    await mkdir(dest, { recursive: true });
    for (const entry of await readdir(join(src, rel), { withFileTypes: true })) {
      const childRel = join(rel, entry.name);
      if (entry.isDirectory()) {
        await walk(childRel);
      } else if (entry.isFile()) {
        const target = await deckPath(config, join('lib', childRel));
        if (await exists(target)) continue;
        await copyFile(join(src, childRel), target, constants.COPYFILE_EXCL);
        copied++;
      }
    }
  };
  await walk('');
  return { copied };
}

/** Create a new deck: `lib/`, `assets/`, `theme/custom.css` and `index.html` (none overwritten). */
export async function createDeck(config: Config, title: string): Promise<DeckSource> {
  return serialized(async () => {
    const index = await deckPath(config, 'index.html');
    if (await exists(index)) throw new DeckError('exists', 'index.html already exists');
    await ensureLib(config);
    await mkdir(await deckPath(config, 'assets'), { recursive: true });
    await mkdir(await deckPath(config, 'theme'), { recursive: true });
    const css = await deckPath(config, 'theme/custom.css');
    if (!(await exists(css))) await writeFile(css, STARTER_CUSTOM_CSS, { flag: 'wx' });
    const html = createStarterDeck({ title });
    await writeFile(index, html, { flag: 'wx' });
    return { html, version: versionOf(html) };
  });
}

/** True if the folder has no entries other than dotfiles. */
export async function isFolderEmpty(config: Config): Promise<boolean> {
  try {
    return (await readdir(config.deckDir)).every((name) => name.startsWith('.'));
  } catch {
    return true;
  }
}

// ---- assets ----

export const ASSET_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'svg',
  // Originals kept next to their converted copies (TIFF → PNG, PDF → SVG).
  'tif',
  'tiff',
  'pdf',
] as const;

/** A safe file name for `assets/`: no folders, no leading dot, a known image extension. */
export function sanitizeAssetName(name: string): string {
  const base = (name.split(/[/\\]/).pop() ?? '').normalize('NFC');
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  if (!(ASSET_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new DeckError('bad-asset', `Unsupported file type: ${name || '(no name)'}`);
  }
  let stem = base
    .slice(0, dot)
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  if (!stem) stem = 'image';
  return `${stem}.${ext}`;
}

/** Check that the bytes look like the claimed image type. */
function looksLike(ext: string, bytes: Buffer): boolean {
  const ascii = (start: number, end: number) => bytes.subarray(start, end).toString('latin1');
  switch (ext) {
    case 'png':
      return bytes
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'jpg':
    case 'jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'gif':
      return ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a';
    case 'webp':
      return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'avif':
      return ascii(4, 8) === 'ftyp' && /avi[fs]|mif1/.test(ascii(8, 32));
    case 'tif':
    case 'tiff':
      return ascii(0, 4) === 'II*\0' || ascii(0, 4) === 'MM\0*';
    case 'pdf':
      return ascii(0, 5) === '%PDF-';
    case 'svg': {
      const head = bytes
        .subarray(0, 4096)
        .toString('utf8')
        .replace(/^\uFEFF/, '');
      return /^\s*</.test(head) && /<svg[\s>]/i.test(head);
    }
    default:
      return false;
  }
}

/**
 * Store an image in `assets/`. A file with the same name and the same content is reused; a
 * different file with the same name gets `-2`, `-3`, …. Existing files are never overwritten.
 */
export function saveAsset(
  config: Config,
  name: string,
  bytes: Buffer,
): Promise<{ path: string; reused: boolean }> {
  return serialized(async () => {
    const clean = sanitizeAssetName(name);
    const ext = clean.slice(clean.lastIndexOf('.') + 1);
    if (!bytes.length || !looksLike(ext, bytes)) {
      throw new DeckError('bad-asset', `${name} is not a valid ${ext.toUpperCase()} file`);
    }
    await mkdir(await deckPath(config, 'assets'), { recursive: true });
    const stem = clean.slice(0, clean.lastIndexOf('.'));
    const hash = versionOf(bytes);
    for (let n = 1; n < 10_000; n++) {
      const file = n === 1 ? clean : `${stem}-${n}.${ext}`;
      const target = await deckPath(config, join('assets', file));
      if (await exists(target)) {
        const existing = await lstat(target);
        if (
          existing.isFile() &&
          existing.size === bytes.length &&
          versionOf(await readFile(target)) === hash
        ) {
          return { path: `assets/${file}`, reused: true };
        }
        continue;
      }
      await writeFile(target, bytes, { flag: 'wx' });
      return { path: `assets/${file}`, reused: false };
    }
    throw new DeckError('bad-asset', 'Too many files with the same name');
  });
}
