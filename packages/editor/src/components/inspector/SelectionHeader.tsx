import {
  isInlineSvg,
  isMathBlock,
  isShape,
  readShape,
  stepLabel,
  type ShapeType,
} from '@slidesmith/deck-core';
import type { SelectionInfo } from '../../preview/SelectionController';

const SHAPE_NAMES: Record<ShapeType, string> = {
  rect: 'Rectangle',
  squircle: 'Squircle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  polygon: 'Polygon',
  star: 'Star',
  line: 'Line',
  path: 'Path',
  brace: 'Brace',
  label: 'Label callout',
  bubble: 'Speech bubble',
  highlight: 'Highlighter',
  ring: 'Ring',
  'block-arrow': 'Block arrow',
  scalebar: 'Scale bar',
};

const fileName = (src: string | null) => (src ?? '').replace(/[?#].*$/, '').replace(/^.*\//, '');

/** "Kind · name" of one selected element, e.g. "Inline SVG · embryo.svg", "Text · Hello". */
export function selectionLabel(el: Element): string {
  if (isMathBlock(el)) return 'Math';
  if (isShape(el)) {
    const p = readShape(el);
    if (!p) return 'Shape';
    const name =
      p.type === 'line' && (p.end ?? 'none') !== 'none'
        ? 'Arrow'
        : (SHAPE_NAMES[p.type] ?? 'Shape');
    return `Shape · ${name}`;
  }
  if (isInlineSvg(el)) {
    const src = fileName(el.getAttribute('data-ss-src'));
    return src ? `Inline SVG · ${src}` : 'Inline SVG';
  }
  if (el.hasAttribute('data-ss-image-placeholder')) return 'Image placeholder';
  const name = el.localName;
  if (name === 'img') {
    const src = fileName(el.getAttribute('src'));
    return src ? `Image · ${src}` : 'Image';
  }
  if (name === 'video') return 'Video';
  if (name === 'pre' || name === 'code') return 'Code';
  const text = stepLabel({ element: el }, 36);
  if (/^(ul|ol)$/.test(name)) return `List · ${text}`;
  return text.startsWith('<') ? 'Element' : `Text · ${text}`;
}

/** What the panel is editing: the selection, or the slide when nothing is selected. */
export function SelectionHeader({ info, slideLabel }: { info: SelectionInfo; slideLabel: string }) {
  const text =
    info.count === 0
      ? slideLabel
      : info.count === 1
        ? selectionLabel(info.elements[0]!)
        : `${info.count} elements`;
  return (
    <div className="selection-header" data-testid="selection-header" title={text}>
      {text}
    </div>
  );
}
