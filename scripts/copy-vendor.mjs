// Copy the pinned front-end runtime (reveal.js, KaTeX, svg-anim) into build/vendor/.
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
cpSync(`${root}node_modules/reveal.js/dist`, `${out}/reveal`, {
  recursive: true,
  filter: (src) => !src.endsWith('.d.ts'),
});
cpSync(`${root}node_modules/katex/dist`, `${out}/katex`, { recursive: true });
mkdirSync(`${out}/svg-anim`);
cpSync(svgAnim, `${out}/svg-anim/svg-anim.js`);

const versions = {
  'reveal.js': version('reveal.js'),
  katex: version('katex'),
  'svg-anim': JSON.parse(readFileSync(`${root}packages/svg-anim/package.json`, 'utf8')).version,
};
writeFileSync(`${out}/versions.json`, `${JSON.stringify(versions, null, 2)}\n`);
console.log(`vendored into build/vendor: ${JSON.stringify(versions)}`);
