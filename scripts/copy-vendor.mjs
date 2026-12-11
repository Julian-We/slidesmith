// Copy the pinned front-end runtime (reveal.js, KaTeX, svg-anim, theme fonts) into build/vendor/.
// These files are served by the editor and, from Phase 1, copied into each deck's lib/ folder,
// so decks and the app work offline. Versions come from package-lock.json (exact pins).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = `${root}build/vendor`;

function version(pkg) {
  return JSON.parse(readFileSync(`${root}node_modules/${pkg}/package.json`, 'utf8')).version;
}

const svgAnim = `${root}packages/svg-anim/dist/svg-anim.js`;
if (!existsSync(svgAnim)) {
  console.error(
    'packages/svg-anim/dist/svg-anim.js is missing; run `npm run build -w @slidesmith/svg-anim`.',
  );
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// reveal.js: the UMD builds decks load with <script>; ES modules and typings are not needed.
cpSync(`${root}node_modules/reveal.js/dist`, `${out}/reveal`, {
  recursive: true,
  filter: (src) => !src.endsWith('.d.ts') && !src.endsWith('.mjs'),
});
// KaTeX: reveal's math plugin loads `<katex.local>/dist/katex.min.{css,js}` and
// `dist/contrib/{auto-render,mhchem}.min.js`, so keep that layout. Browsers all support woff2.
const katexSrc = `${root}node_modules/katex/dist`;
cpSync(katexSrc, `${out}/katex/dist`, {
  recursive: true,
  filter: (src) => {
    if (src === katexSrc || src.endsWith('/contrib') || src.endsWith('/fonts')) return true;
    if (src.includes('/fonts/')) return src.endsWith('.woff2');
    if (src.includes('/contrib/')) return /(auto-render|mhchem)\.min\.js$/.test(src);
    return /katex\.min\.(css|js)$/.test(src);
  },
});
mkdirSync(`${out}/svg-anim`);
cpSync(svgAnim, `${out}/svg-anim/svg-anim.js`);

// Fonts for the theme designer (open licences, @fontsource): latin + latin-ext woff2 in weights
// 400/700 (italics where they exist). Copied into a deck's lib/fonts/<id>/ only when it uses
// the font; fonts/fonts.json lists the files with their unicode ranges for @font-face rules.
const FONTS = [
  'source-sans-3',
  'league-gothic',
  'lato',
  'montserrat',
  'open-sans',
  'inter',
  'merriweather',
  'roboto-slab',
  'fira-sans',
  'fira-code',
];
const fontList = [];
for (const id of FONTS) {
  const pkg = `${root}node_modules/@fontsource/${id}`;
  const meta = JSON.parse(readFileSync(`${pkg}/metadata.json`, 'utf8'));
  const ranges = JSON.parse(readFileSync(`${pkg}/unicode.json`, 'utf8'));
  const files = [];
  mkdirSync(`${out}/fonts/${id}`, { recursive: true });
  for (const subset of ['latin', 'latin-ext']) {
    for (const weight of [400, 700].filter((w) => meta.weights.includes(w))) {
      for (const style of ['normal', 'italic'].filter((st) => meta.styles.includes(st))) {
        const file = `${id}-${subset}-${weight}-${style}.woff2`;
        if (!existsSync(`${pkg}/files/${file}`)) continue;
        cpSync(`${pkg}/files/${file}`, `${out}/fonts/${id}/${file}`);
        files.push({ file, weight, style, unicodeRange: ranges[subset] });
      }
    }
  }
  cpSync(`${pkg}/LICENSE`, `${out}/fonts/${id}/LICENSE`);
  fontList.push({
    id,
    family: meta.family,
    category: meta.category,
    license: typeof meta.license === 'string' ? meta.license : meta.license?.type,
    version: version(`@fontsource/${id}`),
    files,
  });
}
writeFileSync(`${out}/fonts/fonts.json`, `${JSON.stringify(fontList, null, 2)}\n`);

const versions = {
  'reveal.js': version('reveal.js'),
  katex: version('katex'),
  'svg-anim': JSON.parse(readFileSync(`${root}packages/svg-anim/package.json`, 'utf8')).version,
};
writeFileSync(`${out}/versions.json`, `${JSON.stringify(versions, null, 2)}\n`);
console.log(`vendored into build/vendor: ${JSON.stringify(versions)}`);
