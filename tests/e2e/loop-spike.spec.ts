/**
 * Phase 5b spike: a looping animation with `composite: 'add'` on top of a held transform
 * (the runtime's loop effects) works in all three browsers.
 */
import { expect, test } from '@playwright/test';
test('composite add on top of a hold', async ({ page }) => {
  await page.goto('/tests/e2e/pages/loop-spike.html');
  const r = await page.evaluate(() => {
    const b = document.querySelector('#t rect')!.getBoundingClientRect();
    return { x: Math.round(b.x / 2), w: Math.round(b.width / 2) };
  });
  // centre (70+100+10, 70) with size 80 => x = 180-40 = 140, width 80. (Additive *opacity* with a
  // negative keyframe is clamped in Firefox and WebKit, so blink replaces the opacity instead.)
  expect(r).toEqual({ x: 140, w: 80 });
});
