/**
 * Risk check 3: motion paths through nested SVG transforms (real Affinity export embryo.svg).
 *
 * The animated element and the path live in different coordinate systems. The element's visual
 * centre must sit on the path's visual position within 0.5 SVG units, at reveal scales below
 * and above 1.
 */
import { expect, test } from '@playwright/test';

const viewports = [
  { width: 960, height: 540 },
  { width: 2560, height: 1440 },
];

const cases = [
  {
    name: 'PGC cell (no own transform) along a path inside the 0.512-scaled group',
    target: '#PGCs > circle:nth-of-type(1)',
    path: 'pathA',
  },
  {
    name: 'the 0.512-scaled group itself (own matrix) along a path inside PGCs',
    target: '#embryo > g:nth-of-type(2)',
    path: 'pathB',
  },
  {
    name: 'PGC ellipse along a path in the root viewBox space',
    target: '#PGCs > ellipse',
    path: 'pathC',
  },
];

const progress = [0, 0.25, 0.5, 0.75, 1];

for (const viewport of viewports) {
  for (const c of cases) {
    test(`${c.name} at ${viewport.width}×${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/tests/e2e/pages/motion-spike.html');
      await page.waitForFunction(() => (window as unknown as { spikeReady?: boolean }).spikeReady);
      for (const t of progress) {
        const result = await page.evaluate(
          ([target, path, t]) =>
            (
              window as unknown as {
                measure: (
                  a: string,
                  b: string,
                  t: number,
                ) => { distance: number; revealScale: number };
              }
            ).measure(target, path, t),
          [c.target, c.path, t] as const,
        );
        expect(result.distance, `t=${t}, reveal scale ${result.revealScale}`).toBeLessThan(0.5);
      }
    });
  }
}
