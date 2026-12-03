/**
 * Slide structure operations: add, duplicate, delete and move slides, horizontally and into or
 * out of vertical stacks. All work on the deck DOM; callers record a `slides` history entry.
 */
import { getSlidesContainer, listSlides } from './deck';
import { renameIds } from './layout';
import { uniquifySvgDefs } from './svg-import';
import { getSlideAt, isStack, slidePath, type SlidePath } from './slides';

export const NEW_SLIDE_HTML = '<section><h2>New slide</h2></section>';

export type MoveTarget =
  /** Become a top-level slide before top-level index `before` (= count for the end). */
  | { kind: 'horizontal'; before: number }
  /** Become a vertical slide next to `ref` (a top-level slide is wrapped into a new stack). */
  | { kind: 'vertical'; ref: number[]; where: 'before' | 'after' };

function sections(parent: Element): Element[] {
  return Array.from(parent.children).filter((el) => el.localName === 'section');
}

function isWhitespace(node: Node | null): node is Text {
  return !!node && node.nodeType === 3 && !(node.textContent ?? '').trim();
}

/** The whitespace used before slides in `parent` (e.g. "\n      "), or "". */
function indentOf(parent: Element): string {
  const first = sections(parent)[0];
  const prev = first?.previousSibling ?? null;
  return isWhitespace(prev) ? prev.textContent! : '';
}

/** Insert `node` before `ref` (or after the last slide when null), keeping the indentation. */
function insertSlideNode(
  parent: Element,
  node: Element,
  ref: Element | null,
  indent = indentOf(parent),
) {
  const doc = parent.ownerDocument;
  if (ref) {
    parent.insertBefore(node, ref);
    if (indent) parent.insertBefore(doc.createTextNode(indent), ref);
    return;
  }
  const last = sections(parent)
    .filter((s) => s !== node)
    .pop();
  if (last) {
    if (indent) last.after(doc.createTextNode(indent), node);
    else last.after(node);
  } else {
    parent.append(node);
  }
}

/** Remove a slide together with the whitespace before it. */
function detach(node: Element) {
  const prev = node.previousSibling;
  if (isWhitespace(prev) && sections(node.parentElement!).length > 1) prev.remove();
  node.remove();
}

/** Wrap a top-level slide into a new vertical stack. */
function wrapInStack(slide: Element): Element {
  const doc = slide.ownerDocument;
  const stack = doc.createElement('section');
  const outer = indentOf(slide.parentElement!);
  slide.replaceWith(stack);
  const inner = outer ? `${outer}  ` : '';
  if (inner) stack.append(doc.createTextNode(inner), slide, doc.createTextNode(outer));
  else stack.append(slide);
  return stack;
}

/**
 * Clean up a stack after a slide left it: one slide left → unwrap (only if the stack element has
 * no attributes and holds nothing else, e.g. comments); nothing left → remove the empty shell
 * (again only without attributes). Otherwise the stack stays as it is.
 */
function tidyStack(stack: Element | null) {
  if (!stack || stack.localName !== 'section' || !stack.parentElement?.matches('.reveal > .slides'))
    return;
  if (stack.attributes.length > 0) return;
  const children = sections(stack);
  const others = Array.from(stack.childNodes).filter(
    (n) => !children.includes(n as Element) && !isWhitespace(n),
  );
  if (others.length > 0) return;
  if (children.length === 1) stack.replaceWith(children[0]!);
  else if (children.length === 0) detach(stack);
}

function leafCount(doc: Document): number {
  return listSlides(doc).filter((s) => !s.isStack).length;
}

function requireContainer(doc: Document): Element {
  const container = getSlidesContainer(doc);
  if (!container) throw new Error('Not a reveal.js deck');
  return container;
}

function parseSection(doc: Document, html: string): Element {
  const tpl = doc.createElement('template');
  tpl.innerHTML = html.trim();
  const el = tpl.content.firstElementChild;
  if (!el || el.localName !== 'section') throw new Error('Expected a <section>');
  return doc.importNode(el, true) as Element;
}

/** Add a top-level slide after the slide (or stack) at `path`. Returns the new slide's path. */
export function insertSlideAfter(doc: Document, path: number[], html = NEW_SLIDE_HTML): SlidePath {
  const container = requireContainer(doc);
  const top = sections(container)[path[0] ?? -1] ?? null;
  const node = parseSection(doc, html);
  insertSlideNode(
    container,
    node,
    top ? (sections(container)[sections(container).indexOf(top) + 1] ?? null) : null,
  );
  return slidePath(node)!;
}

/** Add a vertical slide below the slide at `path` (wrapping a top-level slide into a stack). */
export function insertVerticalBelow(
  doc: Document,
  path: number[],
  html = NEW_SLIDE_HTML,
): SlidePath {
  const node = parseSection(doc, html);
  const target = getSlideAt(doc, path);
  if (!target) throw new Error(`No slide at ${path.join('.')}`);
  if (path.length === 1 && isStack(target)) {
    insertSlideNode(target, node, null);
  } else if (path.length === 1) {
    const stack = wrapInStack(target);
    insertSlideNode(stack, node, null);
  } else {
    const stack = target.parentElement!;
    insertSlideNode(
      stack,
      node,
      target.nextElementSibling?.localName === 'section' ? target.nextElementSibling : null,
    );
  }
  return slidePath(node)!;
}

/** Duplicate the slide (or stack) at `path` right after it. Ids are renamed, `data-id` is kept. */
export function duplicateSlide(doc: Document, path: number[]): SlidePath {
  const source = getSlideAt(doc, path);
  if (!source) throw new Error(`No slide at ${path.join('.')}`);
  const copy = source.cloneNode(true) as Element;
  renameIds(copy, doc, undefined, { keepSvgIds: true });
  const parent = source.parentElement!;
  const next = sections(parent)[sections(parent).indexOf(source) + 1] ?? null;
  insertSlideNode(parent, copy, next);
  for (const svg of Array.from(copy.querySelectorAll('svg[data-ss-svg]')))
    uniquifySvgDefs(svg, doc);
  return slidePath(copy)!;
}

/**
 * Delete the slide (or whole stack) at `path`. Refuses (returns null) when no slide would be
 * left. Returns the path of the slide to show next.
 */
export function deleteSlide(doc: Document, path: number[]): SlidePath | null {
  const target = getSlideAt(doc, path);
  if (!target) return null;
  const removed = isStack(target) ? sections(target).length : 1;
  if (leafCount(doc) - removed < 1) return null;
  const parent = target.parentElement!;
  const siblings = sections(parent);
  const index = siblings.indexOf(target);
  const neighbour = siblings[index - 1] ?? siblings[index + 1]!;
  detach(target);
  if (path.length === 2) tidyStack(parent);
  const next = slidePath(neighbour)!;
  return next;
}

/**
 * Move the slide at `from` to `to`. A stack can only move horizontally. Returns the moved slide's
 * new path, or null if the move is not possible.
 */
export function moveSlide(doc: Document, from: number[], to: MoveTarget): SlidePath | null {
  const container = requireContainer(doc);
  const source = getSlideAt(doc, from);
  if (!source) return null;
  const oldParent = source.parentElement;

  if (to.kind === 'horizontal') {
    const tops = sections(container);
    const ref = tops[to.before] ?? null;
    if (ref === source) return slidePath(source);
    detach(source);
    insertSlideNode(container, source, ref);
  } else {
    if (isStack(source)) return null;
    const ref = getSlideAt(doc, to.ref);
    if (!ref || ref === source || (to.ref.length === 1 && isStack(ref))) return null;
    detach(source);
    if (to.ref.length === 1) {
      const stack = wrapInStack(ref);
      insertSlideNode(stack, source, to.where === 'before' ? ref : null);
    } else {
      const stack = ref.parentElement!;
      const next =
        to.where === 'before'
          ? ref
          : ref.nextElementSibling?.localName === 'section'
            ? ref.nextElementSibling
            : null;
      insertSlideNode(stack, source, next);
    }
  }
  if (oldParent && oldParent !== container && oldParent !== source.parentElement)
    tidyStack(oldParent);
  return slidePath(source);
}

/**
 * Where a slide dropped into the sidebar list lands. `gap` is the index of the row the drop line
 * sits above (rows as listed by `listSlides`); `vertical` is true when the pointer is indented.
 */
export function dropTarget(doc: Document, gap: number, vertical: boolean): MoveTarget | null {
  const rows = listSlides(doc);
  if (gap <= 0) return { kind: 'horizontal', before: 0 };
  const above = rows[gap - 1];
  if (!above) return null;
  const [h, v] = above.path;
  if (above.isStack) return { kind: 'vertical', ref: [h, 0], where: 'before' };
  if (v === undefined)
    return vertical
      ? { kind: 'vertical', ref: [h], where: 'after' }
      : { kind: 'horizontal', before: h + 1 };
  const stack = getSlideAt(doc, [h])!;
  const lastInStack = v === sections(stack).length - 1;
  if (!vertical && lastInStack) return { kind: 'horizontal', before: h + 1 };
  return { kind: 'vertical', ref: [h, v], where: 'after' };
}

/** Keyboard moves: Alt+↑/↓ (within its level) and Alt+→/← (make vertical / horizontal). */
export function keyboardMoveTarget(
  doc: Document,
  path: number[],
  key: 'up' | 'down' | 'in' | 'out',
): MoveTarget | null {
  const container = requireContainer(doc);
  const count = sections(container).length;
  const [h, v] = path as [number, number | undefined];
  if (v === undefined) {
    if (key === 'up') return h > 0 ? { kind: 'horizontal', before: h - 1 } : null;
    if (key === 'down') return h < count - 1 ? { kind: 'horizontal', before: h + 2 } : null;
    if (key === 'in') {
      if (h === 0 || isStack(getSlideAt(doc, [h])!)) return null;
      const prev = getSlideAt(doc, [h - 1])!;
      if (isStack(prev))
        return { kind: 'vertical', ref: [h - 1, sections(prev).length - 1], where: 'after' };
      return { kind: 'vertical', ref: [h - 1], where: 'after' };
    }
    return null;
  }
  const stackSize = sections(getSlideAt(doc, [h])!).length;
  if (key === 'up') return v > 0 ? { kind: 'vertical', ref: [h, v - 1], where: 'before' } : null;
  if (key === 'down')
    return v < stackSize - 1 ? { kind: 'vertical', ref: [h, v + 1], where: 'after' } : null;
  if (key === 'out') return { kind: 'horizontal', before: h + 1 };
  return null;
}
