import { ChevronDown, ChevronRight } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { useState } from 'react';
import { svgLayerTree, type SvgLayer } from '@slidesmith/deck-core';

interface Props {
  svg: Element;
  /** Id of the selected layer. */
  selected: string | null;
  onSelect: (id: string | null) => void;
}

/** Ids of every layer in the tree (groups and their child elements). */
export function layerIds(svg: Element): Set<string> {
  const ids = new Set<string>();
  const visit = (layer: SvgLayer) => {
    if (layer.id) ids.add(layer.id);
    layer.groups.forEach(visit);
    layer.children.forEach(visit);
  };
  visit(svgLayerTree(svg));
  return ids;
}

/** Flat list (depth-first) of the named groups and their children, for the target dropdown. */
export function flatLayers(svg: Element): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  const visit = (layer: SvgLayer, depth: number) => {
    for (const g of layer.groups) {
      out.push({ id: g.id, label: `${'  '.repeat(depth)}${g.name}` });
      visit(g, depth + 1);
      for (const c of g.children) {
        if (!g.groups.some((sub) => sub.id === c.id)) {
          out.push({ id: c.id, label: `${'  '.repeat(depth + 1)}${c.name}` });
        }
      }
    }
  };
  visit(svgLayerTree(svg), 0);
  return out;
}

function Node(props: {
  layer: SvgLayer;
  depth: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { layer, depth, selected, onSelect } = props;
  const [open, setOpen] = useState(depth === 0);
  const children = layer.children.filter((c) => !layer.groups.some((g) => g.id === c.id));
  const expandable = layer.groups.length > 0 || children.length > 0;
  return (
    <li
      role="treeitem"
      aria-expanded={expandable ? open : undefined}
      aria-selected={selected === layer.id}
    >
      <div className={`svg-layer-row${selected === layer.id ? ' selected' : ''}`}>
        {expandable ? (
          <IconButton
            icon={open ? ChevronDown : ChevronRight}
            className="icon tree-toggle"
            label={`${open ? 'Collapse' : 'Expand'} ${layer.name}`}
            onClick={() => setOpen(!open)}
          />
        ) : (
          <span className="tree-toggle" />
        )}
        <button
          type="button"
          className="layer-name"
          aria-pressed={selected === layer.id}
          onClick={() => onSelect(selected === layer.id ? null : layer.id)}
        >
          {layer.name}
          {children.length > 0 && <span className="muted"> ({children.length})</span>}
        </button>
      </div>
      {expandable && open && (
        <ul role="group">
          {layer.groups.map((g) => (
            <Node key={g.id} layer={g} depth={depth + 1} selected={selected} onSelect={onSelect} />
          ))}
          {children.map((c) => (
            <Node key={c.id} layer={c} depth={depth + 1} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The named groups of an inline SVG (by original id), expandable to their child elements. */
export function SvgLayerTree({ svg, selected, onSelect }: Props) {
  const tree = svgLayerTree(svg);
  if (!tree.groups.length) {
    return (
      <p className="muted small">
        This SVG has no named groups. Name groups in your drawing program (layer names become ids)
        to animate them.
      </p>
    );
  }
  return (
    <ul className="svg-layer-tree" role="tree" aria-label="SVG layers">
      {tree.groups.map((g) => (
        <Node key={g.id} layer={g} depth={0} selected={selected} onSelect={onSelect} />
      ))}
    </ul>
  );
}
