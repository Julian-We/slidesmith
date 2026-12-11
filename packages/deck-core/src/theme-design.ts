/**
 * Theme designer (Theme → Design theme…): a deck's visual theme as reveal.js theme variables
 * (`--r-…`) in a marked block of `theme/custom.css`, on top of the base theme. Only the values
 * the user changed are written; reading the block back recovers the design, and values the
 * designer doesn't know are kept.
 */
import { getCssBlock, setCssBlock, wrapCssBlock } from './custom-css';

/** A bundled font (vendor `fonts/fonts.json`): files live in `lib/fonts/<id>/` of a deck. */
export interface BundledFont {
  id: string;
  family: string;
  /** `sans-serif`, `serif`, `monospace`, … (the fallback in font stacks). */
  category: string;
  license?: string;
  files: { file: string; weight: number; style: string; unicodeRange?: string }[];
}

export type SystemFontId = 'sans' | 'serif' | 'rounded' | 'mono';

export const SYSTEM_FONTS: { id: SystemFontId; label: string; stack: string }[] = [
  {
    id: 'sans',
    label: 'System sans-serif',
    stack: 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  },
  { id: 'serif', label: 'System serif', stack: 'Georgia, "Times New Roman", serif' },
  {
    id: 'rounded',
    label: 'System rounded',
    stack: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
  },
  {
    id: 'mono',
    label: 'System monospace',
    stack: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  },
];

export type FontChoice =
  | { kind: 'system'; id: SystemFontId }
  /** A bundled font, copied into `lib/fonts/<id>/`. */
  | { kind: 'bundled'; id: string; family: string; category: string }
  /** The user's own font file in the deck (`assets/…`), one family at regular weight. */
  | { kind: 'file'; family: string; src: string }
  /** Anything else found in the block: kept as written. */
  | { kind: 'css'; value: string };

export type ThemeBackground =
  | { kind: 'linear' | 'radial'; from: string; to: string; angle?: number }
  /** A picture in the deck (`assets/…`), covering the viewport. */
  | { kind: 'image'; src: string };

export interface ThemeDesign {
  backgroundColor?: string;
  mainColor?: string;
  headingColor?: string;
  linkColor?: string;
  selectionColor?: string;
  mainFont?: FontChoice;
  headingFont?: FontChoice;
  codeFont?: FontChoice;
  /** Text sizes in canvas px. */
  mainSize?: number;
  h1Size?: number;
  h2Size?: number;
  h3Size?: number;
  headingWeight?: number;
  headingUppercase?: boolean;
  /** In em. */
  headingLetterSpacing?: number;
  headingLineHeight?: number;
  background?: ThemeBackground;
  /** Other declarations of the block's `:root` rule, kept as written. */
  extra?: Record<string, string>;
}

export const THEME_BLOCK_TITLE = 'Theme → Design theme…';

const COLOR_VARS = {
  backgroundColor: '--r-background-color',
  mainColor: '--r-main-color',
  headingColor: '--r-heading-color',
  linkColor: '--r-link-color',
  selectionColor: '--r-selection-background-color',
} as const;
const FONT_VARS = {
  mainFont: '--r-main-font',
  headingFont: '--r-heading-font',
  codeFont: '--r-code-font',
} as const;
const SIZE_VARS = {
  mainSize: '--r-main-font-size',
  h1Size: '--r-heading1-size',
  h2Size: '--r-heading2-size',
  h3Size: '--r-heading3-size',
} as const;
/** Written alongside other variables; recomputed from `linkColor`. */
const LINK_HOVER = '--r-link-color-hover';
const KNOWN = new Set<string>([
  ...Object.values(COLOR_VARS),
  ...Object.values(FONT_VARS),
  ...Object.values(SIZE_VARS),
  LINK_HOVER,
  '--r-heading-font-weight',
  '--r-heading-text-transform',
  '--r-heading-letter-spacing',
  '--r-heading-line-height',
]);

/** Whether the design sets nothing (then the block is removed). */
export function isEmptyDesign(d: ThemeDesign): boolean {
  return !Object.entries(d).some(([k, v]) =>
    k === 'extra' ? Object.keys(v as object).length > 0 : v !== undefined,
  );
}

const quote = (family: string) => `"${family.replace(/["\\]/g, '')}"`;
const genericOf = (category: string) =>
  ['serif', 'monospace', 'cursive', 'fantasy'].includes(category) ? category : 'sans-serif';

/** The CSS font stack of a choice. */
export function fontStack(font: FontChoice): string {
  switch (font.kind) {
    case 'system':
      return SYSTEM_FONTS.find((f) => f.id === font.id)!.stack;
    case 'bundled':
      return `${quote(font.family)}, ${genericOf(font.category)}`;
    case 'file':
      return `${quote(font.family)}, sans-serif`;
    case 'css':
      return font.value;
  }
}

/** Bundled font ids the design uses (their files must be in the deck's `lib/fonts/`). */
export function designBundledFonts(d: ThemeDesign): string[] {
  const ids = new Set<string>();
  for (const key of Object.keys(FONT_VARS) as (keyof typeof FONT_VARS)[]) {
    const f = d[key];
    if (f?.kind === 'bundled') ids.add(f.id);
  }
  return [...ids];
}

const formatOf = (src: string) => {
  const ext = src.slice(src.lastIndexOf('.') + 1).toLowerCase();
  return ext === 'ttf' ? 'truetype' : ext === 'otf' ? 'opentype' : ext;
};
/** A deck-relative path as a URL relative to `theme/custom.css`. */
const fromTheme = (path: string) => `../${path.split('/').map(encodeURIComponent).join('/')}`;
const num = (n: number) => String(Math.round(n * 1000) / 1000);

/** The block's inner CSS for a design (`fonts`: the bundled font list, for their files). */
export function themeBlockCss(d: ThemeDesign, fonts: readonly BundledFont[]): string {
  const out: string[] = [];
  // @font-face rules of the fonts in use, each family once.
  const faces = new Set<string>();
  for (const key of Object.keys(FONT_VARS) as (keyof typeof FONT_VARS)[]) {
    const f = d[key];
    if (!f || faces.has(fontStack(f))) continue;
    faces.add(fontStack(f));
    if (f.kind === 'bundled') {
      const font = fonts.find((b) => b.id === f.id);
      for (const file of font?.files ?? []) {
        out.push(
          `@font-face {\n  font-family: ${quote(f.family)};\n` +
            `  src: url("${fromTheme(`lib/fonts/${f.id}/${file.file}`)}") format("woff2");\n` +
            `  font-weight: ${file.weight};\n  font-style: ${file.style};\n  font-display: swap;\n` +
            (file.unicodeRange ? `  unicode-range: ${file.unicodeRange};\n` : '') +
            '}\n',
        );
      }
    } else if (f.kind === 'file') {
      out.push(
        `@font-face {\n  font-family: ${quote(f.family)};\n` +
          `  src: url("${fromTheme(f.src)}") format("${formatOf(f.src)}");\n` +
          '  font-display: swap;\n}\n',
      );
    }
  }
  const vars: [string, string][] = [];
  for (const [key, name] of Object.entries(COLOR_VARS)) {
    const v = d[key as keyof typeof COLOR_VARS];
    if (v) vars.push([name, v]);
  }
  if (d.linkColor) vars.push([LINK_HOVER, `color-mix(in srgb, ${d.linkColor}, white 25%)`]);
  for (const [key, name] of Object.entries(FONT_VARS)) {
    const f = d[key as keyof typeof FONT_VARS];
    if (f) vars.push([name, fontStack(f)]);
  }
  for (const [key, name] of Object.entries(SIZE_VARS)) {
    const v = d[key as keyof typeof SIZE_VARS];
    if (v !== undefined) vars.push([name, `${num(v)}px`]);
  }
  if (d.headingWeight !== undefined)
    vars.push(['--r-heading-font-weight', String(d.headingWeight)]);
  if (d.headingUppercase !== undefined) {
    vars.push(['--r-heading-text-transform', d.headingUppercase ? 'uppercase' : 'none']);
  }
  if (d.headingLetterSpacing !== undefined) {
    vars.push([
      '--r-heading-letter-spacing',
      d.headingLetterSpacing ? `${num(d.headingLetterSpacing)}em` : 'normal',
    ]);
  }
  if (d.headingLineHeight !== undefined) {
    vars.push(['--r-heading-line-height', num(d.headingLineHeight)]);
  }
  for (const [name, value] of Object.entries(d.extra ?? {})) vars.push([name, value]);
  if (vars.length) {
    out.push(`:root {\n${vars.map(([n, v]) => `  ${n}: ${v};\n`).join('')}}\n`);
  }
  const bg = d.background;
  if (bg) {
    const image =
      bg.kind === 'image'
        ? `url("${fromTheme(bg.src)}")`
        : bg.kind === 'radial'
          ? `radial-gradient(${bg.from}, ${bg.to})`
          : `linear-gradient(${num(bg.angle ?? 180)}deg, ${bg.from}, ${bg.to})`;
    out.push(
      `.reveal-viewport {\n  background-image: ${image};\n` +
        (bg.kind === 'image'
          ? '  background-size: cover;\n  background-position: center;\n  background-repeat: no-repeat;\n'
          : '') +
        '}\n',
    );
  }
  return out.join('\n');
}

/** `css` (the whole custom.css) with the theme block for `design` (removed when empty). */
export function setThemeBlock(
  css: string | null,
  design: ThemeDesign,
  fonts: readonly BundledFont[],
): string | null {
  return setCssBlock(css, 'theme', themeBlockText(design, fonts));
}

/** The theme block's full text (markers included) for a design; '' for an empty design. */
export function themeBlockText(design: ThemeDesign, fonts: readonly BundledFont[]): string {
  return isEmptyDesign(design)
    ? ''
    : wrapCssBlock('theme', THEME_BLOCK_TITLE, themeBlockCss(design, fonts));
}

// ---- reading ----

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** `name: value` declarations of a rule body (no nested blocks). */
function declarations(body: string): Map<string, string> {
  const out = new Map<string, string>();
  // Split on semicolons outside parentheses and quotes.
  let depth = 0;
  let q: string | null = null;
  let cur = '';
  const flush = () => {
    const i = cur.indexOf(':');
    if (i > 0) out.set(cur.slice(0, i).trim(), cur.slice(i + 1).trim());
    cur = '';
  };
  for (const ch of body) {
    if (q) {
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ';' && depth === 0) {
      flush();
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) flush();
  return out;
}

/** Top-level rules: `[prelude, body]`. */
function rules(css: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) out.push([m[1]!.trim(), m[2]!]);
  return out;
}

const firstFamily = (stack: string) =>
  stack
    .split(',')[0]!
    .trim()
    .replace(/^["']|["']$/g, '');
const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '');

/** A path relative to custom.css (`../x/y`) as deck-relative (`x/y`); null when outside. */
function deckPathOf(url: string): string | null {
  if (!url.startsWith('../')) return null;
  try {
    return decodeURIComponent(url.slice(3));
  } catch {
    return url.slice(3);
  }
}

const urlOf = (value: string) => /url\(\s*(["']?)([^"')]*)\1\s*\)/.exec(value)?.[2] ?? null;
const pxOf = (v: string) => (/^-?[\d.]+px$/.test(v) ? parseFloat(v) : undefined);

/**
 * The design stored in custom.css (empty when the file has no theme block). `broken`: the block
 * has no end marker, so slidesmith won't change it.
 */
export function readThemeDesign(css: string | null): { design: ThemeDesign; broken: boolean } {
  const block = getCssBlock(css, 'theme');
  if (block === null) return { design: {}, broken: true };
  const d: ThemeDesign = {};
  if (!block) return { design: d, broken: false };
  const faces = new Map<string, FontChoice>();
  const text = stripComments(block);
  let root = new Map<string, string>();
  for (const [prelude, body] of rules(text)) {
    const decl = declarations(body);
    if (prelude === '@font-face') {
      const family = unquote(decl.get('font-family') ?? '');
      const path = deckPathOf(urlOf(decl.get('src') ?? '') ?? '');
      if (!family || !path) continue;
      const bundled = /^lib\/fonts\/([^/]+)\//.exec(path);
      if (bundled) {
        faces.set(family, { kind: 'bundled', id: bundled[1]!, family, category: 'sans-serif' });
      } else faces.set(family, { kind: 'file', family, src: path });
    } else if (prelude === ':root') {
      root = decl;
    } else if (prelude === '.reveal-viewport') {
      const image = decl.get('background-image') ?? '';
      const grad = /^(linear|radial)-gradient\((.*)\)$/.exec(image);
      const url = urlOf(image);
      if (url && deckPathOf(url)) d.background = { kind: 'image', src: deckPathOf(url)! };
      else if (grad) {
        const parts = splitTop(grad[2]!);
        const angle = /^(-?[\d.]+)deg$/.exec(parts[0] ?? '');
        if (angle) parts.shift();
        if (parts.length === 2) {
          d.background = {
            kind: grad[1] as 'linear' | 'radial',
            from: parts[0]!,
            to: parts[1]!,
            ...(grad[1] === 'linear' && angle ? { angle: parseFloat(angle[1]!) } : {}),
          };
        }
      }
    }
  }
  for (const [key, name] of Object.entries(COLOR_VARS)) {
    const v = root.get(name);
    if (v) d[key as keyof typeof COLOR_VARS] = v;
  }
  for (const [key, name] of Object.entries(FONT_VARS)) {
    const v = root.get(name);
    if (!v) continue;
    const system = SYSTEM_FONTS.find((f) => f.stack === v);
    const face = faces.get(firstFamily(v));
    let choice: FontChoice;
    if (system) choice = { kind: 'system', id: system.id };
    else if (face?.kind === 'bundled') {
      const generic = v.split(',').pop()!.trim();
      choice = {
        ...face,
        category: generic === 'serif' || generic === 'monospace' ? generic : 'sans-serif',
      };
    } else if (face && v === fontStack(face)) choice = face;
    else choice = { kind: 'css', value: v };
    d[key as keyof typeof FONT_VARS] = choice;
  }
  for (const [key, name] of Object.entries(SIZE_VARS)) {
    const v = pxOf(root.get(name) ?? '');
    if (v !== undefined) d[key as keyof typeof SIZE_VARS] = v;
  }
  const weight = Number(root.get('--r-heading-font-weight'));
  if (root.has('--r-heading-font-weight') && weight) d.headingWeight = weight;
  const transform = root.get('--r-heading-text-transform');
  if (transform === 'uppercase' || transform === 'none')
    d.headingUppercase = transform === 'uppercase';
  const spacing = root.get('--r-heading-letter-spacing');
  if (spacing === 'normal') d.headingLetterSpacing = 0;
  else if (spacing && /^-?[\d.]+em$/.test(spacing)) d.headingLetterSpacing = parseFloat(spacing);
  const lh = root.get('--r-heading-line-height');
  if (lh && /^[\d.]+$/.test(lh)) d.headingLineHeight = parseFloat(lh);
  const extra: Record<string, string> = {};
  for (const [name, value] of root) {
    if (!KNOWN.has(name) || isUnreadable(name, d)) extra[name] = value;
  }
  if (Object.keys(extra).length) d.extra = extra;
  return { design: d, broken: false };
}

/** A known variable whose value the reader couldn't turn into a design value: kept as extra. */
function isUnreadable(name: string, d: ThemeDesign): boolean {
  if (name === '--r-heading-font-weight') return d.headingWeight === undefined;
  if (name === '--r-heading-text-transform') return d.headingUppercase === undefined;
  if (name === '--r-heading-letter-spacing') return d.headingLetterSpacing === undefined;
  if (name === '--r-heading-line-height') return d.headingLineHeight === undefined;
  if (name === LINK_HOVER) return false;
  for (const [key, v] of Object.entries(SIZE_VARS)) {
    if (v === name) return d[key as keyof typeof SIZE_VARS] === undefined;
  }
  return false;
}

/** Comma-separated parts outside parentheses. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
