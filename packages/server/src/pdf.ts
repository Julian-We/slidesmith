/**
 * PDF import: convert one page of a PDF in `assets/` to SVG with poppler's `pdftocairo` (installed
 * in the Docker image). The tools run without a shell, with a time limit; the output is written to
 * a temporary folder and stored in `assets/` through `saveAsset` (same rules as uploads).
 */
import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Config } from './config';
import { DeckError, deckPath, saveAsset } from './deck-files';

const TIMEOUT_MS = 60_000;

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH ?? '' } },
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return reject(
            new DeckError(
              'no-tool',
              'PDF import needs poppler (pdfinfo, pdftocairo). The slidesmith Docker image includes it; without Docker, install it (macOS: brew install poppler; Linux: the poppler-utils package).',
            ),
          );
        }
        const why = String(stderr).trim().split('\n')[0] || err.message;
        reject(new DeckError('bad-asset', `Could not read the PDF: ${why}`));
      },
    );
  });
}

/** Number of pages (`pdfinfo`). */
async function pageCount(file: string): Promise<number> {
  const info = await run('pdfinfo', [file]);
  const m = /^Pages:\s+(\d+)/m.exec(info);
  if (!m) throw new DeckError('bad-asset', 'Could not read the number of pages of the PDF');
  return Number(m[1]);
}

/**
 * Convert page `page` (1-based) of `assets/<name>.pdf` to `assets/<name>.svg` (`-pN` for PDFs with
 * several pages). Without `page`, a PDF with several pages only returns `{ pages }`.
 */
export async function pdfToSvg(
  config: Config,
  rel: string,
  page?: number,
): Promise<{ pages: number; path?: string }> {
  if (!/^assets\/[^/\\]+\.pdf$/i.test(rel))
    throw new DeckError('bad-asset', 'Not a PDF in assets/');
  const file = await deckPath(config, rel);
  const st = await lstat(file).catch(() => null);
  if (!st?.isFile()) throw new DeckError('not-found', `${rel} not found`);
  const pages = await pageCount(file);
  if (page === undefined && pages > 1) return { pages };
  const p = page ?? 1;
  if (!Number.isInteger(p) || p < 1 || p > pages) {
    throw new DeckError('bad-asset', `The PDF has no page ${p}`);
  }
  const tmp = await mkdtemp(join(tmpdir(), 'ss-pdf-'));
  try {
    const out = join(tmp, 'page.svg');
    await run('pdftocairo', ['-svg', '-f', String(p), '-l', String(p), file, out]);
    const bytes = await readFile(out);
    const stem = rel.slice('assets/'.length, -'.pdf'.length);
    const saved = await saveAsset(config, `${stem}${pages > 1 ? `-p${p}` : ''}.svg`, bytes);
    return { pages, path: saved.path };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
