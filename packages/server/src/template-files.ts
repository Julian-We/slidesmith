/**
 * Slide templates on disk: built-ins (read-only, shipped with the app) and user templates in the
 * config folder (`/config/templates` in the container, mounted read-write by the launcher).
 * Writes use the same checks as deck files: resolved inside the folder, no symbolic links,
 * atomic replace. Parsing and sanitizing happen in the editor (deck-core `parseTemplate`); the
 * server only refuses markup with `<script>` as a safeguard.
 */
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config';
import { atomicWrite, DeckError, exists, resolveInside, serialized } from './deck-files';

export interface TemplateFile {
  /** `builtin:<file>` or `user:<file>`. */
  id: string;
  file: string;
  source: 'builtin' | 'user';
  html: string | null;
  /** Why the file can't be used (html is null then). */
  error?: string;
}

const MAX_TEMPLATE_BYTES = 32 * 1024 * 1024;

async function readFolder(dir: string, source: 'builtin' | 'user'): Promise<TemplateFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return []; // no folder: no templates
  }
  const result: TemplateFile[] = [];
  for (const file of names.filter((n) => /\.html?$/i.test(n) && !n.startsWith('.')).sort()) {
    const id = `${source}:${file}`;
    const info = await lstat(join(dir, file));
    if (!info.isFile()) {
      result.push({ id, file, source, html: null, error: 'not a regular file' });
    } else if (info.size > MAX_TEMPLATE_BYTES) {
      result.push({ id, file, source, html: null, error: 'larger than 32 MB' });
    } else {
      result.push({ id, file, source, html: await readFile(join(dir, file), 'utf8') });
    }
  }
  return result;
}

export async function listTemplates(config: Config): Promise<TemplateFile[]> {
  return [
    ...(await readFolder(config.builtinTemplatesDir, 'builtin')),
    ...(await readFolder(config.templatesDir, 'user')),
  ];
}

/** A safe file name for a template: letters, digits, space, `._-`; `.html` appended. */
export function templateFileName(name: string): string {
  const stem = name
    .normalize('NFC')
    .replace(/\.html?$/i, '')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '-')
    .replace(/\s*-[\s-]*/g, '-')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .slice(0, 80);
  return `${stem || 'template'}.html`;
}

/** Save a user template. Refuses to replace an existing file unless `overwrite` is set. */
export function saveTemplate(
  config: Config,
  name: string,
  html: string,
  overwrite = false,
): Promise<{ id: string; file: string }> {
  return serialized(async () => {
    if (/<script[\s>/]/i.test(html)) {
      throw new DeckError('bad-template', 'Templates must not contain <script>');
    }
    if (!/<section[\s>]/i.test(html)) {
      throw new DeckError('bad-template', 'A template needs a <section>');
    }
    const file = templateFileName(name);
    await mkdir(config.templatesDir, { recursive: true });
    const target = await resolveInside(config.templatesDir, file);
    if (await exists(target)) {
      if (!overwrite) throw new DeckError('exists', `A template named ${file} already exists`);
      if (!(await lstat(target)).isFile()) {
        throw new DeckError('unsafe-path', `${file} is not a regular file`);
      }
      await atomicWrite(target, html);
    } else {
      await writeFile(target, html, { flag: 'wx' });
    }
    return { id: `user:${file}`, file };
  });
}

/** Delete a user template (built-ins can't be deleted). */
export function deleteTemplate(config: Config, id: string): Promise<void> {
  return serialized(async () => {
    const m = /^user:([^/\\]+\.html?)$/i.exec(id);
    if (!m) throw new DeckError('not-found', 'Only user templates can be deleted');
    const target = await resolveInside(config.templatesDir, m[1]!);
    if (!(await exists(target)) || !(await lstat(target)).isFile()) {
      throw new DeckError('not-found', `No template ${m[1]}`);
    }
    await rm(target);
  });
}
