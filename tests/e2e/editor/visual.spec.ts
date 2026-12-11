/**
 * Phase 2 end-to-end tests: free positioning (freeze, drag, resize, snap, nudge, rotate),
 * element commands, images into assets/, slide management in the sidebar, and the saved deck
 * rendering at the same positions without the editor.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import type { Frame, Page } from '@playwright/test';
import { parseDeck, serializeDeck } from '../../../packages/deck-core/src/index';
import { editText, expect, fixture, preview, slideRows, test, waitForPreview } from './fixtures';

const parser = new new JSDOM('').window.DOMParser();

const DECK = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Visual</title>
    <link rel="stylesheet" href="lib/reveal/reset.css">
    <link rel="stylesheet" href="lib/reveal/reveal.css">
    <link rel="stylesheet" href="lib/reveal/theme/white.css">
  </head>
  <body>
    <div class="reveal">
      <div class="slides">
        <section id="one">
          <h2>Layout</h2>
          <p class="intro" style="color: rgb(200, 0, 0)">A paragraph</p>
          <ul>
            <li>Alpha</li>
            <li>Beta</li>
          </ul>
          <aside class="notes">Notes</aside>
        </section>
        <section id="two"><h2>Second</h2></section>
        <section id="three"><h2>Third</h2></section>
      </div>
    </div>
    <script src="lib/reveal/reveal.js"></script>
    <script>Reveal.initialize({ width: 1920, height: 1080, center: false, hash: true });</script>
  </body>
</html>
`;

function previewFrame(page: Page): Frame {
  const frame = page.frames().find((f) => f.url() === 'about:srcdoc');
  if (!frame) throw new Error('no preview frame');
  return frame;
}

/** Layout of the current slide's selectable elements in canvas px, plus the reveal scale. */
async function layout(page: Page) {
  return previewFrame(page).evaluate(() => {
    const section = document.querySelector('.slides section.present:not(.stack)')!;
    const els = Array.from(section.querySelectorAll<HTMLElement>(':scope > [data-ss-selectable]'));
    return {
      scale: (window as unknown as { Reveal: { getScale(): number } }).Reveal.getScale(),
      els: els.map((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          tag: el.localName,
          // The margin edge, which is what `left`/`top` position.
          left: el.offsetLeft - parseFloat(cs.marginLeft),
          top: el.offsetTop - parseFloat(cs.marginTop),
          width: el.offsetWidth,
          height: el.offsetHeight,
          client: { x: r.x, y: r.y, width: r.width, height: r.height },
        };
      }),
    };
  });
}

/** Elements of a slide in the saved file. */
function saved(html: string, selector: string): HTMLElement[] {
  const doc = parser.parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll<HTMLElement>(selector));
}

function styleOf(html: string, selector: string): Record<string, string> {
  const el = saved(html, selector)[0];
  const out: Record<string, string> = {};
  for (const decl of (el?.getAttribute('style') ?? '').split(';')) {
    const i = decl.indexOf(':');
    if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
  }
  return out;
}

const px = (value: string | undefined) => Number.parseFloat(value ?? 'NaN');

/** Drag with the mouse by a screen-pixel delta, in small steps like a real pointer. */
async function dragBy(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

/** Screen position of a point inside the preview element (`fx`, `fy` as fractions of its box). */
async function pointIn(page: Page, selector: string, fx = 0.5, fy = 0.5) {
  const box = (await preview(page).locator(selector).first().boundingBox())!;
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

async function setSnapping(page: Page, on: boolean) {
  await previewFrame(page).evaluate((value) => {
    const m = (window as unknown as { __slidesmithMoveable?: { snappable: boolean } })
      .__slidesmithMoveable;
    if (m) m.snappable = value;
  }, on);
}

async function open(page: Page, startDeck: Parameters<Parameters<typeof test>[2]>[0]['startDeck']) {
  const deck = await startDeck({ files: { 'index.html': DECK }, withLib: true });
  await page.goto(deck.url);
  await waitForPreview(page);
  return deck;
}

test('the first drag freezes the slide where it rendered; undo restores the flow layout', async ({
  page,
  startDeck,
}) => {
  const deck = await open(page, startDeck);
  // The first save normalizes formatting (allowed); undo must give exactly that back.
  const original = serializeDeck(parseDeck(DECK, parser));
  const before = await layout(page);
  await setSnapping(page, false);

  const start = await pointIn(page, '#one ul', 0.3, 0.3);
  await dragBy(page, start.x, start.y, 60, 40);
  await expect.poll(() => deck.read()).toContain('position: absolute');

  const after = await layout(page);
  const html = deck.read();
  // Every other element stays exactly where it was on screen; the file says the same.
  for (const [i, el] of before.els.entries()) {
    const now = after.els[i]!;
    const moved = el.tag === 'ul';
    const dx = moved ? 60 : 0;
    const dy = moved ? 40 : 0;
    expect(Math.abs(now.client.x - el.client.x - dx)).toBeLessThan(1.5);
    expect(Math.abs(now.client.y - el.client.y - dy)).toBeLessThan(1.5);
    expect(Math.abs(now.client.width - el.client.width)).toBeLessThan(1.5);
    expect(Math.abs(now.client.height - el.client.height)).toBeLessThan(1.5);
  }
  for (const tag of ['h2', 'p', 'ul']) {
    const style = styleOf(html, `#one > ${tag}`);
    expect(style.position).toBe('absolute');
    expect(style.height).toBeUndefined(); // text keeps height: auto
    const now = after.els.find((e) => e.tag === tag)!;
    expect(Math.abs(px(style.left) - now.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(px(style.top) - now.top)).toBeLessThanOrEqual(1);
  }
  // Declarations slidesmith doesn't own are kept; notes are never positioned.
  expect(styleOf(html, '#one > p').color).toBe('rgb(200, 0, 0)');
  expect(saved(html, '#one > aside')[0]!.getAttribute('style')).toBeNull();
  // The drag distance is screen px ÷ scale.
  const ulStyle = styleOf(html, '#one > ul');
  const ulBefore = before.els.find((e) => e.tag === 'ul')!;
  expect(Math.abs(px(ulStyle.left) - (ulBefore.left + 60 / before.scale))).toBeLessThanOrEqual(1);
  expect(Math.abs(px(ulStyle.top) - (ulBefore.top + 40 / before.scale))).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read()).toBe(original);
});

for (const size of [
  { width: 1280, height: 800 },
  { width: 1700, height: 1000 },
]) {
  test(`drag and resize store screen deltas ÷ scale (${size.width}×${size.height})`, async ({
    page,
    startDeck,
  }) => {
    await page.setViewportSize(size);
    const deck = await open(page, startDeck);
    await page.getByRole('button', { name: /2\s*Second/ }).click();
    await setSnapping(page, false);
    const { scale } = await layout(page);

    // Select (and freeze) with a first drag, then measure from the stored values.
    const p = await pointIn(page, '#two h2', 0.5, 0.5);
    await dragBy(page, p.x, p.y, 0, 80);
    await expect.poll(() => styleOf(deck.read(), '#two > h2').position).toBe('absolute');
    const start = styleOf(deck.read(), '#two > h2');

    const q = await pointIn(page, '#two h2', 0.5, 0.5);
    await dragBy(page, q.x, q.y, -100, 50);
    await expect.poll(() => styleOf(deck.read(), '#two > h2').top).not.toBe(start.top);
    const moved = styleOf(deck.read(), '#two > h2');
    expect(Math.abs(px(moved.left) - (px(start.left) - 100 / scale))).toBeLessThanOrEqual(1);
    expect(Math.abs(px(moved.top) - (px(start.top) + 50 / scale))).toBeLessThanOrEqual(1);

    // Text elements only resize horizontally: the east handle changes the width.
    const handle = preview(page).locator('.moveable-control.moveable-e');
    await expect(handle).toBeVisible();
    await expect(preview(page).locator('.moveable-control.moveable-s')).toHaveCount(0);
    const h = (await handle.boundingBox())!;
    await dragBy(page, h.x + h.width / 2, h.y + h.height / 2, -120, 0);
    await expect.poll(() => styleOf(deck.read(), '#two > h2').width).not.toBe(moved.width);
    const resized = styleOf(deck.read(), '#two > h2');
    expect(Math.abs(px(resized.width) - (px(moved.width) - 120 / scale))).toBeLessThanOrEqual(1);
    expect(resized.left).toBe(moved.left);
    expect(resized.height).toBeUndefined();
  });
}

test('dragging snaps to the canvas centre', async ({ page, startDeck }) => {
  const deck = await open(page, startDeck);
  await page.getByRole('button', { name: 'Text box' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => saved(deck.read(), '#one > p').length).toBe(2);
  const box = preview(page).locator('#one > p').last();
  const { scale } = await layout(page);
  const style = styleOf(deck.read(), '#one > p:last-of-type');
  const centre = px(style.left) + px(style.width) / 2;
  // Move it 200 px left of the centre, then drag back to 3 px short of the centre.
  const b = (await box.boundingBox())!;
  await dragBy(page, b.x + 10, b.y + 10, -200 * scale, 0);
  await expect.poll(() => styleOf(deck.read(), '#one > p:last-of-type').left).not.toBe(style.left);
  const away = styleOf(deck.read(), '#one > p:last-of-type');
  const b2 = (await box.boundingBox())!;
  const towards = 960 - (px(away.left) + px(away.width) / 2) - 3;
  await dragBy(page, b2.x + 10, b2.y + 10, towards * scale, 0);
  await expect
    .poll(() => {
      const s = styleOf(deck.read(), '#one > p:last-of-type');
      return px(s.left) + px(s.width) / 2;
    })
    .toBeCloseTo(960, 0);
  expect(centre).toBeCloseTo(960, 0);
});

test('arrow-key nudges are one undo step; double-click edits, Esc returns to selection', async ({
  page,
  startDeck,
}) => {
  const deck = await open(page, startDeck);
  const h2 = preview(page).locator('#one > h2');
  await h2.click();
  await expect(page.getByRole('spinbutton', { name: 'X' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => styleOf(deck.read(), '#one > h2').position).toBe('absolute');
  const frozenLeft = (await layout(page)).els[0]!.left;
  await expect.poll(() => styleOf(deck.read(), '#one > h2').top).toBeDefined();
  await expect(page.getByRole('spinbutton', { name: 'X' })).toHaveValue(String(frozenLeft));

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => deck.read()).not.toContain('position: absolute');

  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(() => deck.read()).toContain('position: absolute');

  // Double-click edits the text; Esc ends editing but keeps the selection.
  await editText(page, h2);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Edited');
  await page.keyboard.press('Escape');
  await expect(h2).not.toHaveAttribute('contenteditable');
  await expect(page.getByRole('spinbutton', { name: 'X' })).toBeVisible();
  await expect.poll(() => deck.read()).toMatch(/<h2 style="[^"]*">Edited<\/h2>/);
  // Enter edits again, Esc twice deselects.
  await page.keyboard.press('Enter');
  await expect(h2).toHaveAttribute('contenteditable', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('spinbutton', { name: 'X' })).toHaveCount(0);
});

test('text box, duplicate, delete, z-order, rotation and multi-select align', async ({
  page,
  startDeck,
}) => {
  const deck = await open(page, startDeck);
  await page.getByRole('button', { name: 'Text box' }).click();
  await page.keyboard.type('Boxed');
  await page.keyboard.press('Escape');
  await expect.poll(() => deck.read()).toContain('>Boxed</p>');
  // The text box is inserted before the notes.
  expect(deck.read()).toMatch(/>Boxed<\/p>\s*<aside class="notes">/);

  // Duplicate (⌘D) is offset by 40 px and stacked above the original.
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(() => saved(deck.read(), '#one > p').length).toBe(3);
  const [, orig, copy] = saved(deck.read(), '#one > p');
  const so = styleOf(orig!.outerHTML, 'p');
  const sc = styleOf(copy!.outerHTML, 'p');
  expect(px(sc.left) - px(so.left)).toBe(40);
  expect(px(sc.top) - px(so.top)).toBe(40);

  // The rotation handle shows a rotate cursor (not Moveable's default `alias`).
  await expect(preview(page).locator('.moveable-rotation-control')).toHaveCSS(
    'cursor',
    /data:image\/svg\+xml/,
  );

  // Rotation via the field.
  const rot = page.getByRole('spinbutton', { name: '°' });
  await rot.fill('15');
  await rot.press('Enter');
  await expect
    .poll(() => styleOf(deck.read(), '#one > p:last-of-type').transform)
    .toBe('rotate(15deg)');

  // Send the copy to the back: z-index 1, everything else above it.
  await page.getByRole('button', { name: 'Send to back' }).click();
  await expect.poll(() => styleOf(deck.read(), '#one > p:last-of-type')['z-index']).toBe('1');
  // DOM order is unchanged.
  expect(saved(deck.read(), '#one > p').at(-1)!.textContent).toBe('Boxed');

  // Delete removes it; undo brings it back.
  await page.keyboard.press('Delete');
  await expect.poll(() => saved(deck.read(), '#one > p').length).toBe(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => saved(deck.read(), '#one > p').length).toBe(3);

  // Shift-click two elements and align their left edges.
  await page.keyboard.press('Escape');
  await preview(page).locator('#one > h2').click();
  await preview(page)
    .locator('#one > ul')
    .click({ modifiers: ['Shift'] });
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText(
    '2 elements selected',
  );
  await page.getByRole('button', { name: 'Align left' }).click();
  await expect
    .poll(() => {
      const html = deck.read();
      return styleOf(html, '#one > h2').left === styleOf(html, '#one > ul').left;
    })
    .toBe(true);
});

/** A PNG made by the browser's canvas. */
async function makePng(page: Page, width: number, height: number): Promise<Buffer> {
  const url = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w!;
      c.height = h!;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#3a7';
      ctx.fillRect(0, 0, w!, h!);
      return c.toDataURL('image/png');
    },
    [width, height],
  );
  return Buffer.from(url.split(',')[1]!, 'base64');
}

test('images via picker, drop and paste land in assets/', async ({
  page,
  startDeck,
  browserName,
}) => {
  const deck = await open(page, startDeck);
  const png = await makePng(page, 400, 200);

  await page.getByTestId('image-input').setInputFiles({
    name: 'My Photo.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await expect.poll(() => deck.read()).toContain('src="assets/My-Photo.png"');
  expect(readFileSync(join(deck.dir, 'assets/My-Photo.png')).equals(png)).toBe(true);
  const style = styleOf(deck.read(), '#one > img');
  // Natural size, centred, with a height (media keep their aspect ratio).
  expect(style).toMatchObject({ left: '760px', top: '440px', width: '400px', height: '200px' });
  expect(saved(deck.read(), '#one > img')[0]!.getAttribute('alt')).toBe('');
  await expect(preview(page).locator('#one > img')).toHaveJSProperty('complete', true);

  // Media get all eight resize handles.
  await expect(preview(page).locator('.moveable-control.moveable-se')).toBeVisible();

  // The same file again is reused; different content gets a new name.
  await page.getByTestId('image-input').setInputFiles({
    name: 'My Photo.png',
    mimeType: 'image/png',
    buffer: await makePng(page, 300, 300),
  });
  await expect.poll(() => deck.read()).toContain('src="assets/My-Photo-2.png"');

  // Drop onto the slide: centred on the drop point.
  const b64 = (await makePng(page, 100, 100)).toString('base64');
  const frame = previewFrame(page);
  const dt = await frame.evaluateHandle((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const t = new DataTransfer();
    t.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
    return t;
  }, b64);
  const { scale } = await layout(page);
  const section = (await preview(page).locator('#one').boundingBox())!;
  const frameBox = (await page.locator('iframe.preview-frame').boundingBox())!;
  await preview(page)
    .locator('#one')
    .dispatchEvent('drop', {
      dataTransfer: dt,
      clientX: section.x - frameBox.x + 300 * scale,
      clientY: section.y - frameBox.y + 300 * scale,
    });
  await expect.poll(() => deck.read()).toContain('src="assets/dropped.png"');
  const dropped = styleOf(deck.read(), '#one > img[src="assets/dropped.png"]');
  // Event coordinates are whole screen pixels (about 3 canvas px at the test window's scale).
  expect(Math.abs(px(dropped.left) - 250)).toBeLessThanOrEqual(3);
  expect(Math.abs(px(dropped.top) - 250)).toBeLessThanOrEqual(3);

  // Paste (a synthetic clipboard event; manual check in Firefox/Safari).
  test.skip(browserName !== 'chromium', 'only Chromium accepts files in a synthetic paste event');
  await page.keyboard.press('Escape');
  await frame.evaluate((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const t = new DataTransfer();
    t.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true }));
  }, b64);
  await expect.poll(() => deck.read()).toContain('src="assets/pasted.png"');
});

test('images render at their stored size on a flow slide, after the freeze and when resized', async ({
  page,
  startDeck,
}) => {
  const deck = await open(page, startDeck);
  await setSnapping(page, false);
  // Taller than the slide's flow content: reveal's theme limit (max-height: 95% of the
  // section) would squash it.
  await page.getByTestId('image-input').setInputFiles({
    name: 'tall.png',
    mimeType: 'image/png',
    buffer: await makePng(page, 300, 900),
  });
  await expect.poll(() => deck.read()).toContain('src="assets/tall.png"');
  const img = preview(page).locator('#one > img');
  await expect(img).toHaveJSProperty('complete', true);
  const rendered = async () => {
    const style = styleOf(deck.read(), '#one > img');
    const { scale } = await layout(page);
    const box = (await img.boundingBox())!;
    return {
      style,
      dw: Math.abs(box.width / scale - px(style.width)),
      dh: Math.abs(box.height / scale - px(style.height)),
    };
  };
  let r = await rendered();
  expect(r.style).toMatchObject({ width: '216px', height: '648px' });
  expect(r.dw).toBeLessThan(1.5);
  expect(r.dh).toBeLessThan(1.5);

  // Freezing the slide (drag the heading, which the image doesn't cover) leaves the image as it was.
  await page.keyboard.press('Escape');
  const p = await pointIn(page, '#one h2', 0.15, 0.5);
  await dragBy(page, p.x, p.y, 0, 40);
  await expect.poll(() => styleOf(deck.read(), '#one > ul').position).toBe('absolute');
  r = await rendered();
  expect(r.style).toMatchObject({ width: '216px', height: '648px' });
  expect(r.dh).toBeLessThan(1.5);

  // A corner resize keeps the aspect ratio, and the image follows it.
  await img.click();
  const se = preview(page).locator('.moveable-control.moveable-se');
  const h = (await se.boundingBox())!;
  await dragBy(page, h.x + h.width / 2, h.y + h.height / 2, -40, -40);
  await expect.poll(() => styleOf(deck.read(), '#one > img').height).not.toBe('648px');
  r = await rendered();
  expect(Math.abs(px(r.style.height) / px(r.style.width) - 3)).toBeLessThan(0.05);
  expect(px(r.style.height)).toBeLessThan(648);
  expect(r.dw).toBeLessThan(1.5);
  expect(r.dh).toBeLessThan(1.5);
});

test('sidebar: add, add vertical, duplicate, drag into and out of a stack, delete; undo', async ({
  page,
  startDeck,
}) => {
  const deck = await open(page, startDeck);
  const rows = slideRows(page);
  // A slide's heading, or its placeholder prompt for an unfilled template slide.
  const name = (s: Element) =>
    s.querySelector('h2')?.textContent || s.querySelector('h2')?.getAttribute('data-placeholder');
  const order = () =>
    saved(deck.read(), '.slides > section').map((s) =>
      s.querySelector(':scope > section')
        ? `[${Array.from(s.querySelectorAll(':scope > section')).map(name).join(',')}]`
        : name(s),
    );
  const menu = async (n: number, item: string) => {
    await page.getByRole('button', { name: `Slide ${n} actions` }).click();
    await page.getByRole('menuitem', { name: item }).click();
    if (item.startsWith('Add')) {
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Title + bullets', exact: true })
        .click();
    }
  };

  await menu(1, 'Add slide after');
  await expect.poll(order).toEqual(['Layout', 'Title', 'Second', 'Third']);
  await expect(rows).toHaveText([/1\s*Layout/, /2\s*\(Title\)/, /3\s*Second/, /4\s*Third/]);

  await menu(3, 'Add vertical slide below');
  await expect.poll(order).toEqual(['Layout', 'Title', '[Second,Title]', 'Third']);

  await menu(1, 'Duplicate');
  await expect.poll(order).toEqual(['Layout', 'Layout', 'Title', '[Second,Title]', 'Third']);
  // Duplicated ids are renamed.
  expect(saved(deck.read(), '#one-2')).toHaveLength(1);

  // Drag "Third" (last) into the stack: drop between rows, pointer moved right.
  const third = rows.filter({ hasText: 'Third' });
  const stackLast = rows.filter({ hasText: /^4\.2/ });
  const t = (await third.boundingBox())!;
  const target = (await stackLast.boundingBox())!;
  await page.mouse.move(t.x + 20, t.y + t.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + 30, t.y + t.height / 2 - 10, { steps: 3 });
  await page.mouse.move(t.x + 80, target.y + target.height * 0.25, { steps: 5 });
  await expect(page.getByTestId('drop-line')).toBeVisible();
  await page.mouse.up();
  await expect.poll(order).toEqual(['Layout', 'Layout', 'Title', '[Second,Third,Title]']);

  // Drag it back out to the very top as a horizontal slide.
  const third2 = rows.filter({ hasText: 'Third' });
  const t2 = (await third2.boundingBox())!;
  const first = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(t2.x + 60, t2.y + t2.height / 2);
  await page.mouse.down();
  await page.mouse.move(t2.x + 55, t2.y, { steps: 3 });
  await page.mouse.move(t2.x + 40, first.y + 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(order).toEqual(['Third', 'Layout', 'Layout', 'Title', '[Second,Title]']);

  // Keyboard: Delete removes the focused slide.
  await rows.nth(0).focus();
  await page.keyboard.press('Delete');
  await expect.poll(order).toEqual(['Layout', 'Layout', 'Title', '[Second,Title]']);

  // Undo walks back through every step.
  const undo = page.getByRole('button', { name: 'Undo' });
  await undo.click();
  await expect.poll(order).toEqual(['Third', 'Layout', 'Layout', 'Title', '[Second,Title]']);
  await undo.click();
  await undo.click();
  await undo.click();
  await undo.click();
  await undo.click();
  await expect.poll(order).toEqual(['Layout', 'Second', 'Third']);
  await expect.poll(() => deck.read()).toBe(serializeDeck(parseDeck(DECK, parser)));
});

test('the saved deck renders positioned elements at the same canvas coordinates', async ({
  page,
  startDeck,
}) => {
  const deck = await open(page, startDeck);
  await setSnapping(page, false);
  const p = await pointIn(page, '#one ul', 0.3, 0.3);
  await dragBy(page, p.x, p.y, 90, -30);
  const rot = page.getByRole('spinbutton', { name: '°' });
  await rot.fill('-20');
  await rot.press('Enter');
  await expect.poll(() => styleOf(deck.read(), '#one > ul').transform).toBe('rotate(-20deg)');
  const html = deck.read();

  const show = await page.context().newPage();
  await show.goto(`${deck.url}deck/index.html`);
  await show.waitForFunction(() =>
    (window as unknown as { Reveal?: { isReady(): boolean } }).Reveal?.isReady(),
  );
  const rendered = await show.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('#one > :not(aside)')).map((el) => ({
      tag: el.localName,
      left: el.offsetLeft - parseFloat(getComputedStyle(el).marginLeft),
      top: el.offsetTop - parseFloat(getComputedStyle(el).marginTop),
      width: el.offsetWidth,
      transform: getComputedStyle(el).transform,
    })),
  );
  for (const r of rendered) {
    const style = styleOf(html, `#one > ${r.tag}`);
    expect(r.left).toBe(px(style.left));
    expect(r.top).toBe(px(style.top));
    expect(r.transform === 'none').toBe(r.tag !== 'ul');
  }
  await show.close();
});

test('moving one element of the kitchen-sink deck changes only that slide’s styles', async ({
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
  await page.getByRole('button', { name: /^3\s/ }).click();
  await setSnapping(page, false);
  const p = await pointIn(page, '#fragments > ul', 0.5, 0.5);
  await dragBy(page, p.x, p.y, 40, 40);
  await expect.poll(() => deck.read()).toContain('position: absolute');

  // Removing every style attribute of that slide's top-level elements gives the original back.
  const strip = (html: string) => {
    const doc = parseDeck(html, parser);
    for (const el of Array.from(doc.querySelectorAll('#fragments > *'))) {
      const style = el.getAttribute('style');
      if (style === null) continue;
      const rest = style
        .split(';')
        .filter(
          (d) => d.trim() && !/^\s*(position|left|top|width|height|transform|z-index)\s*:/.test(d),
        )
        .join(';')
        .trim();
      if (rest) el.setAttribute('style', rest);
      else el.removeAttribute('style');
    }
    return serializeDeck(doc);
  };
  expect(strip(deck.read())).toBe(strip(source));
  // …and nothing outside that slide changed at all.
  const outside = (html: string) => {
    const doc = parseDeck(html, parser);
    doc.querySelector('#fragments')!.innerHTML = '';
    return serializeDeck(doc);
  };
  expect(outside(deck.read())).toBe(outside(source));
});
