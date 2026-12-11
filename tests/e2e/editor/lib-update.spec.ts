/**
 * Phase 8b-3: updating the deck's lib/: banner for older slidesmith files, Not now, Setup →
 * Check for updates…, edited files kept unless ticked, undo/redo restoring the files.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Page } from '@playwright/test';
import { createStarterDeck } from '../../../packages/deck-core/src/index';
import { expect, repo, test, waitForPreview, type DeckServer } from './fixtures';

const vendorDir = join(repo, 'build/vendor');
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** The files every deck's lib/ gets (theme designer fonts are copied only when used). */
function vendorFiles(dir = vendorDir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const abs = join(dir, name);
    const rel = relative(vendorDir, abs);
    if (rel === 'fonts') return [];
    if (statSync(abs).isDirectory()) return vendorFiles(abs);
    return rel === 'versions.json' ? [] : [rel];
  });
}

const vendor = (rel: string) => readFileSync(join(vendorDir, rel), 'utf8');
const OLD_SVG_ANIM = `${vendor('svg-anim/svg-anim.js')}\n// an older build\n`;
const EDITED_THEME = `${vendor('reveal/theme/white.css')}\n/* my edit */\n`;

/** A deck whose svg-anim is an older slidesmith copy and whose white theme was edited. */
async function oldDeck(startDeck: (o?: object) => Promise<DeckServer>): Promise<DeckServer> {
  const deck = await startDeck({
    files: { 'index.html': createStarterDeck({ title: 'Lib' }) },
    withLib: true,
  });
  const files: Record<string, string> = {};
  for (const rel of vendorFiles()) files[rel] = sha(readFileSync(join(vendorDir, rel)));
  files['svg-anim/svg-anim.js'] = sha(OLD_SVG_ANIM);
  // The record is slidesmith's original theme, the file on disk was edited since.
  deck.write('lib/svg-anim/svg-anim.js', OLD_SVG_ANIM);
  deck.write('lib/reveal/theme/white.css', EDITED_THEME);
  deck.write(
    'lib/versions.json',
    JSON.stringify({ 'reveal.js': '6.0.2', katex: '0.19.1', 'svg-anim': '0.1.0', files }),
  );
  return deck;
}

const banner = (page: Page) => page.getByTestId('lib-banner');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Update lib/' });

async function openFromSetup(page: Page) {
  await page.getByRole('tab', { name: 'Setup' }).click();
  await page.getByRole('button', { name: 'Check for updates…' }).click();
  await expect(dialog(page)).toBeVisible();
}

test('banner, Not now, update keeps edited files, undo/redo, tick to replace', async ({
  page,
  startDeck,
}) => {
  const deck = await oldDeck(startDeck);
  await page.goto(deck.url);
  await waitForPreview(page);

  await expect(banner(page)).toContainText('svg-anim 0.1.0 → 0.2.0');
  await banner(page).getByRole('button', { name: 'Not now' }).click();
  await expect(banner(page)).toHaveCount(0);
  await page.reload();
  await waitForPreview(page);
  await expect(page.getByRole('tab', { name: 'Setup' })).toBeVisible();
  await expect(banner(page)).toHaveCount(0);

  // Setup shows the status and opens the dialog.
  await page.getByRole('tab', { name: 'Setup' }).click();
  await expect(page.getByTestId('lib-setup-status')).toHaveText(
    '1 older file, 1 file differs from slidesmith’s.',
  );
  await openFromSetup(page);
  await expect(dialog(page).getByTestId('lib-changes')).toContainText('svg-anim 0.1.0 → 0.2.0');
  const themeBox = dialog(page).getByRole('checkbox', { name: /lib\/reveal\/theme\/white\.css/ });
  await expect(themeBox).not.toBeChecked();
  await dialog(page).getByRole('button', { name: 'Update' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText(
    'Updated 1 file. Undo restores the previous ones.',
  );
  expect(deck.read('lib/svg-anim/svg-anim.js')).toBe(vendor('svg-anim/svg-anim.js'));
  expect(deck.read('lib/reveal/theme/white.css')).toBe(EDITED_THEME);
  expect(JSON.parse(deck.read('lib/versions.json'))['svg-anim']).toBe('0.2.0');
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('lib-setup-status')).toHaveText(
    '1 file differs from slidesmith’s.',
  );
  await waitForPreview(page);

  // Undo puts the old files back; redo updates again. Neither touches index.html.
  const html = deck.read();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read('lib/svg-anim/svg-anim.js')).toBe(OLD_SVG_ANIM);
  await expect(page.getByTestId('lib-setup-status')).toHaveText(
    '1 older file, 1 file differs from slidesmith’s.',
  );
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect
    .poll(() => deck.read('lib/svg-anim/svg-anim.js'))
    .toBe(vendor('svg-anim/svg-anim.js'));
  expect(deck.read()).toBe(html);

  // Ticking the edited file replaces it too.
  await openFromSetup(page);
  await expect(dialog(page)).toContainText('up to date');
  await themeBox.check();
  await dialog(page).getByRole('button', { name: 'Update' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText(/Updated 1 file/);
  expect(deck.read('lib/reveal/theme/white.css')).toBe(vendor('reveal/theme/white.css'));
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('lib-setup-status')).toHaveText(/^Up to date \(reveal\.js 6/);
  await expect(banner(page)).toHaveCount(0);
});

test('the banner opens the dialog; a new deck has no banner', async ({ page, startDeck }) => {
  const deck = await oldDeck(startDeck);
  await page.goto(deck.url);
  await waitForPreview(page);
  await banner(page).getByRole('button', { name: 'Update lib/…' }).click();
  await dialog(page).getByRole('button', { name: 'Update' }).click();
  await expect(dialog(page).getByRole('status')).toHaveText(/Updated 1 file/);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(banner(page)).toHaveCount(0);

  const fresh = await startDeck();
  await page.goto(fresh.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await page.getByRole('tab', { name: 'Setup' }).click();
  await expect(page.getByTestId('lib-setup-status')).toHaveText(/^Up to date/);
  await expect(banner(page)).toHaveCount(0);
  const manifest = JSON.parse(fresh.read('lib/versions.json'));
  expect(manifest['svg-anim']).toBe('0.2.0');
  expect(Object.keys(manifest.files).length).toBe(vendorFiles().length);
});
