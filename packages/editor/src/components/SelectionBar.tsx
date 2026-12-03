import { useState } from 'react';
import type { AlignEdge } from '@slidesmith/deck-core';
import type { SelectionCommands, SelectionInfo } from '../preview/SelectionController';

interface Props {
  info: SelectionInfo;
  selection: SelectionCommands;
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

/** A number field that commits on Enter or blur (re-mounted by `key` when the value changes). */
function NumberField(props: {
  label: string;
  value: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(String(Math.round(props.value * 10) / 10));
  const commit = () => {
    const n = Number(text);
    if (Number.isFinite(n) && n !== props.value) props.onCommit(n);
    else setText(String(Math.round(props.value * 10) / 10));
  };
  return (
    <label className="num-field">
      <span>{props.label}</span>
      <input
        type="number"
        value={text}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}

function AltField(props: { value: string; onCommit: (alt: string) => void }) {
  const [alt, setAlt] = useState(props.value);
  return (
    <label className="alt-field">
      <span>Alt text</span>
      <input
        value={alt}
        placeholder="Describe the image"
        onChange={(e) => setAlt(e.target.value)}
        onBlur={() => props.onCommit(alt)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') props.onCommit(alt);
        }}
      />
    </label>
  );
}

export function SelectionBar({ info, selection }: Props) {
  if (!info.count) {
    // The bar keeps its place so the slide doesn't move when something gets selected.
    return (
      <div className="selection-bar empty" role="toolbar" aria-label="Selection">
        <span className="muted">
          Click an element to select it · drag to move · double-click to edit text · drop or paste
          images onto the slide
        </span>
      </div>
    );
  }
  const s = info.single;
  const reference = info.count === 1 ? 'slide' : 'selection';
  return (
    <div className="selection-bar" role="toolbar" aria-label="Selection">
      {s ? (
        <>
          <NumberField
            key={`X${s.box.left}`}
            label="X"
            value={s.box.left}
            onCommit={(left) => selection.setFields({ left })}
          />
          <NumberField
            key={`Y${s.box.top}`}
            label="Y"
            value={s.box.top}
            onCommit={(top) => selection.setFields({ top })}
          />
          <NumberField
            key={`W${s.box.width}`}
            label="W"
            value={s.box.width}
            onCommit={(width) => selection.setFields({ width })}
          />
          <NumberField
            key={`H${s.box.height}`}
            label="H"
            value={s.box.height}
            disabled={!s.fixedHeight}
            onCommit={(height) => selection.setFields({ height })}
          />
          <NumberField
            key={`°${s.box.rotation}`}
            label="°"
            value={s.box.rotation}
            onCommit={(rotation) => selection.setFields({ rotation })}
          />
        </>
      ) : (
        <span className="muted">{info.count} elements</span>
      )}
      <span className="divider" />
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
      <span className="divider" />
      <button
        type="button"
        onClick={() => selection.zOrder('front')}
        title={`Bring to front (⇧${mod}])`}
      >
        Front
      </button>
      <button
        type="button"
        onClick={() => selection.zOrder('forward')}
        title={`Bring forward (${mod}])`}
      >
        Forward
      </button>
      <button
        type="button"
        onClick={() => selection.zOrder('backward')}
        title={`Send backward (${mod}[)`}
      >
        Backward
      </button>
      <button
        type="button"
        onClick={() => selection.zOrder('back')}
        title={`Send to back (⇧${mod}[)`}
      >
        Back
      </button>
      <span className="divider" />
      <button type="button" onClick={() => selection.duplicate()} title={`Duplicate (${mod}D)`}>
        Duplicate
      </button>
      <button type="button" onClick={() => selection.remove()} title="Delete (⌫)">
        Delete
      </button>
      {s?.isImage && (
        <AltField key={s.alt} value={s.alt} onCommit={(alt) => selection.setAlt(alt)} />
      )}
      {s?.hasText && <span className="muted small hint">Double-click or Enter to edit text</span>}
    </div>
  );
}
