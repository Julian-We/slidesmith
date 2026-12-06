/**
 * Phase 8a: the server going away (Ctrl+C), save errors with readable messages and automatic
 * retries, and the error screen after a crash.
 */
import { chmodSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, retype, test, waitForPreview, type DeckServer } from './fixtures';

/** A new deck made by slidesmith (title "Talk"), with the editor ready. */
async function newDeck(page: Page, deck: DeckServer) {
  await page.goto(deck.url);
  await page.getByLabel('Title').fill('Talk');
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
}

test('server stopped: banner, editing paused, unsaved changes downloadable, reconnects', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await newDeck(page, deck);

  await deck.stop();
  await retype(page, 'h1', 'Offline edit');
  // The text edit is committed, its save fails: the banner appears and editing is paused.
  const banner = page.getByTestId('connection-banner');
  await expect(banner).toBeVisible({ timeout: 10_000 });
  await expect(banner).toContainText('slidesmith has stopped');
  await expect(banner).toContainText('Your latest changes are not saved');
  await expect(page.getByRole('button', { name: 'Text box' })).toBeDisabled();

  const download = page.waitForEvent('download');
  await banner.getByRole('button', { name: 'Download unsaved index.html' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('index.html');
  expect(readFileSync((await file.path())!, 'utf8')).toContain('Offline edit');
  expect(deck.read()).not.toContain('Offline edit');

  // Back at the same address: the banner goes away and the pending save goes through.
  await deck.restart();
  await expect(banner).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => deck.read()).toContain('Offline edit');
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  await expect(page.getByRole('button', { name: 'Text box' })).toBeEnabled();
});

test('a failed save shows a readable message and is retried by itself', async ({
  page,
  startDeck,
}) => {
  test.skip(process.getuid?.() === 0, 'root can always write');
  const deck = await startDeck();
  await newDeck(page, deck);

  chmodSync(deck.dir, 0o555);
  try {
    await retype(page, 'h1', 'Saved later');
    await page.keyboard.press('Escape');
    const alert = page.getByRole('alert').filter({ hasText: 'Saving failed' });
    await expect(alert).toContainText('No permission to change');
    // The message names the folder, not a raw "EACCES … open" error.
    await expect(alert).not.toContainText('EACCES');
    await expect(alert).toContainText(deck.dir.split('/').pop()!);
  } finally {
    chmodSync(deck.dir, 0o755);
  }
  // No click on Retry: the automatic retry saves once the folder is writable again.
  await expect.poll(() => deck.read(), { timeout: 15_000 }).toContain('Saved later');
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
});

test('a crash in the editor shows the error screen instead of a blank page', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await newDeck(page, deck);
  await page.goto(`${deck.url}?ss-debug=crash`);
  const card = page.getByRole('alert').filter({ hasText: 'Something went wrong' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('Test crash');
  await expect(card).toContainText('Your deck is saved.');
  await expect(card.getByRole('button', { name: 'Reload editor' })).toBeVisible();
});
