/**
 * Phase 1 end-to-end tests: real server + built editor + real browsers.
 * create deck → edit text inline → autosave → file on disk; undo/redo; reload; list items;
 * conflicts; HTML editor; switching to the bundled reveal.js; lossless round trip.
 */
import { JSDOM } from 'jsdom';
import { parseDeck, serializeDeck } from '../../../packages/deck-core/src/index';
import {
  caretNearEnd,
  editText,
  expect,
  fixture,
  preview,
  retype,
  slideRows,
  test,
  waitForPreview,
} from './fixtures';

const parser = new new JSDOM('').window.DOMParser();

/** The deck file after a given DOM change, exactly as slidesmith should save it. */
function expectedAfter(source: string, change: (doc: Document) => void): string {
  const doc = parseDeck(source, parser);
  change(doc);
  return serializeDeck(doc);
}

test('create a deck in an empty folder, edit the title inline, autosave to index.html', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByLabel('Title').fill('My Talk');
  await page.getByRole('button', { name: 'Create deck' }).click();

  await expect(slideRows(page)).toHaveText([/1\s*My Talk/, /2\s*First slide/]);
  expect(deck.read()).toContain('<h1>My Talk</h1>');
  expect(deck.read('lib/reveal/reveal.js').length).toBeGreaterThan(1000);
  expect(deck.read('theme/custom.css')).toContain('--r-main-font-size');

  await waitForPreview(page);
  const created = deck.read();
  await retype(page, 'h1', 'Hello World');
  await expect.poll(() => deck.read()).toContain('<h1>Hello World</h1>');
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  // Only the heading changed.
  expect(deck.read()).toBe(
    expectedAfter(created, (doc) => (doc.querySelector('h1')!.innerHTML = 'Hello World')),
  );
  await expect(page.getByRole('navigation', { name: 'Slides' })).toContainText('Hello World');
});

test('undo and redo text edits with the keyboard and buttons; edits survive a reload', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);

  await retype(page, 'p', 'First edit');
  await page.keyboard.press('Escape');
  await expect.poll(() => deck.read()).toContain('<p>First edit</p>');

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => deck.read()).toContain('<p>Subtitle</p>');
  await expect(preview(page).locator('p').first()).toHaveText('Subtitle');

  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(() => deck.read()).toContain('<p>First edit</p>');
  await expect(preview(page).locator('p').first()).toHaveText('First edit');

  await page.reload();
  await waitForPreview(page);
  await expect(preview(page).locator('p').first()).toHaveText('First edit');
});

test('Enter splits a list item, Backspace in an empty item removes it', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();

  const items = preview(page).locator('li');
  await caretNearEnd(page, items.nth(0));
  await page.keyboard.press('Enter');
  await page.keyboard.type('Inserted');
  await page.keyboard.press('Escape');
  await expect
    .poll(() => deck.read())
    .toMatch(/<li>First point<\/li>\s*<li>Inserted<\/li>\s*<li>Second point<\/li>/);

  // Split in the middle of an item.
  await caretNearEnd(page, items.nth(2), ' point'.length);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect.poll(() => deck.read()).toMatch(/<li>Second<\/li><li> point<\/li>/);

  // Empty the new item and remove it with Backspace.
  await editText(page, items.nth(3));
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect.poll(() => deck.read()).not.toContain('<li> point</li>');
  await expect(items).toHaveCount(4);
});

test('a change on disk is detected on save and can be reloaded', async ({ page, startDeck }) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);

  deck.write('index.html', deck.read().replace('First slide', 'Changed by hand'));
  await retype(page, 'h1', 'Editor change');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('conflict-banner')).toBeVisible();
  expect(deck.read()).toContain('Changed by hand');
  expect(deck.read()).not.toContain('Editor change');

  await page.getByRole('button', { name: 'Reload from disk' }).click();
  await expect(page.getByTestId('conflict-banner')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Slides' })).toContainText('Changed by hand');
});

test('a conflict can be resolved by overwriting', async ({ page, startDeck }) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);

  deck.write('index.html', deck.read().replace('First slide', 'Changed by hand'));
  await retype(page, 'h1', 'Editor wins');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Overwrite with my version' }).click();
  await expect.poll(() => deck.read()).toContain('<h1>Editor wins</h1>');
  expect(deck.read()).not.toContain('Changed by hand');
});

test('the HTML editor replaces a slide and can add slides; undo restores', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck();
  await page.goto(deck.url);
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  await page.getByRole('button', { name: /2\s*First slide/ }).click();
  await page.getByRole('button', { name: 'Edit HTML' }).click();

  const editor = page.getByTestId('html-editor').locator('.cm-content');
  await expect(editor).toContainText('First slide');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  // CodeMirror auto-closes tags, so insert the text in one go.
  await page.keyboard.insertText(
    '<section><h2>Replaced</h2></section>\n<section data-state="added"><h2>Added</h2></section>',
  );
  await page.getByRole('button', { name: 'Apply' }).click();

  const nav = slideRows(page);
  await expect(nav).toHaveText([/1/, /2\s*Replaced/, /3\s*Added/]);
  await expect
    .poll(() => deck.read())
    .toContain('<section data-state="added"><h2>Added</h2></section>');

  // Invalid HTML is rejected with a message.
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText('<div>not a section</div>');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('alert')).toContainText('Only <section> elements');

  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(nav).toHaveText([/1/, /2\s*First slide/]);
  await expect.poll(() => deck.read()).not.toContain('Added');
});

const cdnDeck = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>CDN deck</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/theme/black.css">
</head><body><div class="reveal"><div class="slides"><section><h2>From a CDN</h2></section></div></div>
<script src="https://cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.js"></script>
<script>Reveal.initialize({ hash: true });</script>
</body></html>`;

test('a deck loading reveal.js from a CDN previews offline and can switch to the bundled copy', async ({
  page,
  startDeck,
}) => {
  // Block the network: the preview must use the bundled reveal.js.
  await page.route(/cdn\.jsdelivr\.net/, (route) => route.abort());
  const deck = await startDeck({ files: { 'index.html': cdnDeck } });
  await page.goto(deck.url);
  await waitForPreview(page);
  await expect(preview(page).locator('h2')).toHaveText('From a CDN');

  const banner = page.getByTestId('reveal-banner');
  await expect(banner).toBeVisible();
  // Nothing is written before the user agrees.
  expect(deck.read()).toBe(cdnDeck);

  await banner.getByRole('button', { name: 'Use bundled reveal.js' }).click();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => deck.read()).toContain('href="lib/reveal/theme/black.css"');
  expect(deck.read()).toContain('<script src="lib/reveal/reveal.js"></script>');
  expect(deck.read('lib/reveal/reveal.js').length).toBeGreaterThan(1000);
  expect(deck.read()).toBe(
    expectedAfter(cdnDeck, (doc) => {
      const links = doc.querySelectorAll('link');
      links[0]!.setAttribute('href', 'lib/reveal/reveal.css');
      links[1]!.setAttribute('href', 'lib/reveal/theme/black.css');
      doc.querySelector('script')!.setAttribute('src', 'lib/reveal/reveal.js');
    }),
  );

  // Undoable.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect
    .poll(() => deck.read())
    .toContain('cdn.jsdelivr.net/npm/reveal.js@5.1.0/dist/reveal.js');
});

test('"Keep as is" hides the offer for this deck', async ({ page, startDeck }) => {
  await page.route(/cdn\.jsdelivr\.net/, (route) => route.abort());
  const deck = await startDeck({ files: { 'index.html': cdnDeck } });
  await page.goto(deck.url);
  await page.getByTestId('reveal-banner').getByRole('button', { name: 'Keep as is' }).click();
  await expect(page.getByTestId('reveal-banner')).toHaveCount(0);
  await page.reload();
  await waitForPreview(page);
  await expect(page.getByTestId('reveal-banner')).toHaveCount(0);
  expect(deck.read()).toBe(cdnDeck);
});

test('editing one word of the kitchen-sink deck (with inlined embryo.svg) changes nothing else', async ({
  page,
  startDeck,
}) => {
  const embryo = fixture('embryo.svg')
    .replace(/<\?xml[^>]*\?>\s*/, '')
    .replace(/<!DOCTYPE[^>]*>\s*/, '');
  const source = fixture('decks/kitchen-sink.html').replace('<!-- EMBRYO_SVG -->', embryo);
  const deck = await startDeck({ files: { 'index.html': source }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  await expect(page.getByTestId('reveal-banner')).toHaveCount(0);

  await page.getByRole('button', { name: /2\.1\s*Vertical one/ }).click();
  await retype(page, '#vertical-1 h2', 'Vertical edited');
  await page.keyboard.press('Escape');
  await expect.poll(() => deck.read()).toContain('Vertical edited');
  expect(deck.read()).toBe(
    expectedAfter(
      source,
      (doc) => (doc.querySelector('#vertical-1 h2')!.innerHTML = 'Vertical edited'),
    ),
  );
});

test('a folder whose index.html is not a reveal deck is left untouched', async ({
  page,
  startDeck,
}) => {
  const html = '<!DOCTYPE html><html><body><p>Just a page</p></body></html>';
  const deck = await startDeck({ files: { 'index.html': html } });
  await page.goto(deck.url);
  await expect(page.getByRole('heading')).toContainText('not a reveal.js presentation');
  expect(deck.read()).toBe(html);
});

test('a non-empty folder without index.html shows a warning before creating', async ({
  page,
  startDeck,
}) => {
  const deck = await startDeck({ files: { 'notes.txt': 'keep me' } });
  await page.goto(deck.url);
  await expect(page.getByRole('note')).toContainText('already contains files');
  await page.getByRole('button', { name: 'Create deck' }).click();
  await waitForPreview(page);
  expect(deck.read('notes.txt')).toBe('keep me');
});
