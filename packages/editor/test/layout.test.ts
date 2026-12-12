import { describe, expect, it } from 'vitest';
import { DEFAULT_WIDTHS, clampWidth, fitWidths, parseWidths, thumbWidth } from '../src/ui/layout';

describe('layout widths', () => {
  it('clamps and parses stored widths', () => {
    expect(clampWidth('list', 100)).toBe(180);
    expect(clampWidth('panel', 999)).toBe(600);
    expect(clampWidth('editor', 512.4)).toBe(512);
    expect(clampWidth('list', Number.NaN)).toBe(240);
    expect(parseWidths(null)).toEqual(DEFAULT_WIDTHS);
    expect(parseWidths('{"list": 300, "panel": 50, "editor": "x"}')).toEqual({
      list: 300,
      panel: 300,
      editor: 520,
    });
    expect(parseWidths('nope')).toEqual(DEFAULT_WIDTHS);
  });

  it('keeps the stage at 400 px: the right column gives way first, then the list', () => {
    expect(fitWidths(240, 360, 1400, 300)).toEqual({ list: 240, right: 360 });
    expect(fitWidths(240, 360, 980, 300)).toEqual({ list: 240, right: 340 });
    expect(fitWidths(300, 600, 900, 300)).toEqual({ list: 200, right: 300 });
    expect(fitWidths(240, 360, 500, 300)).toEqual({ list: 180, right: 300 });
  });

  it('derives the thumbnail width from the list width', () => {
    expect(thumbWidth(240)).toBe(96);
    expect(thumbWidth(180)).toBe(96);
    expect(thumbWidth(300)).toBe(156);
    expect(thumbWidth(420)).toBe(260);
  });
});
