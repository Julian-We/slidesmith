import type { ReactNode } from 'react';
import type { AlignEdge } from '@slidesmith/deck-core';
import type { SelectionCommands, SelectionInfo } from '../../preview/SelectionController';
import { Group, NumberField, TextField } from './fields';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  Trash,
  type LucideIcon,
} from 'lucide-react';
import { IconButton } from '../../ui/IconButton';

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

const ALIGN: { edge: AlignEdge; icon: LucideIcon; title: string }[] = [
  { edge: 'left', icon: AlignStartVertical, title: 'Align left' },
  { edge: 'hcenter', icon: AlignCenterVertical, title: 'Align centre' },
  { edge: 'right', icon: AlignEndVertical, title: 'Align right' },
  { edge: 'top', icon: AlignStartHorizontal, title: 'Align top' },
  { edge: 'vcenter', icon: AlignCenterHorizontal, title: 'Align middle' },
  { edge: 'bottom', icon: AlignEndHorizontal, title: 'Align bottom' },
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

const ARRANGE = [
  { op: 'front', icon: ArrowUpToLine, title: 'Bring to front', key: `⇧${mod}]` },
  { op: 'forward', icon: ArrowUp, title: 'Bring forward', key: `${mod}]` },
  { op: 'backward', icon: ArrowDown, title: 'Send backward', key: `${mod}[` },
  { op: 'back', icon: ArrowDownToLine, title: 'Send to back', key: `⇧${mod}[` },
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
        <Group
          title="Position & size"
          help={s.fixedHeight ? undefined : 'Text boxes grow with their text (no fixed height).'}
        >
          <div className="field-grid compact">
            <NumberField
              compact
              label="X"
              value={s.box.left}
              onCommit={(left) => selection.setFields({ left })}
            />
            <NumberField
              compact
              label="Y"
              value={s.box.top}
              onCommit={(top) => selection.setFields({ top })}
            />
            <NumberField
              compact
              label="W"
              value={s.box.width}
              onCommit={(width) => selection.setFields({ width })}
            />
            <NumberField
              compact
              label="H"
              value={s.box.height}
              disabled={!s.fixedHeight}
              onCommit={(height) => selection.setFields({ height })}
            />
            <NumberField
              compact
              label="°"
              value={s.box.rotation}
              onCommit={(rotation) => selection.setFields({ rotation })}
            />
          </div>
        </Group>
      ) : null}
      <Group id="Align" title={`Align (to the ${reference})`}>
        <div className="icon-row">
          {ALIGN.map((a) => (
            <IconButton
              key={a.edge}
              icon={a.icon}
              className="icon"
              label={a.title}
              detail={`To the ${reference}`}
              onClick={() => selection.align(a.edge)}
            />
          ))}
        </div>
      </Group>
      <Group title="Arrange">
        <div className="icon-row">
          {ARRANGE.map((a) => (
            <IconButton
              key={a.op}
              icon={a.icon}
              className="icon"
              label={a.title}
              shortcut={a.key}
              onClick={() => selection.zOrder(a.op)}
            />
          ))}
          <span className="divider" />
          <IconButton
            icon={Copy}
            className="icon"
            label="Duplicate"
            shortcut={`${mod}D`}
            onClick={() => selection.duplicate()}
          />
          <IconButton
            icon={Trash}
            className="icon"
            label="Delete"
            shortcut="⌫"
            onClick={() => selection.remove()}
          />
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
