import { describe, expect, it } from 'vitest';
import {
  getCssBlock,
  History,
  PLAIN_SLIDE_NUMBER_CSS,
  readThemeDesign,
  setCssBlock,
  setSlideNumberStyle,
  setThemeBlock,
  STARTER_CUSTOM_CSS,
  themeBlockText,
  type BundledFont,
  type ThemeDesign,
} from '../src';

const FONTS: BundledFont[] = [
  {
    id: 'inter',
    family: 'Inter',
    category: 'sans-serif',
    files: [
      {
        file: 'inter-latin-400-normal.woff2',
        weight: 400,
        style: 'normal',
        unicodeRange: 'U+0000-00FF',
      },
      { file: 'inter-latin-700-normal.woff2', weight: 700, style: 'normal' },
    ],
  },
  {
    id: 'merriweather',
    family: 'Merriweather',
    category: 'serif',
    files: [{ file: 'merriweather-latin-400-normal.woff2', weight: 400, style: 'normal' }],
  },
];

const USER = `/* mine */\n.reveal h2 { color: red; }\n`;

describe('css blocks', () => {
  it('adds, replaces in place and removes a block, leaving the rest byte for byte', () => {
    const block = '/* slidesmith: theme (x) */\n:root { --a: 1; }\n/* end slidesmith: theme */\n';
    const added = setCssBlock(USER, 'theme', block)!;
    expect(added).toBe(`${USER}\n${block}`);
    const withMore = `${added}.after { color: blue; }\n`;
    const replaced = setCssBlock(withMore, 'theme', block.replace('1', '2'))!;
    expect(replaced).toBe(`${USER}\n${block.replace('1', '2')}.after { color: blue; }\n`);
    expect(getCssBlock(replaced, 'theme')).toBe(block.replace('1', '2'));
    expect(setCssBlock(replaced, 'theme', '')).toBe(`${USER}.after { color: blue; }\n`);
    expect(getCssBlock(USER, 'theme')).toBe('');
  });

  it('refuses a block without its end marker', () => {
    const broken = `${USER}/* slidesmith: theme (x) */\n:root {}\n`;
    expect(getCssBlock(broken, 'theme')).toBeNull();
    expect(setCssBlock(broken, 'theme', '')).toBeNull();
    expect(readThemeDesign(broken).broken).toBe(true);
  });

  it('keeps the slide number block as before', () => {
    expect(STARTER_CUSTOM_CSS.endsWith(PLAIN_SLIDE_NUMBER_CSS)).toBe(true);
    const box = setSlideNumberStyle(STARTER_CUSTOM_CSS, 'box')!;
    expect(box).not.toContain('slide-number');
    expect(setSlideNumberStyle(box, 'plain')).toBe(STARTER_CUSTOM_CSS);
  });
});

describe('theme design', () => {
  const design: ThemeDesign = {
    backgroundColor: '#fdf6e3',
    mainColor: '#222',
    headingColor: 'var(--r-main-color)',
    linkColor: '#0072b2',
    mainFont: { kind: 'bundled', id: 'inter', family: 'Inter', category: 'sans-serif' },
    headingFont: { kind: 'file', family: 'My Font', src: 'assets/My Font.woff2' },
    codeFont: { kind: 'system', id: 'mono' },
    mainSize: 56,
    h1Size: 120,
    headingWeight: 700,
    headingUppercase: false,
    headingLetterSpacing: 0.02,
    headingLineHeight: 1.1,
    background: { kind: 'linear', from: '#fff', to: '#eee', angle: 135 },
    extra: { '--r-block-margin': '30px' },
  };

  it('writes only what is set, and reads it back', () => {
    const css = setThemeBlock(USER, design, FONTS)!;
    expect(css.startsWith(USER)).toBe(true);
    expect(css).toContain('--r-main-font: "Inter", sans-serif;');
    expect(css).toContain('url("../lib/fonts/inter/inter-latin-400-normal.woff2") format("woff2")');
    expect(css).toContain('unicode-range: U+0000-00FF;');
    expect(css).toContain('url("../assets/My%20Font.woff2") format("woff2")');
    expect(css).toContain('--r-heading1-size: 120px;');
    expect(css).toContain('--r-heading-text-transform: none;');
    expect(css).toContain('background-image: linear-gradient(135deg, #fff, #eee);');
    expect(css).not.toContain('--r-heading2-size');
    expect(css).not.toContain('--r-selection');
    expect(readThemeDesign(css)).toEqual({ design, broken: false });
    // Writing the read design again gives the same file.
    expect(setThemeBlock(css, readThemeDesign(css).design, FONTS)).toBe(css);
  });

  it('reads images, radial gradients and serif fonts', () => {
    const d: ThemeDesign = {
      background: { kind: 'image', src: 'assets/bg.jpg' },
      headingFont: {
        kind: 'bundled',
        id: 'merriweather',
        family: 'Merriweather',
        category: 'serif',
      },
    };
    expect(readThemeDesign(setThemeBlock('', d, FONTS)).design).toEqual(d);
    const r: ThemeDesign = { background: { kind: 'radial', from: 'rgb(1, 2, 3)', to: 'white' } };
    expect(readThemeDesign(setThemeBlock('', r, FONTS)).design).toEqual(r);
  });

  it('keeps hand-written values it does not understand', () => {
    const block =
      '/* slidesmith: theme (x) */\n:root {\n  --r-main-font: Papyrus, fantasy;\n' +
      '  --r-heading1-size: 3em;\n  --r-main-color: #123;\n}\n/* end slidesmith: theme */\n';
    const { design: d } = readThemeDesign(block);
    expect(d.mainFont).toEqual({ kind: 'css', value: 'Papyrus, fantasy' });
    expect(d.extra).toEqual({ '--r-heading1-size': '3em' });
    expect(d.mainColor).toBe('#123');
    const again = themeBlockText(d, FONTS);
    expect(again).toContain('--r-main-font: Papyrus, fantasy;');
    expect(again).toContain('--r-heading1-size: 3em;');
  });

  it('an empty design removes the block', () => {
    const css = setThemeBlock(USER, { mainColor: 'red' }, FONTS)!;
    expect(setThemeBlock(css, {}, FONTS)).toBe(USER);
  });
});

describe('css history entries', () => {
  it('merge per block only', () => {
    const h = new History();
    h.push(
      { kind: 'css', block: 'theme', before: '', after: 'a', label: 'x' },
      { mergeKey: 'k', now: 0 },
    );
    h.push(
      { kind: 'css', block: 'theme', before: 'a', after: 'b', label: 'x' },
      { mergeKey: 'k', now: 100 },
    );
    h.push(
      { kind: 'css', block: 'slide number', before: 'b', after: 'c', label: 'x' },
      { mergeKey: 'k', now: 200 },
    );
    expect(h.undo()).toMatchObject({ block: 'slide number' });
    expect(h.undo()).toMatchObject({ block: 'theme', before: '', after: 'b' });
    expect(h.canUndo).toBe(false);
  });
});
