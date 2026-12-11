/**
 * The deck's `lib/` folder (pinned reveal.js, KaTeX, svg-anim runtime) and its updates.
 *
 * `lib/versions.json` records the bundled versions and, per file, the SHA-256 of the bytes
 * slidesmith wrote (`files`). Comparing a deck file with that record and with the bundled file
 * tells whether it is current, an unchanged older slidesmith copy (`outdated`: updated without
 * asking), edited by hand (`edited`) or from somewhere else (`different`): those two are only
 * replaced when the user ticks them. Decks made before the `files` record existed count their
 * files as slidesmith's (`outdated`). Updates can be undone while the server runs: the old and
 * new bytes of the last few updates are kept in memory.
 */
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Config } from './config';
import { atomicWrite, deckPath, DeckError, exists, serialized } from './deck-files';

export const LIB_MANIFEST = 'versions.json';
/** The bundled font list (vendor only; never copied into decks). */
export const FONT_LIST = 'fonts/fonts.json';
const UNDO_RECORDS = 5;

export type LibFileStatus = 'missing' | 'current' | 'outdated' | 'edited' | 'different';

export interface LibStatus {
  /** Versions bundled with slidesmith (`reveal.js`, `katex`, `svg-anim`). */
  bundled: Record<string, string>;
  /** Versions recorded in the deck's `lib/versions.json`, null without one. */
  deck: Record<string, string> | null;
  /** Bundled files that are not current in the deck (lib-relative paths). */
  files: { path: string; status: Exclude<LibFileStatus, 'current'> }[];
  counts: Record<LibFileStatus, number>;
  /** Changes whenever slidesmith's bundled files change. */
  fingerprint: string;
}

interface VendorFile {
  hash: string;
  abs: string;
}

interface VendorManifest {
  files: Map<string, VendorFile>;
  versions: Record<string, string>;
  fingerprint: string;
}

interface DeckManifest {
  exists: boolean;
  versions: Record<string, string>;
  /** null: a manifest without per-file hashes (made before they were recorded), or none. */
  files: Record<string, string> | null;
}

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

async function listFiles(root: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(join(root, rel), { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(root, childRel)));
    else if (entry.isFile() && childRel !== LIB_MANIFEST && childRel !== FONT_LIST)
      out.push(childRel);
  }
  return out.sort();
}

/** The font a vendored path belongs to (`fonts/<id>/…`): fonts are copied only when used. */
function fontOf(rel: string): string | null {
  return /^fonts\/([^/]+)\//.exec(rel)?.[1] ?? null;
}

/** Whether the deck uses a bundled font (its `lib/fonts/<id>/` folder exists). */
async function deckHasFont(config: Config, id: string): Promise<boolean> {
  return exists(join(config.deckDir, 'lib', 'fonts', id));
}

let vendorCache: { dir: string; value: Promise<VendorManifest> } | null = null;

/** The bundled files with their hashes (read once per vendor folder). */
export function vendorManifest(config: Config): Promise<VendorManifest> {
  const dir = resolve(config.vendorDir);
  if (vendorCache?.dir !== dir) {
    const value = (async () => {
      if (!(await exists(dir))) throw new Error(`Vendored runtime not found at ${dir}`);
      const files = new Map<string, VendorFile>();
      for (const rel of await listFiles(dir)) {
        const abs = join(dir, rel);
        files.set(rel, { abs, hash: sha256(await readFile(abs)) });
      }
      let versions: Record<string, string> = {};
      try {
        versions = stringFields(JSON.parse(await readFile(join(dir, LIB_MANIFEST), 'utf8')));
      } catch {
        // no versions: shown as unknown
      }
      const fingerprint = sha256(
        Array.from(files, ([rel, f]) => `${rel}:${f.hash}`).join('\n'),
      ).slice(0, 16);
      return { files, versions, fingerprint };
    })();
    vendorCache = { dir, value };
    value.catch(() => {
      if (vendorCache?.value === value) vendorCache = null;
    });
  }
  return vendorCache.value;
}

function stringFields(obj: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) if (typeof v === 'string') out[k] = v;
  }
  return out;
}

async function readOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function readDeckManifest(config: Config): Promise<DeckManifest> {
  const bytes = await readOrNull(join(config.deckDir, 'lib', LIB_MANIFEST));
  if (!bytes) return { exists: false, versions: {}, files: null };
  try {
    const data = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
    const files = data.files && typeof data.files === 'object' ? stringFields(data.files) : null;
    return { exists: true, versions: stringFields(data), files };
  } catch {
    // unreadable: like a manifest without file records
    return { exists: true, versions: {}, files: null };
  }
}

/** Hash of a deck `lib/` file; null if missing, 'link' for a symbolic link (never written). */
async function deckFileHash(config: Config, rel: string): Promise<string | null> {
  const abs = join(config.deckDir, 'lib', rel);
  try {
    if ((await lstat(abs)).isSymbolicLink()) return 'link';
  } catch {
    return null;
  }
  const bytes = await readOrNull(abs);
  return bytes ? sha256(bytes) : null;
}

function classify(vendorHash: string, deckHash: string | null, m: DeckManifest, rel: string) {
  if (deckHash === null) return 'missing';
  if (deckHash === vendorHash) return 'current';
  if (deckHash === 'link' || !m.exists) return 'different';
  if (!m.files) return 'outdated';
  const recorded = m.files[rel];
  if (recorded === undefined) return 'different';
  return recorded === deckHash ? 'outdated' : 'edited';
}

async function classifyAll(config: Config, v: VendorManifest, m: DeckManifest) {
  const out = new Map<string, { status: LibFileStatus; deckHash: string | null }>();
  const fonts = new Map<string, boolean>();
  for (const [rel, f] of v.files) {
    // Fonts the deck doesn't use are not part of its lib/.
    const font = fontOf(rel);
    if (font) {
      if (!fonts.has(font)) fonts.set(font, await deckHasFont(config, font));
      if (!fonts.get(font)) continue;
    }
    const deckHash = await deckFileHash(config, rel);
    out.set(rel, { status: classify(f.hash, deckHash, m, rel), deckHash });
  }
  return out;
}

export async function libStatus(config: Config): Promise<LibStatus> {
  const v = await vendorManifest(config);
  const m = await readDeckManifest(config);
  const counts: Record<LibFileStatus, number> = {
    missing: 0,
    current: 0,
    outdated: 0,
    edited: 0,
    different: 0,
  };
  const files: LibStatus['files'] = [];
  for (const [path, { status }] of await classifyAll(config, v, m)) {
    counts[status]++;
    if (status !== 'current') files.push({ path, status });
  }
  return {
    bundled: v.versions,
    deck: m.exists ? m.versions : null,
    files,
    counts,
    fingerprint: v.fingerprint,
  };
}

async function writeManifest(
  config: Config,
  versions: Record<string, string>,
  files: Record<string, string>,
): Promise<Buffer> {
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  const bytes = Buffer.from(`${JSON.stringify({ ...versions, files: sorted }, null, 2)}\n`);
  await atomicWrite(await deckPath(config, join('lib', LIB_MANIFEST)), bytes);
  return bytes;
}

async function writeLibFile(config: Config, rel: string, bytes: Buffer): Promise<void> {
  await mkdir(await deckPath(config, join('lib', dirname(rel))), { recursive: true });
  await atomicWrite(await deckPath(config, join('lib', rel)), bytes);
}

/**
 * Copy bundled files that are missing in `lib/` (existing files are left alone) and record them
 * in `lib/versions.json`.
 */
export async function ensureLib(config: Config): Promise<{ copied: number }> {
  const v = await vendorManifest(config);
  const copied: string[] = [];
  const required = [...v.files.keys()].filter((rel) => !fontOf(rel));
  for (const rel of required) {
    const f = v.files.get(rel)!;
    const target = await deckPath(config, join('lib', rel));
    if (await exists(target)) continue;
    await mkdir(await deckPath(config, join('lib', dirname(rel))), { recursive: true });
    await copyFile(f.abs, target, constants.COPYFILE_EXCL);
    copied.push(rel);
  }
  await recordCopies(config, v, copied, copied.length === required.length);
  return { copied: copied.length };
}

/**
 * Record files slidesmith just copied in `lib/versions.json` (converting a manifest made before
 * per-file records). `complete`: the copies are a whole fresh lib/ (it gets the bundled versions).
 */
async function recordCopies(
  config: Config,
  v: VendorManifest,
  copied: string[],
  complete: boolean,
): Promise<void> {
  const m = await readDeckManifest(config);
  if (!copied.length && m.files) return;
  let files: Record<string, string> = m.files ?? {};
  let versions = m.versions;
  if (m.exists && !m.files) {
    // Made before per-file records: the files that are there count as slidesmith's copies.
    files = {};
    for (const rel of v.files.keys()) {
      const hash = await deckFileHash(config, rel);
      if (hash && hash !== 'link') files[rel] = hash;
    }
  } else if (!m.exists) {
    // A fresh lib/ gets the bundled versions; files added to someone else's lib/ don't say
    // which versions the rest are.
    versions = complete ? v.versions : {};
  }
  for (const rel of copied) files[rel] = v.files.get(rel)!.hash;
  await writeManifest(config, versions, files);
}

/** The bundled fonts (theme designer): family, files with weight/style/unicode range. */
export async function bundledFonts(config: Config): Promise<unknown[]> {
  try {
    return JSON.parse(await readFile(join(config.vendorDir, FONT_LIST), 'utf8')) as unknown[];
  } catch {
    return [];
  }
}

/** Copy one bundled font into the deck's `lib/fonts/<id>/` (missing files only) and record it. */
export function addFont(config: Config, id: string): Promise<{ copied: number }> {
  return serialized(async () => {
    const v = await vendorManifest(config);
    const rels = [...v.files.keys()].filter((rel) => fontOf(rel) === id);
    if (!/^[a-z0-9-]+$/.test(id) || !rels.length) {
      throw new DeckError('not-found', `slidesmith has no font "${id}"`);
    }
    const copied: string[] = [];
    for (const rel of rels) {
      const target = await deckPath(config, join('lib', rel)); // refuses links
      if (await exists(target)) continue;
      await writeLibFile(config, rel, await readFile(v.files.get(rel)!.abs));
      copied.push(rel);
    }
    await recordCopies(config, v, copied, false);
    return { copied: copied.length };
  });
}

interface UndoRecord {
  before: Map<string, Buffer | null>;
  after: Map<string, Buffer | null>;
}
const undoRecords = new Map<string, UndoRecord>();

/**
 * Update `lib/`: add missing files, replace outdated slidesmith copies and the edited/different
 * files listed in `replace`. Returns an id for {@link restoreLib} (null when nothing changed).
 */
export function updateLib(
  config: Config,
  replace: readonly string[],
): Promise<{ updateId: string | null; changed: number }> {
  return serialized(async () => {
    await stat(config.deckDir);
    const v = await vendorManifest(config);
    for (const rel of replace) {
      if (!v.files.has(rel)) {
        throw new DeckError('unsafe-path', `Not a file slidesmith ships: lib/${rel}`);
      }
    }
    const m = await readDeckManifest(config);
    const statuses = await classifyAll(config, v, m);
    const ticked = new Set(replace);
    const before = new Map<string, Buffer | null>();
    const after = new Map<string, Buffer | null>();
    const files: Record<string, string> = {};
    for (const [rel, f] of v.files) {
      const entry = statuses.get(rel);
      if (!entry) {
        // A font the deck doesn't use: not copied; an old record stays.
        if (m.files?.[rel]) files[rel] = m.files[rel];
        continue;
      }
      const { status } = entry;
      const write =
        status === 'missing' ||
        status === 'outdated' ||
        ((status === 'edited' || status === 'different') && ticked.has(rel));
      if (write) {
        const abs = await deckPath(config, join('lib', rel)); // refuses links
        before.set(rel, await readOrNull(abs));
        const bytes = await readFile(f.abs);
        await writeLibFile(config, rel, bytes);
        after.set(rel, bytes);
        files[rel] = f.hash;
      } else if (status === 'current') {
        files[rel] = f.hash;
      } else if (status === 'edited' && m.files?.[rel]) {
        files[rel] = m.files[rel]; // kept: still counts as edited (kept `different` files stay so)
      }
    }
    if (!before.size && m.files) return { updateId: null, changed: 0 };
    const manifestPath = await deckPath(config, join('lib', LIB_MANIFEST));
    const oldManifest = await readOrNull(manifestPath);
    const newManifest = await writeManifest(config, v.versions, files);
    if (!before.size) return { updateId: null, changed: 0 };
    before.set(LIB_MANIFEST, oldManifest);
    after.set(LIB_MANIFEST, newManifest);
    const updateId = randomBytes(8).toString('hex');
    undoRecords.set(updateId, { before, after });
    while (undoRecords.size > UNDO_RECORDS) undoRecords.delete(undoRecords.keys().next().value!);
    return { updateId, changed: before.size - 1 };
  });
}

/** Put `lib/` back into the state before (undo) or after (redo) an update. */
export function restoreLib(
  config: Config,
  updateId: string,
  state: 'before' | 'after',
): Promise<{ restored: number }> {
  return serialized(async () => {
    const record = undoRecords.get(updateId);
    if (!record) {
      throw new DeckError(
        'lib-undo-gone',
        'The lib/ update can’t be undone any more: slidesmith was restarted since.',
      );
    }
    await stat(config.deckDir);
    for (const [rel, bytes] of record[state]) {
      if (bytes === null) await rm(await deckPath(config, join('lib', rel)), { force: true });
      else await writeLibFile(config, rel, bytes);
    }
    return { restored: record[state].size };
  });
}
