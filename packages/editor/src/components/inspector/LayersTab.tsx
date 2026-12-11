import { ArrowDown, ArrowUp } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { useState } from 'react';
import {
  isMathBlock,
  isPositioned,
  paintOrder,
  positionableChildren,
  stepLabel,
} from '@slidesmith/deck-core';
import type { SelectionCommands, SelectionInfo } from '../../preview/SelectionController';
import { Group } from './fields';
import { SvgLayerTree } from './SvgLayerTree';

interface Props {
  section: Element | null;
  info: SelectionInfo;
  selection: SelectionCommands;
  readOnly: boolean;
  /** The selected inline SVG (its groups are listed below the slide's elements). */
  svg: Element | null;
  layer: string | null;
  onLayer: (id: string | null) => void;
}

/**
 * The slide's elements from back to front: elements in the normal flow first (document order),
 * then positioned ones by z-index (flow content is painted below positioned content).
 */
export function stackOrder(section: Element): Element[] {
  const flow = positionableChildren(section).filter((el) => !isPositioned(el));
  return [...flow, ...paintOrder(section)];
}

function layerLabel(el: Element): string {
  if (isMathBlock(el)) return 'Math';
  if (el.localName === 'svg') {
    const src = el.getAttribute('data-ss-src');
    return `SVG${src ? `: ${src.replace(/^.*\//, '')}` : ''}`;
  }
  if (el.hasAttribute('data-ss-image-placeholder')) return 'Image box';
  const label = stepLabel({ element: el });
  return /^(ul|ol)$/.test(el.localName) ? `List: ${label}` : label;
}

/** The current slide's stacking order, front first: select, drag or ↑/↓ to restack. */
export function LayersTab({ section, info, selection, readOnly, svg, layer, onLayer }: Props) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  if (!section) return null;
  // Shown front first.
  const layers = stackOrder(section).reverse();
  if (!layers.length) return <p className="muted small inspector-hint">This slide is empty.</p>;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= layers.length || from === to) return;
    const next = [...layers];
    const [el] = next.splice(from, 1);
    next.splice(to, 0, el!);
    selection.restack(next.reverse());
  };

  return (
    <>
      <p className="muted small">
        Front to back. Click to select; drag or use the arrows to change what is drawn on top.
      </p>
      <ol className="layer-list" aria-label="Layers">
        {layers.map((el, i) => {
          const label = layerLabel(el);
          const selected = info.elements.includes(el);
          return (
            <li
              key={i}
              className={`layer-row${selected ? ' selected' : ''}${dragFrom === i ? ' dragging' : ''}`}
              draggable={!readOnly}
              onDragStart={(e) => {
                setDragFrom(i);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(i));
              }}
              onDragEnd={() => setDragFrom(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null) move(dragFrom, i);
                setDragFrom(null);
              }}
            >
              <button
                type="button"
                className="layer-name"
                aria-pressed={selected}
                onClick={() => selection.select([el])}
              >
                {label}
              </button>
              {!readOnly && (
                <span className="layer-actions">
                  <IconButton
                    icon={ArrowUp}
                    className="icon"
                    label={`Move up: ${label}`}
                    detail="Bring forward"
                    disabled={i === 0}
                    onClick={() => move(i, i - 1)}
                  />
                  <IconButton
                    icon={ArrowDown}
                    className="icon"
                    label={`Move down: ${label}`}
                    detail="Send backward"
                    disabled={i === layers.length - 1}
                    onClick={() => move(i, i + 1)}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {svg && (
        <Group title="SVG groups">
          <SvgLayerTree svg={svg} selected={layer} onSelect={onLayer} />
        </Group>
      )}
    </>
  );
}
