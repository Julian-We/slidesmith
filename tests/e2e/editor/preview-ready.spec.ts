/**
 * The preview is ready once reveal.js has started, even if some image or font never finishes
 * loading (e.g. a file iCloud has offloaded, read through Docker): the iframe's `load` event
 * can then take forever, and edits must still reach the preview.
 */
import { expect, preview, slideRows, test, waitForPreview } from './fixtures';

const DECK = `<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/white.css">
  </head>
  <body>
    <div class="reveal">
      <div class="slides">
        <section><h2>One</h2><img src="assets/stuck.png" alt=""></section>
        <section data-background-image="assets/stuck-bg.png"><h2>Two</h2></section>
      </div>
    </div>
    <script src="lib/reveal/reveal.js"></script>
    <script>
      Reveal.initialize({ width: 1920, height: 1080, center: false });
    </script>
  </body>
</html>
`;

test('a request that never finishes does not keep the preview loading', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'index.html': DECK }, withLib: true });
  // Never answered: the iframe's load event doesn't fire.
  await page.route('**/deck/assets/stuck*.png', () => {});
  await page.goto(deck.url);
  await waitForPreview(page);
  await expect(page.locator('.stage-overlay')).toHaveCount(0, { timeout: 5000 });

  // Edits reach the preview without a reload.
  await page.getByRole('button', { name: 'New slide' }).click();
  await page.getByRole('button', { name: 'Section header', exact: true }).click();
  await expect(slideRows(page)).toHaveCount(3);
  await expect(preview(page).locator('.slides > section')).toHaveCount(3);

  await page.getByRole('button', { name: /^1\s/ }).click();
  await page.getByRole('tab', { name: 'Setup' }).click();
  const color = page.getByRole('textbox', { name: 'Background colour', exact: true });
  await color.fill('#123456');
  await color.press('Enter');
  await expect(preview(page).locator('.backgrounds .slide-background.present')).toHaveCSS(
    'background-color',
    'rgb(18, 52, 86)',
  );
  await expect.poll(() => deck.read()).toContain('data-background-color="#123456"');
});
