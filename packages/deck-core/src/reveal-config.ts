/**
 * Read and change deck-wide reveal.js options (slide numbers, controls, progress, transitions) in
 * the deck's `Reveal.initialize({...})` script. Like enabling plugins, the script is edited as
 * text: an existing option's value is replaced, a missing one is appended in the existing style.
 */
import {
  appendItems,
  applyEdits,
  findInitCall,
  findProperty,
  type AnyNode,
  type Edit,
} from './reveal-init';

export type RevealOptionValue = string | number | boolean;

/** The options the Setup tab edits, with reveal.js 6 defaults and allowed values. */
export const REVEAL_OPTIONS = {
  slideNumber: { default: false as RevealOptionValue, values: [false, true, 'c/t', 'h.v', 'h/v'] },
  showSlideNumber: { default: 'all' as RevealOptionValue, values: ['all', 'speaker', 'print'] },
  controls: { default: true as RevealOptionValue, values: [true, false] },
  controlsLayout: {
    default: 'bottom-right' as RevealOptionValue,
    values: ['bottom-right', 'edges'],
  },
  progress: { default: true as RevealOptionValue, values: [true, false] },
  transition: {
    default: 'slide' as RevealOptionValue,
    values: ['none', 'fade', 'slide', 'convex', 'concave', 'zoom'],
  },
  transitionSpeed: { default: 'default' as RevealOptionValue, values: ['default', 'fast', 'slow'] },
} as const;
export type RevealOptionName = keyof typeof REVEAL_OPTIONS;

export type RevealOptions =
  | {
      ok: true;
      /** Effective value of every option (the default when the script doesn't set it). */
      values: Record<RevealOptionName, RevealOptionValue>;
      /** Options set in the script to something slidesmith can't show (e.g. a variable). */
      unknown: RevealOptionName[];
    }
  | { ok: false; reason: string };

function literalValue(node: AnyNode): RevealOptionValue | undefined {
  if (node.type === 'Literal') {
    const v = node.value;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  }
  if (node.type === 'TemplateLiteral' && (node.expressions as unknown[]).length === 0) {
    return ((node.quasis as AnyNode[])[0]!.value as { cooked: string }).cooked;
  }
  return undefined;
}

export function getRevealOptions(doc: Document): RevealOptions {
  const found = findInitCall(doc);
  if (!found.ok) return { ok: false, reason: found.reason };
  const values = Object.fromEntries(
    Object.entries(REVEAL_OPTIONS).map(([k, v]) => [k, v.default]),
  ) as Record<RevealOptionName, RevealOptionValue>;
  const unknown: RevealOptionName[] = [];
  const config = found.init.config;
  if (config) {
    for (const name of Object.keys(REVEAL_OPTIONS) as RevealOptionName[]) {
      const prop = findProperty(config, name);
      if (!prop) continue;
      const v = literalValue(prop.value as AnyNode);
      if (v === undefined) unknown.push(name);
      else values[name] = v;
    }
  }
  return { ok: true, values, unknown };
}

/** Quote style of the script's first string literal (default: single quotes). */
function quoteOf(source: string, config: AnyNode | null): string {
  let quote = "'";
  if (config) {
    for (const p of config.properties as AnyNode[]) {
      const v = p.value as AnyNode;
      if (v?.type === 'Literal' && typeof v.value === 'string') {
        quote = source[v.start] === '"' ? '"' : "'";
        break;
      }
    }
  }
  return quote;
}

function literal(value: RevealOptionValue, quote: string): string {
  if (typeof value !== 'string') return String(value);
  const escaped = value.replace(/\\/g, '\\\\').replace(new RegExp(quote, 'g'), `\\${quote}`);
  return `${quote}${escaped}${quote}`;
}

/** Set one option in the init script. Returns false with a reason when it can't be edited. */
export function setRevealOption(
  doc: Document,
  name: RevealOptionName,
  value: RevealOptionValue,
): { ok: true; changed: boolean } | { ok: false; reason: string } {
  return setInitOption(doc, name, value);
}

/**
 * One option of the init script: `value` is its literal value, undefined when it isn't set;
 * `literal: false` when it is set to something else (a variable, an expression).
 */
export function readInitOption(
  doc: Document,
  name: string,
):
  | { ok: true; value: RevealOptionValue | undefined; literal: boolean }
  | { ok: false; reason: string } {
  const found = findInitCall(doc);
  if (!found.ok) return { ok: false, reason: found.reason };
  const prop = found.init.config ? findProperty(found.init.config, name) : null;
  if (!prop) return { ok: true, value: undefined, literal: true };
  const v = literalValue(prop.value as AnyNode);
  return { ok: true, value: v, literal: v !== undefined };
}

/** Set any option of the init script as text (see {@link setRevealOption}). */
export function setInitOption(
  doc: Document,
  name: string,
  value: RevealOptionValue,
): { ok: true; changed: boolean } | { ok: false; reason: string } {
  const found = findInitCall(doc);
  if (!found.ok) return found;
  const { init } = found;
  const source = init.source;
  const text = literal(value, quoteOf(source, init.config));
  let edits: Edit[];
  let replace: { from: number; to: number } | null = null;
  if (!init.config) {
    const callee = init.call.callee as AnyNode;
    edits = [{ at: source.indexOf('(', callee.end) + 1, text: `{ ${name}: ${text} }` }];
  } else {
    const prop = findProperty(init.config, name);
    if (prop) {
      const v = prop.value as AnyNode;
      if (literalValue(v) === value) return { ok: true, changed: false };
      if (prop.shorthand) return { ok: false, reason: `The ${name} option is a variable.` };
      replace = { from: v.start, to: v.end };
      edits = [];
    } else {
      edits = [
        appendItems(source, init.config, [`${name}: ${text}`], init.config.properties as AnyNode[]),
      ];
    }
  }
  let next = replace ? source.slice(0, replace.from) + text + source.slice(replace.to) : source;
  if (edits.length) next = applyEdits(next, edits);
  if (next === source) return { ok: true, changed: false };
  init.script.textContent = next;
  return { ok: true, changed: true };
}
