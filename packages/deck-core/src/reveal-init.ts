/**
 * Enable reveal.js plugins (highlight, math with local KaTeX, notes) in a deck.
 *
 * The deck's own `Reveal.initialize({...})` script is parsed with acorn and edited as text: only
 * the missing `plugins` entries and the `katex: { local }` option are inserted, following the
 * existing indentation and trailing-comma style. Everything else in the script stays byte for
 * byte. Scripts slidesmith can't edit safely (ES modules, `new Reveal()`, several initialize
 * calls, a computed config, …) are refused with a reason and the lines to add by hand.
 */
import { parse, type Node } from 'acorn';
import { findRevealAssets, revealCoreScript } from './reveal-assets';

/** The svg-anim runtime in a deck folder. */
export const SVG_ANIM_SCRIPT = 'lib/svg-anim/svg-anim.js';
const SVG_ANIM_SRC = /(?:^|\/)svg-anim(?:\.min)?\.js(?:[?#].*)?$/;

export type DeckPluginId = 'highlight' | 'math' | 'notes' | 'svgAnim';

export interface DeckPlugin {
  id: DeckPluginId;
  /** Expression in the `plugins` array. */
  global: string;
  /** Script path inside the reveal folder, or (with `fromDeck`) relative to the deck. */
  script: string;
  fromDeck?: boolean;
}

export const DECK_PLUGINS: readonly DeckPlugin[] = [
  { id: 'highlight', global: 'RevealHighlight', script: 'plugin/highlight.js' },
  { id: 'math', global: 'RevealMath.KaTeX', script: 'plugin/math.js' },
  { id: 'notes', global: 'RevealNotes', script: 'plugin/notes.js' },
  { id: 'svgAnim', global: 'SlidesmithSvgAnim', script: SVG_ANIM_SCRIPT, fromDeck: true },
];
/** The plugins of the "Enable code, math & notes" action (svg-anim is enabled separately). */
export const CORE_PLUGINS: readonly DeckPluginId[] = ['highlight', 'math', 'notes'];
export const HIGHLIGHT_STYLESHEET = 'plugin/highlight/monokai.css';
/** KaTeX folder of the bundled runtime (the math plugin loads `<local>/dist/katex.min.js`). */
export const KATEX_LOCAL = 'lib/katex';

export interface PluginStatus {
  highlight: boolean;
  math: boolean;
  notes: boolean;
  svgAnim: boolean;
}

export type EnablePluginsResult =
  { ok: true; changed: boolean } | { ok: false; reason: string; manual: string };

/** Internal helpers below are shared with reveal-config.ts (not part of the package API). */
export interface Edit {
  at: number;
  text: string;
  /** End of the replaced range (default: `at`, a pure insertion). */
  end?: number;
}

export interface AnyNode extends Node {
  [key: string]: unknown;
}

export interface InitCall {
  script: Element;
  source: string;
  /** The config object literal, or null for `Reveal.initialize()` without arguments. */
  config: AnyNode | null;
  call: AnyNode;
}

const PLUGIN_SCRIPT = /(?:^|\/)plugin\/(?:([a-z]+)\/)?([a-z]+)(?:\.min)?\.js(?:[?#].*)?$/;

/** The manual instructions shown when the init script can't be edited. */
export function manualPluginInstructions(
  revealDir = 'lib/reveal/',
  ids: readonly DeckPluginId[] = CORE_PLUGINS,
): string {
  const plugins = DECK_PLUGINS.filter((p) => ids.includes(p.id));
  return [
    ...(ids.includes('highlight')
      ? [`<link rel="stylesheet" href="${revealDir}${HIGHLIGHT_STYLESHEET}">`]
      : []),
    ...plugins.map((p) => `<script src="${p.fromDeck ? '' : revealDir}${p.script}"></script>`),
    '',
    'Reveal.initialize({',
    '  // …your options…',
    ...(ids.includes('math') ? [`  katex: { local: '${KATEX_LOCAL}' },`] : []),
    `  plugins: [${plugins.map((p) => p.global).join(', ')}],`,
    '});',
  ].join('\n');
}

function isInlineClassicScript(el: Element): boolean {
  if (el.hasAttribute('src')) return false;
  const type = (el.getAttribute('type') ?? '').trim().toLowerCase();
  return type === '' || type === 'text/javascript' || type === 'application/javascript';
}

function walk(node: unknown, visit: (n: AnyNode) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((n) => walk(n, visit));
    return;
  }
  const n = node as AnyNode;
  if (typeof n.type !== 'string') return;
  visit(n);
  for (const key of Object.keys(n)) {
    if (key === 'loc' || key === 'range') continue;
    walk(n[key], visit);
  }
}

function isRevealMember(node: AnyNode, prop: string): boolean {
  if (node.type !== 'MemberExpression' || node.computed) return false;
  const obj = node.object as AnyNode;
  const p = node.property as AnyNode;
  return (
    obj.type === 'Identifier' && obj.name === 'Reveal' && p.type === 'Identifier' && p.name === prop
  );
}

export function propertyName(prop: AnyNode): string | null {
  if (prop.type !== 'Property' || prop.computed) return null;
  const key = prop.key as AnyNode;
  if (key.type === 'Identifier') return key.name as string;
  if (key.type === 'Literal' && typeof key.value === 'string') return key.value;
  return null;
}

export function findProperty(obj: AnyNode, name: string): AnyNode | null {
  for (const p of obj.properties as AnyNode[]) if (propertyName(p) === name) return p;
  return null;
}

type Found = { ok: true; init: InitCall } | { ok: false; reason: string };

export function findInitCall(doc: Document): Found {
  const calls: InitCall[] = [];
  for (const script of Array.from(doc.querySelectorAll('script'))) {
    const type = (script.getAttribute('type') ?? '').trim().toLowerCase();
    const source = script.textContent ?? '';
    if (type === 'module' && /\bReveal\b/.test(source) && !script.hasAttribute('src')) {
      return { ok: false, reason: 'reveal.js is started from an ES module script.' };
    }
    if (!isInlineClassicScript(script) || !/\bReveal\b/.test(source)) continue;
    let ast: Node;
    try {
      ast = parse(source, {
        ecmaVersion: 'latest',
        sourceType: 'script',
        allowReturnOutsideFunction: true,
      });
    } catch {
      return { ok: false, reason: 'An inline script that uses Reveal could not be parsed.' };
    }
    let newReveal = false;
    walk(ast, (n) => {
      if (n.type === 'NewExpression') {
        const callee = n.callee as AnyNode;
        if (callee.type === 'Identifier' && callee.name === 'Reveal') newReveal = true;
      }
      if (n.type === 'CallExpression' && isRevealMember(n.callee as AnyNode, 'initialize')) {
        calls.push({ script, source, config: null, call: n });
      }
    });
    if (newReveal)
      return { ok: false, reason: 'The deck creates its own reveal.js instance (new Reveal).' };
  }
  if (calls.length === 0) return { ok: false, reason: 'No Reveal.initialize(…) call was found.' };
  if (calls.length > 1)
    return { ok: false, reason: 'Reveal.initialize(…) is called more than once.' };
  const init = calls[0]!;
  const args = init.call.arguments as AnyNode[];
  if (args.length > 1 || (args[0] && args[0].type !== 'ObjectExpression')) {
    return { ok: false, reason: 'Reveal.initialize(…) is not called with a plain { … } object.' };
  }
  const config = args[0] ?? null;
  if (config && (config.properties as AnyNode[]).some((p) => p.type !== 'Property')) {
    return { ok: false, reason: 'The reveal.js options use a spread (…).' };
  }
  init.config = config;
  return { ok: true, init };
}

function expressionText(source: string, node: AnyNode): string {
  return source.slice(node.start, node.end).replace(/\s+/g, '');
}

interface PresentPlugins {
  ids: Set<DeckPluginId>;
  array: AnyNode | null;
  bad: boolean;
  /** The math plugin listed is MathJax (`RevealMath`, `RevealMath.MathJax3`, …), not KaTeX. */
  mathJax: boolean;
}

function pluginsIn(init: InitCall): PresentPlugins {
  const ids = new Set<DeckPluginId>();
  const result: PresentPlugins = { ids, array: null, bad: false, mathJax: false };
  const prop = init.config ? findProperty(init.config, 'plugins') : null;
  if (!prop) return result;
  const value = prop.value as AnyNode;
  if (value.type !== 'ArrayExpression') return { ...result, bad: true };
  result.array = value;
  for (const el of value.elements as (AnyNode | null)[]) {
    if (!el) continue;
    const text = expressionText(init.source, el);
    if (text === 'RevealHighlight') ids.add('highlight');
    else if (/^RevealMath(\.|$)/.test(text)) {
      ids.add('math');
      if (text !== 'RevealMath.KaTeX') result.mathJax = true;
    } else if (text === 'RevealNotes') ids.add('notes');
    else if (text === 'SlidesmithSvgAnim') ids.add('svgAnim');
  }
  return result;
}

function scriptPlugins(doc: Document): Set<string> {
  const names = new Set<string>();
  for (const el of Array.from(doc.querySelectorAll('script[src]'))) {
    const m = PLUGIN_SCRIPT.exec(el.getAttribute('src') ?? '');
    if (m && (!m[1] || m[1] === m[2])) names.add(m[2]!);
    if (SVG_ANIM_SRC.test(el.getAttribute('src') ?? '')) names.add('svgAnim');
  }
  return names;
}

/** Which plugins the deck loads and lists in `Reveal.initialize`. */
export function pluginStatus(doc: Document): PluginStatus {
  const status: PluginStatus = { highlight: false, math: false, notes: false, svgAnim: false };
  const found = findInitCall(doc);
  if (!found.ok) return status;
  const { ids } = pluginsIn(found.init);
  const scripts = scriptPlugins(doc);
  for (const p of DECK_PLUGINS) status[p.id] = ids.has(p.id) && scripts.has(p.id);
  return status;
}

/** Indentation of the line containing `pos`. */
function indentAt(source: string, pos: number): string {
  const lineStart = source.lastIndexOf('\n', pos - 1) + 1;
  return /^[ \t]*/.exec(source.slice(lineStart))![0];
}

/** Insert items at the end of an object/array literal, in its existing style. */
export function appendItems(
  source: string,
  node: AnyNode,
  items: string[],
  children: AnyNode[],
): Edit {
  const closeAt = node.end - 1; // position of `}` / `]`
  if (children.length === 0) {
    const inner = source.slice(node.start + 1, closeAt);
    if (inner.includes('\n')) {
      const indent = indentAt(source, node.start) + '  ';
      return { at: node.start + 1, text: `\n${items.map((i) => `${indent}${i},`).join('\n')}` };
    }
    const pad = node.type === 'ObjectExpression' ? ' ' : '';
    return { at: node.start + 1, text: `${pad}${items.join(', ')}${pad}` };
  }
  const last = children[children.length - 1]!;
  const between = source.slice(last.end, closeAt);
  const trailingComma = /^\s*,/.test(between) && !/^\s*\/[/*]/.test(between);
  const multiline = source.slice(node.start, last.start).includes('\n');
  if (multiline) {
    const indent = indentAt(source, last.start);
    if (trailingComma) {
      const commaAt = last.end + between.indexOf(',') + 1;
      return { at: commaAt, text: items.map((i) => `\n${indent}${i},`).join('') };
    }
    return { at: last.end, text: items.map((i) => `,\n${indent}${i}`).join('') };
  }
  if (trailingComma) {
    const commaAt = last.end + between.indexOf(',') + 1;
    return { at: commaAt, text: items.map((i) => ` ${i},`).join('') };
  }
  return { at: last.end, text: items.map((i) => `, ${i}`).join('') };
}

export function applyEdits(source: string, edits: Edit[]): string {
  let out = source;
  for (const e of [...edits].sort((a, b) => b.at - a.at)) {
    out = out.slice(0, e.at) + e.text + out.slice(e.end ?? e.at);
  }
  return out;
}

/** Whitespace before `el` on its line (for inserted sibling tags). */
function leadingWhitespace(el: Element): string {
  const prev = el.previousSibling;
  if (prev && prev.nodeType === 3) {
    const m = /\n([ \t]*)$/.exec(prev.textContent ?? '');
    if (m) return m[1]!;
  }
  return '';
}

function insertAfter(ref: Element, el: Element): void {
  const doc = ref.ownerDocument;
  const indent = leadingWhitespace(ref);
  ref.after(doc.createTextNode(`\n${indent}`), el);
}

/**
 * Make the deck load the given plugins (default: highlight, math with KaTeX from `lib/katex`, and
 * notes). Expects reveal.js to be the bundled copy (`lib/reveal/`); the caller copies the missing
 * `lib/` files.
 */
export function enablePlugins(
  doc: Document,
  ids: readonly DeckPluginId[] = CORE_PLUGINS,
): EnablePluginsResult {
  const wanted = DECK_PLUGINS.filter((p) => ids.includes(p.id));
  const assets = findRevealAssets(doc);
  const core = revealCoreScript(assets);
  const coreSrc = core?.getAttribute('src') ?? '';
  const revealDir = coreSrc.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
  const manual = manualPluginInstructions(revealDir || 'lib/reveal/', ids);
  if (!core) return { ok: false, reason: 'The deck does not load reveal.js.', manual };
  const found = findInitCall(doc);
  if (!found.ok) return { ok: false, reason: found.reason, manual };
  const { init } = found;
  if (core.compareDocumentPosition(init.script) & 2 /* PRECEDING */) {
    return { ok: false, reason: 'Reveal.initialize(…) runs before reveal.js is loaded.', manual };
  }
  const present = pluginsIn(init);
  if (present.bad) {
    return { ok: false, reason: 'The plugins option is not a plain [ … ] list.', manual };
  }

  // ---- the init script ----
  const missing = wanted.filter((p) => !present.ids.has(p.id));
  const edits: Edit[] = [];
  const source = init.source;
  const props: string[] = [];
  const katexValue = `{ local: '${KATEX_LOCAL}' }`;
  if (init.config) {
    const katex = findProperty(init.config, 'katex');
    if (!present.mathJax && ids.includes('math')) {
      if (!katex) props.push(`katex: ${katexValue}`);
      else if ((katex.value as AnyNode).type === 'ObjectExpression') {
        const obj = katex.value as AnyNode;
        if (!findProperty(obj, 'local')) {
          edits.push(
            appendItems(source, obj, [`local: '${KATEX_LOCAL}'`], obj.properties as AnyNode[]),
          );
        }
      } else {
        return { ok: false, reason: 'The katex option is not a plain { … } object.', manual };
      }
    }
    if (present.array) {
      if (missing.length) {
        edits.push(
          appendItems(
            source,
            present.array,
            missing.map((p) => p.global),
            (present.array.elements as (AnyNode | null)[]).filter((e): e is AnyNode => !!e),
          ),
        );
      }
    } else if (missing.length) {
      props.push(`plugins: [${missing.map((p) => p.global).join(', ')}]`);
    }
    if (props.length) {
      edits.push(appendItems(source, init.config, props, init.config.properties as AnyNode[]));
    }
  } else {
    // Reveal.initialize() → Reveal.initialize({ … })
    const callee = init.call.callee as AnyNode;
    const open = source.indexOf('(', callee.end);
    const katexProp = ids.includes('math') ? `katex: ${katexValue}, ` : '';
    edits.push({
      at: open + 1,
      text: `{ ${katexProp}plugins: [${wanted.map((p) => p.global).join(', ')}] }`,
    });
  }

  // ---- script and stylesheet tags ----
  const scripts = scriptPlugins(doc);
  let anchor: Element = core;
  for (const el of Array.from(doc.querySelectorAll('script[src]'))) {
    const src = el.getAttribute('src') ?? '';
    if (el === core || !(PLUGIN_SCRIPT.test(src) || SVG_ANIM_SRC.test(src))) continue;
    if (el.compareDocumentPosition(init.script) & 4 /* FOLLOWING */) anchor = el;
  }
  const tagEdits: (() => void)[] = [];
  for (const p of wanted) {
    if (scripts.has(p.id)) continue;
    const el = doc.createElement('script');
    el.setAttribute('src', `${p.fromDeck ? '' : revealDir}${p.script}`);
    const after = anchor;
    tagEdits.push(() => insertAfter(after, el));
    anchor = el;
  }
  const hasHighlightCss = Array.from(doc.querySelectorAll('link[href]')).some((l) =>
    /plugin\/highlight\/[a-z0-9-]+\.css(?:[?#].*)?$/.test(l.getAttribute('href') ?? ''),
  );
  if (!hasHighlightCss && ids.includes('highlight')) {
    const links = Array.from(doc.head.querySelectorAll('link[rel~="stylesheet"]'));
    const themeOrReveal =
      doc.querySelector('link#theme') ??
      links
        .filter((l) =>
          /(?:^|\/)(?:reveal(?:\.min)?|theme\/[a-z0-9-]+)\.css(?:[?#].*)?$/.test(
            l.getAttribute('href') ?? '',
          ),
        )
        .pop() ??
      null;
    const link = doc.createElement('link');
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', `${revealDir}${HIGHLIGHT_STYLESHEET}`);
    tagEdits.push(() => {
      if (themeOrReveal) insertAfter(themeOrReveal, link);
      else doc.head.append(link);
    });
  }

  if (edits.length === 0 && tagEdits.length === 0) return { ok: true, changed: false };
  if (edits.length) init.script.textContent = applyEdits(source, edits);
  tagEdits.forEach((f) => f());
  return { ok: true, changed: true };
}

/** The math plugin the deck lists: KaTeX, another one (MathJax), or none. */
export function mathPluginKind(doc: Document): 'katex' | 'other' | null {
  const found = findInitCall(doc);
  if (!found.ok) return null;
  const present = pluginsIn(found.init);
  if (!present.ids.has('math') || !scriptPlugins(doc).has('math')) return null;
  return present.mathJax ? 'other' : 'katex';
}

/** A JSON-like literal (objects, arrays, strings, numbers, booleans, null), else undefined. */
function literalJson(node: AnyNode): unknown {
  switch (node.type) {
    case 'Literal':
      return node.value instanceof RegExp ? undefined : node.value;
    case 'TemplateLiteral': {
      const quasis = node.quasis as AnyNode[];
      return (node.expressions as unknown[]).length === 0
        ? (quasis[0]!.value as { cooked: string }).cooked
        : undefined;
    }
    case 'UnaryExpression': {
      const v = literalJson(node.argument as AnyNode);
      return node.operator === '-' && typeof v === 'number' ? -v : undefined;
    }
    case 'ArrayExpression': {
      const out: unknown[] = [];
      for (const el of node.elements as (AnyNode | null)[]) {
        const v = el ? literalJson(el) : undefined;
        if (v === undefined) return undefined;
        out.push(v);
      }
      return out;
    }
    case 'ObjectExpression': {
      const out: Record<string, unknown> = {};
      for (const p of node.properties as AnyNode[]) {
        const name = propertyName(p);
        const v = name === null ? undefined : literalJson(p.value as AnyNode);
        if (name === null || v === undefined) return undefined;
        out[name] = v;
      }
      return out;
    }
    default:
      return undefined;
  }
}

/**
 * The deck's `katex` option when it is a plain literal ({} when absent), or null when it is
 * computed (can't be read without running the script).
 */
export function katexConfig(doc: Document): Record<string, unknown> | null {
  const found = findInitCall(doc);
  if (!found.ok) return null;
  const prop = found.init.config ? findProperty(found.init.config, 'katex') : null;
  if (!prop) return {};
  const value = literalJson(prop.value as AnyNode);
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export type RemovePluginsResult = { ok: true; changed: boolean } | { ok: false; reason: string };

/**
 * Remove plugins from a deck: their `plugins` entries (as text edits, the rest of the script stays
 * byte for byte) and their `<script>` tags. Used on export copies (single-file export with
 * pre-rendered math).
 */
export function removePlugins(doc: Document, ids: readonly DeckPluginId[]): RemovePluginsResult {
  const found = findInitCall(doc);
  if (!found.ok) return { ok: false, reason: found.reason };
  const { init } = found;
  const present = pluginsIn(init);
  if (present.bad) return { ok: false, reason: 'The plugins option is not a plain [ … ] list.' };
  const source = init.source;
  const edits: Edit[] = [];
  const elements = present.array
    ? (present.array.elements as (AnyNode | null)[]).filter((e): e is AnyNode => !!e)
    : [];
  const matches = (el: AnyNode) => {
    const text = expressionText(source, el);
    return ids.some((id) =>
      id === 'math'
        ? /^RevealMath(\.|$)/.test(text)
        : text === DECK_PLUGINS.find((p) => p.id === id)!.global,
    );
  };
  const keep = elements.filter((el) => !matches(el));
  if (keep.length !== elements.length) {
    // Rewrite the list's contents between the first and last element, keeping the brackets and
    // whatever whitespace/trailing comma surrounds them.
    const first = elements[0]!;
    const last = elements[elements.length - 1]!;
    const sep = elements.length > 1 ? source.slice(elements[0]!.end, elements[1]!.start) : ', ';
    let text = keep.map((el) => source.slice(el.start, el.end)).join(sep);
    let end = last.end;
    if (keep.length === 0) {
      // Drop a trailing comma too: `[RevealMath.KaTeX,]` → `[]`.
      const m = /^\s*,/.exec(source.slice(last.end, present.array!.end - 1));
      if (m) end = last.end + m[0].length;
      text = '';
    }
    edits.push({ at: first.start, end, text });
  }
  let changed = edits.length > 0;
  if (edits.length) init.script.textContent = applyEdits(source, edits);
  for (const el of Array.from(doc.querySelectorAll('script[src]'))) {
    const src = el.getAttribute('src') ?? '';
    const m = PLUGIN_SCRIPT.exec(src);
    const id: string | null = SVG_ANIM_SRC.test(src)
      ? 'svgAnim'
      : m && (!m[1] || m[1] === m[2])
        ? m[2]!
        : null;
    if (!id || !(ids as readonly string[]).includes(id)) continue;
    const prev = el.previousSibling;
    if (prev && prev.nodeType === 3 && /\n[ \t]*$/.test(prev.textContent ?? '')) {
      prev.textContent = (prev.textContent ?? '').replace(/\n[ \t]*$/, '');
    }
    el.remove();
    changed = true;
  }
  return { ok: true, changed };
}
