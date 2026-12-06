/**
 * File-system errors → a status, a code and a message for the user. Messages name the folder as
 * the user knows it (the host path), never the container's `/deck` or `/config` mounts.
 */
import { existsSync } from 'node:fs';
import { basename, dirname, relative, sep } from 'node:path';
import type { Config } from './config';

export type FsErrorCode = 'no-permission' | 'read-only' | 'disk-full' | 'deck-gone' | 'io';

export interface MappedError {
  status: number;
  code: FsErrorCode;
  message: string;
}

function inside(root: string, path: string): string | null {
  const rel = relative(root, path);
  if (rel === '') return '';
  if (rel.startsWith('..') || rel.startsWith(sep) || rel.includes(`..${sep}`)) return null;
  return rel;
}

/** The host path for a path inside the deck or templates folder (temp files → their folder). */
export function hostPathOf(config: Config, path: string | undefined): string | null {
  if (!path) return null;
  // Atomic writes go through `.<random>.slidesmith-tmp` next to the target.
  const p = /^\..*\.slidesmith-tmp$/.test(basename(path)) ? dirname(path) : path;
  for (const [root, host] of [
    [config.deckDir, config.hostDeckPath],
    [config.templatesDir, config.hostTemplatesPath],
  ] as const) {
    const rel = inside(root, p);
    if (rel === null) continue;
    if (rel === '') return host;
    return `${host.replace(/\/+$/, '')}/${rel.split(sep).join('/')}`;
  }
  return null;
}

export function mapFsError(config: Config, err: unknown): MappedError | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as NodeJS.ErrnoException;
  const where = hostPathOf(config, e.path) ?? config.hostDeckPath;
  switch (e.code) {
    case 'EACCES':
    case 'EPERM':
      return {
        status: 403,
        code: 'no-permission',
        message: `No permission to change ${where}. Check that this folder and its files belong to you and are writable.`,
      };
    case 'EROFS':
      return {
        status: 403,
        code: 'read-only',
        message: `${where} is on a read-only disk, so slidesmith can't save there.`,
      };
    case 'ENOSPC':
    case 'EDQUOT':
      return {
        status: 507,
        code: 'disk-full',
        message: `The disk with ${config.hostDeckPath} is full. Free some space; slidesmith keeps trying to save.`,
      };
    case 'ENOENT':
    case 'ENOTDIR':
    case 'ESTALE':
      if (!existsSync(config.deckDir) || e.code === 'ESTALE') {
        return {
          status: 410,
          code: 'deck-gone',
          message: `The deck folder ${config.hostDeckPath} was moved or deleted.`,
        };
      }
      return null;
    case 'EIO':
    case 'ETIMEDOUT':
      return {
        status: 503,
        code: 'io',
        message: `Could not read or write ${where} (input/output error). Files in iCloud Drive with "Optimize Mac Storage" or on a network drive may not be available: download them, or move the deck to a local folder.`,
      };
    default:
      return null;
  }
}
