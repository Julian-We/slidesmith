/**
 * Slide templates: one `.html` file with exactly one `<section>` (format in CLAUDE.md
 * "Templates"). Built-in and user templates use the same format, positioned on the 1920×1080
 * canvas or on the size in `data-template-size` (user templates saved from other decks), and
 * scaled to the deck's canvas when inserted.
 */
import { getSlidesContainer, type DomParserLike } from './deck';
import { findEditableBlocks } from './editing';
import { insertChildIndented } from './format';
import { readBox, setBox, uniqueId } from './layout';
import { scaleSlideLayout, type SlideSize } from './slide-size';
import { sanitizeFragment } from './sanitize';
import { readStyleProps, writeStyleProps } from './style';
import { CANVAS_HEIGHT, CANVAS_WIDTH } from './template';

export const PLACEHOLDER_ATTR = 'data-placeholder';
export const IMAGE_PLACEHOLDER_ATTR = 'data-ss-image-placeholder';
export const TEMPLATE_NAME_ATTR = 'data-template-name';
/** The canvas a template was laid out on (`"1440x1080"`; default 1920×1080). */
export const TEMPLATE_SIZE_ATTR = 'data-template-size';

/** A template's canvas size (`data-template-size`, else 1920×1080). */
export function templateSize(section: Element): SlideSize {
  const m = /^\s*(\d+)\s*x\s*(\d+)\s*$/.exec(section.getAttribute(TEMPLATE_SIZE_ATTR) ?? '');
  const width = m ? Number(m[1]) : 0;
  const height = m ? Number(m[2]) : 0;
  return width > 0 && height > 0
    ? { width, height }
    : { width: CANVAS_WIDTH, height: CANVAS_HEIGHT };
}
/** On `<img>` with a data URI in a template: the file name to use in `assets/`. */
export const ASSET_NAME_ATTR = 'data-asset-name';

export type ParsedTemplate =
  { ok: true; name: string; html: string } | { ok: false; name: string; error: string };

/** "03-two-columns.html" → "Two columns". */
export function nameFromFile(fileName: string): string {
  const stem = fileName
    .replace(/\.html?$/i, '')
    .replace(/^\d+[-_ ]+/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return stem ? stem[0]!.toUpperCase() + stem.slice(1) : 'Template';
}

/** Parse and sanitize a template file. */
export function parseTemplate(
  source: string,
  fileName: string,
  parser: DomParserLike,
): ParsedTemplate {
  const doc = parser.parseFromString(source, 'text/html');
  const sections = Array.from(doc.querySelectorAll('section')).filter(
    (s) => !s.parentElement?.closest('section'),
  );
  const fallback = nameFromFile(fileName);
  if (sections.length !== 1) {
    return {
      ok: false,
      name: fallback,
      error: `contains ${sections.length} <section> elements; a template needs exactly one`,
    };
  }
  const section = sections[0]!;
  const name = section.getAttribute(TEMPLATE_NAME_ATTR)?.trim() || fallback;
  if (section.querySelector('section')) {
    return { ok: false, name, error: 'vertical stacks (nested <section>) are not supported' };
  }
  sanitizeFragment(section);
  return { ok: true, name, html: section.outerHTML };
}

/**
 * Turn template HTML into slide HTML for `doc`: ids that already exist in the deck get a suffix,
 * `data-template-*` attributes are dropped, and positions are scaled when the deck's canvas
 * differs from the template's (font sizes are left alone; media keep their aspect ratio).
 */
export function instantiateTemplate(
  doc: Document,
  templateHtml: string,
  canvas: { width: number; height: number } = { width: CANVAS_WIDTH, height: CANVAS_HEIGHT },
): string {
  const holder = doc.createElement('template');
  holder.innerHTML = templateHtml;
  const section = holder.content.querySelector('section');
  if (!section) throw new Error('template has no <section>');
  const from = templateSize(section);
  for (const attr of Array.from(section.attributes)) {
    if (attr.name.startsWith('data-template-')) section.removeAttribute(attr.name);
  }
  const used = new Set<string>();
  for (const el of [section, ...Array.from(section.querySelectorAll('[id]'))]) {
    const id = el.getAttribute('id');
    if (!id) continue;
    if (doc.getElementById(id) || used.has(id)) {
      el.setAttribute(
        'id',
        uniqueId(doc, id, (c) => used.has(c)),
      );
    }
    used.add(el.getAttribute('id')!);
  }
  scaleSlideLayout(section, from, canvas);
  return section.outerHTML;
}

const PROMPT_MAX = 80;

/**
 * A copy of `section` for saving as a template. With `placeholders`, the text of every text block
 * becomes its placeholder prompt. Speaker notes are dropped. Images keep their `src`; the caller
 * embeds them (see {@link templateImages}).
 */
export function slideToTemplate(
  section: Element,
  options: { name: string; placeholders: boolean; canvas?: SlideSize },
): Element {
  const copy = section.cloneNode(true) as Element;
  for (const notes of Array.from(copy.querySelectorAll('aside.notes'))) {
    if (notes.closest('section') === copy) notes.remove();
  }
  copy.removeAttribute('id');
  copy.setAttribute(TEMPLATE_NAME_ATTR, options.name);
  const c = options.canvas;
  if (c && (c.width !== CANVAS_WIDTH || c.height !== CANVAS_HEIGHT)) {
    copy.setAttribute(TEMPLATE_SIZE_ATTR, `${Math.round(c.width)}x${Math.round(c.height)}`);
  }
  if (options.placeholders) {
    for (const block of findEditableBlocks(copy)) {
      const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      block.setAttribute(
        PLACEHOLDER_ATTR,
        text.length > PROMPT_MAX ? `${text.slice(0, PROMPT_MAX - 1)}…` : text,
      );
      block.innerHTML = '';
    }
  }
  return copy;
}

/** `<img>` elements of a template slide whose `src` is not embedded yet. */
export function templateImages(section: Element): HTMLImageElement[] {
  return Array.from(section.querySelectorAll<HTMLImageElement>('img[src]')).filter(
    (img) => !/^data:/i.test(img.getAttribute('src') ?? ''),
  );
}

/**
 * Replace an image placeholder with an `<img>` scaled to fit inside its box (aspect ratio kept,
 * centred). Rotation and z-index carry over. Returns the new image.
 */
export function fillImagePlaceholder(
  placeholder: Element,
  src: string,
  natural: { width: number; height: number },
): Element {
  const doc = placeholder.ownerDocument;
  const box = readBox(placeholder);
  const left = box.left ?? 0;
  const top = box.top ?? 0;
  const w = box.width ?? natural.width;
  const h = box.height ?? natural.height;
  const scale = Math.min(w / natural.width, h / natural.height);
  const width = Math.max(1, Math.round(natural.width * scale));
  const height = Math.max(1, Math.round(natural.height * scale));
  const img = doc.createElement('img');
  img.setAttribute('src', src);
  img.setAttribute('alt', '');
  setBox(img, {
    left: left + (w - width) / 2,
    top: top + (h - height) / 2,
    width,
    height,
    rotation: box.rotation || undefined,
  });
  const z = readStyleProps(placeholder, ['z-index'])['z-index'];
  if (z !== undefined) writeStyleProps(img, { 'z-index': z });
  placeholder.replaceWith(img);
  return img;
}

// ---- template mode (editing a template on the canvas) ----

/**
 * A copy of the deck document whose slides are only the given template, instantiated at the
 * deck's canvas: head, theme, custom.css and init script stay, so the editor's preview shows the
 * template as it will look in this deck.
 */
export function templateDocument(
  deckDoc: Document,
  templateHtml: string,
  canvas: SlideSize,
): Document {
  const doc = deckDoc.cloneNode(true) as Document;
  const slides = getSlidesContainer(doc);
  if (!slides) throw new Error('Not a reveal.js deck');
  // Keep the whitespace before the first slide (indentation of inserted children).
  const first = Array.from(slides.childNodes).find((n) => n.nodeType === 1) ?? null;
  for (const node of Array.from(slides.childNodes)) if (node !== first) node.remove();
  const holder = doc.createElement('template');
  holder.innerHTML = instantiateTemplate(doc, templateHtml, canvas);
  const section = holder.content.querySelector('section')!;
  if (first) first.replaceWith(section);
  else insertChildIndented(slides, section);
  if (!section.nextSibling) slides.appendChild(doc.createTextNode('\n'));
  return doc;
}

/**
 * Template file markup for the edited template slide: no id, notes, SVG animation blocks or step
 * placeholders (templates never contain `<script>`); the name and canvas recorded. Placeholders
 * stay as they are. Images keep their `src`; the caller embeds them ({@link templateImages}).
 */
export function templateFromSection(
  section: Element,
  options: { name: string; canvas?: SlideSize },
): Element {
  const copy = slideToTemplate(section, { ...options, placeholders: false });
  for (const el of Array.from(copy.querySelectorAll('script, [data-svg-step]'))) el.remove();
  for (const attr of Array.from(copy.attributes)) {
    if (attr.name.startsWith('data-template-') && attr.name !== TEMPLATE_NAME_ATTR) {
      copy.removeAttribute(attr.name);
    }
  }
  const c = options.canvas;
  if (c && (c.width !== CANVAS_WIDTH || c.height !== CANVAS_HEIGHT)) {
    copy.setAttribute(TEMPLATE_SIZE_ATTR, `${Math.round(c.width)}x${Math.round(c.height)}`);
  }
  return copy;
}

/** The prompt a text element would get as a placeholder (its text, shortened). */
export function placeholderPrompt(el: Element): string {
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Text';
  return text.length > PROMPT_MAX ? `${text.slice(0, PROMPT_MAX - 1)}…` : text;
}

/**
 * Make a text element a placeholder with `prompt` (its content is emptied), change the prompt,
 * or (null) turn it back into text: the prompt becomes its text.
 */
export function setTextPlaceholder(el: Element, prompt: string | null): void {
  if (prompt === null) {
    const old = el.getAttribute(PLACEHOLDER_ATTR);
    if (old === null) return;
    el.removeAttribute(PLACEHOLDER_ATTR);
    if (!el.textContent?.trim()) el.textContent = old;
    return;
  }
  el.setAttribute(PLACEHOLDER_ATTR, prompt.trim() || 'Text');
  el.innerHTML = '';
}

/** An empty image placeholder box: 40 % of the canvas width at 16:9, centred. */
export function createImagePlaceholder(doc: Document, canvas: SlideSize): Element {
  const width = Math.round(canvas.width * 0.4);
  const height = Math.round((width * 9) / 16);
  const el = doc.createElement('div');
  el.setAttribute(IMAGE_PLACEHOLDER_ATTR, 'Image');
  setBox(el, {
    left: Math.round((canvas.width - width) / 2),
    top: Math.round((canvas.height - height) / 2),
    width,
    height,
  });
  return el;
}

/** A safe file name for a template: letters, digits, space, `._-`; `.html` appended. */
export function templateFileName(name: string): string {
  const stem = name
    .normalize('NFC')
    .replace(/\.html?$/i, '')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '-')
    .replace(/\s*-[\s-]*/g, '-')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .slice(0, 80);
  return `${stem || 'template'}.html`;
}

/** "Title" → "Title (copy)", then "Title (copy 2)", … (not in `taken`, compared case-blind). */
export function copyName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const base = name.replace(/ \(copy(?: \d+)?\)$/, '');
  for (let n = 1; ; n++) {
    const candidate = `${base} (copy${n === 1 ? '' : ` ${n}`})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
