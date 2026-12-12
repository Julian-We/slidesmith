/**
 * Playwright fixture: start the real slidesmith server (built bundle) on a free port with a fresh
 * temporary deck folder per test. Requires `npm run build` (done by `npm run test:e2e`).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type FrameLocator, type Locator, type Page } from '@playwright/test';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));

export interface DeckServer {
  url: string;
  dir: string;
  /** The user templates folder of this server (empty at start). */
  templatesDir: string;
  read(path?: string): string;
  write(path: string, content: string): void;
  /** Fake AI (with `ai` option): queue answers, read the last request the server received. */
  aiQueue(...answers: FakeAiAnswer[]): void;
  aiLastRequest(): { system: string; prompt: string; model: string; schema: boolean } | null;
  /** Stop the server (like Ctrl+C in the launcher's terminal). */
  stop(): Promise<void>;
  /** Start it again on the same port. */
  restart(): Promise<void>;
}

/** One canned answer of the fake AI runner (server `SLIDESMITH_AI_FAKE`). */
export interface FakeAiAnswer {
  text?: string;
  structured?: unknown;
  delayMs?: number;
  error?: { code: string; message: string };
}

interface StartOptions {
  /** Files to put into the deck folder before the server starts. */
  files?: Record<string, string>;
  /** Copy the vendored runtime into lib/ (like a deck created by slidesmith). */
  withLib?: boolean;
  /** Use this user templates folder (to share one between two servers). */
  templatesDir?: string;
  /** Run the server with the fake AI runner (never real calls). */
  ai?: boolean;
}

export const test = base.extend<{
  startDeck: (opts?: StartOptions) => Promise<DeckServer>;
  failOnPageErrors: void;
  pinLayout: void;
}>({
  // Phase 9b: keep the pre-9b column widths (slide list 240, right column 300, editors ~38 %),
  // so the slide's scale in the test window stays the same. Only when nothing is stored, so tests
  // that resize keep their widths across reloads.
  pinLayout: [
    async ({ context }, use) => {
      await context.addInitScript(() => {
        try {
          if (!localStorage.getItem('slidesmith.layout')) {
            localStorage.setItem(
              'slidesmith.layout',
              JSON.stringify({ list: 240, panel: 300, editor: 480 }),
            );
          }
        } catch {
          // opaque origins (about:blank, file:) have no storage
        }
      });
      await use();
    },
    { auto: true },
  ],
  // Any uncaught error in the editor or the preview fails the test.
  failOnPageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.stack ?? String(e)));
      await use();
      expect(errors, 'uncaught page errors').toEqual([]);
    },
    { auto: true },
  ],
  // Playwright requires an object pattern for the fixtures argument.
  // eslint-disable-next-line no-empty-pattern
  startDeck: async ({}, use) => {
    const procs: ChildProcess[] = [];
    const dirs: string[] = [];
    await use(async ({ files = {}, withLib = false, templatesDir: sharedTemplates, ai } = {}) => {
      const dir = mkdtempSync(join(tmpdir(), 'slidesmith-e2e-'));
      dirs.push(dir);
      const aiDir = mkdtempSync(join(tmpdir(), 'slidesmith-e2e-ai-'));
      dirs.push(aiDir);
      let templatesDir = sharedTemplates;
      if (!templatesDir) {
        templatesDir = mkdtempSync(join(tmpdir(), 'slidesmith-e2e-templates-'));
        dirs.push(templatesDir);
      }
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
      if (withLib) cpSync(join(repo, 'build/vendor'), join(dir, 'lib'), { recursive: true });
      const env = { ...process.env };
      // Never a real AI call from tests: no token, and the fake runner when asked for.
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      if (ai) env.SLIDESMITH_AI_FAKE = aiDir;
      const spawnServer = (port: string) => {
        const proc = spawn('node', [join(repo, 'packages/server/dist/main.js')], {
          env: {
            ...env,
            PORT: port,
            HOST: '127.0.0.1',
            SLIDESMITH_DECK_DIR: dir,
            SLIDESMITH_TEMPLATES_DIR: templatesDir,
            // The listen address is logged at debug level only.
            SLIDESMITH_LOG: 'debug',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        procs.push(proc);
        const ready = new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('server did not start')), 15_000);
          let buffer = '';
          const onData = (chunk: Buffer) => {
            buffer += chunk.toString();
            const m = /Server listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(buffer);
            if (m) {
              clearTimeout(timer);
              resolve(`${m[1]}/`);
            }
          };
          proc.stdout!.on('data', onData);
          proc.stderr!.on('data', onData);
          proc.on('exit', (code) => reject(new Error(`server exited with ${code}`)));
        });
        return { proc, ready };
      };
      let current = spawnServer('0');
      const url = await current.ready;
      return {
        url,
        dir,
        templatesDir,
        read: (path = 'index.html') => readFileSync(join(dir, path), 'utf8'),
        write: (path, content) => writeFileSync(join(dir, path), content),
        aiQueue: (...answers) => {
          const file = join(aiDir, 'queue.json');
          let queue: FakeAiAnswer[] = [];
          try {
            queue = JSON.parse(readFileSync(file, 'utf8')) as FakeAiAnswer[];
          } catch {
            // no queue yet
          }
          writeFileSync(file, JSON.stringify([...queue, ...answers]));
        },
        stop: async () => {
          const { proc } = current;
          if (proc.exitCode !== null) return;
          await new Promise<void>((resolve) => {
            proc.once('exit', () => resolve());
            proc.kill('SIGTERM');
          });
        },
        restart: async () => {
          current = spawnServer(new URL(url).port);
          await current.ready;
        },
        aiLastRequest: () => {
          try {
            return JSON.parse(readFileSync(join(aiDir, 'last-request.json'), 'utf8'));
          } catch {
            return null;
          }
        },
      };
    });
    for (const p of procs) p.kill('SIGTERM');
    // A server that was just sent SIGTERM may still write a file (ENOTEMPTY): retry.
    for (const d of dirs)
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  },
});

export { expect };

/** The slide rows of the sidebar (not the ⋯ menus or the "New slide" button). */
export function slideRows(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Slides' }).locator('button[data-key]');
}

export function preview(page: Page): FrameLocator {
  return page.frameLocator('iframe.preview-frame');
}

/** Wait until the preview's reveal.js is running and elements are selectable. */
export async function waitForPreview(page: Page) {
  await expect(page.locator('.stage-overlay')).toHaveCount(0, { timeout: 15_000 });
  await expect(preview(page).locator('[data-ss-selectable]').first()).toBeAttached();
}

/** Start editing the text of an element (double-click) and wait for the caret. */
export async function editText(page: Page, locator: Locator) {
  await locator.dblclick();
  await expect(locator).toHaveAttribute('contenteditable', 'true');
}

/** Replace the whole text of an element in the preview by typing. */
export async function retype(page: Page, selector: string, text: string) {
  const el = preview(page).locator(selector);
  await editText(page, el);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
}

/**
 * Click an editable element and put the caret `fromEnd` characters before the end of its text.
 * (`End` does not move the caret on macOS in Firefox/WebKit, so set the selection directly.)
 */
export async function caretNearEnd(page: Page, locator: Locator, fromEnd = 0) {
  if ((await locator.getAttribute('contenteditable')) !== 'true') await editText(page, locator);
  await locator.evaluate((el, back) => {
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    while (walker.nextNode()) last = walker.currentNode as Text;
    const range = el.ownerDocument.createRange();
    if (last) range.setStart(last, Math.max(0, last.length - back));
    else range.selectNodeContents(el);
    range.collapse(true);
    const sel = el.ownerDocument.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  }, fromEnd);
}

export function fixture(name: string): string {
  return readFileSync(join(repo, 'tests/fixtures', name), 'utf8');
}
