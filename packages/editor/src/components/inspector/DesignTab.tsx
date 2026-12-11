import type { ReactNode } from 'react';
import type { AlignEdge } from '@slidesmith/deck-core';
import type { SelectionCommands, SelectionInfo } from '../../preview/SelectionController';
import { Group, NumberField, TextField } from './fields';

interface Props {
  info: SelectionInfo;
  selection: SelectionCommands;
  /** Per-slide state of the selected SVG's groups (when an inline SVG is selected). */
  svgLayer?: ReactNode;
  /** Shape styling (when shapes are selected). */
  shape?: ReactNode;
  /** Image scale calibration (when an image or inline SVG is selected). */
  imageScale?: ReactNode;
  /** Template mode: placeholder settings. */
  placeholder?: ReactNode;
}

const ALIGN: { edge: AlignEdge; label: string; title: string }[] = [
  { edge: 'left', label: '⇤', title: 'Align left' },
  { edge: 'hcenter', label: '↔', title: 'Align centre' },
  { edge: 'right', label: '⇥', title: 'Align right' },
  { edge: 'top', label: '⤒', title: 'Align top' },
  { edge: 'vcenter', label: '↕', title: 'Align middle' },
  { edge: 'bottom', label: '⤓', title: 'Align bottom' },
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

const ARRANGE = [
  { op: 'front', label: '⤒', title: 'Bring to front', key: `⇧${mod}]` },
  { op: 'forward', label: '↑', title: 'Bring forward', key: `${mod}]` },
  { op: 'backward', label: '↓', title: 'Send backward', key: `${mod}[` },
  { op: 'back', label: '⤓', title: 'Send to back', key: `⇧${mod}[` },
] as const;

/** Position, size, rotation, alignment, stacking and alt text of the selection. */
export function DesignTab({ info, selection, svgLayer, shape, imageScale, placeholder }: Props) {
  if (!info.count) {
    return (
      <p className="muted small inspector-hint">
        Click an element on the slide to select it. Drag to move, double-click (or Enter) to edit
        text, drop or paste images onto the slide.
      </p>
    );
  }
  const s = info.single;
  const reference = info.count === 1 ? 'slide' : 'selection';
  return (
    <>
      {s ? (
        <Group title="Position & size">
          <div className="field-grid">
            <NumberField
              label="X"
              value={s.box.left}
              onCommit={(left) => selection.setFields({ left })}
            />
            <NumberField
              label="Y"
              value={s.box.top}
              onCommit={(top) => selection.setFields({ top })}
            />
            <NumberField
              label="W"
              value={s.box.width}
              onCommit={(width) => selection.setFields({ width })}
            />
            <NumberField
              label="H"
              value={s.box.height}
              disabled={!s.fixedHeight}
              onCommit={(height) => selection.setFields({ height })}
            />
            <NumberField
              label="°"
              value={s.box.rotation}
              onCommit={(rotation) => selection.setFields({ rotation })}
            />
          </div>
          {!s.fixedHeight && (
            <p className="muted small">Text boxes grow with their text (no fixed height).</p>
          )}
        </Group>
      ) : (
        <p className="small">{info.count} elements selected</p>
      )}
      <Group title={`Align (to the ${reference})`}>
        <div className="icon-row">
          {ALIGN.map((a) => (
            <button
              key={a.edge}
              type="button"
              className="icon"
              title={`${a.title} (to the ${reference})`}
              aria-label={a.title}
              onClick={() => selection.align(a.edge)}
            >
              {a.label}
            </button>
          ))}
        </div>
      </Group>
      <Group title="Arrange">
        <div className="icon-row">
          {ARRANGE.map((a) => (
            <button
              key={a.op}
              type="button"
              className="icon"
              title={`${a.title} (${a.key})`}
              aria-label={a.title}
              onClick={() => selection.zOrder(a.op)}
            >
              {a.label}
            </button>
          ))}
          <span className="divider" />
          <button
            type="button"
            className="icon"
            title={`Duplicate (${mod}D)`}
            aria-label="Duplicate"
            onClick={() => selection.duplicate()}
          >
            ⧉
          </button>
          <button
            type="button"
            className="icon"
            title="Delete (⌫)"
            aria-label="Delete"
            onClick={() => selection.remove()}
          >
            🗑
          </button>
        </div>
      </Group>
      {s?.isImagePlaceholder && (
        <Group title="Image">
          <button type="button" className="primary" onClick={() => selection.chooseImage()}>
            Choose image…
          </button>
        </Group>
      )}
      {s?.isImage && (
        <Group title="Image">
          <TextField
            key={s.alt}
            label="Alt text"
            value={s.alt}
            placeholder="Describe the image"
            onCommit={(alt) => selection.setAlt(alt)}
          />
        </Group>
      )}
      {placeholder}
      {imageScale}
      {shape}
      {s?.hasText && !shape && (
        <p className="muted small">Double-click or Enter to edit the text.</p>
      )}
      {svgLayer}
    </>
  );
}
