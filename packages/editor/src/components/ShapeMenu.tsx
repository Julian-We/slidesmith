import { useEffect, useRef, useState } from 'react';
import { SHAPE_PRESETS, type ShapePresetId } from '@slidesmith/deck-core';

export type ShapeTool = ShapePresetId | 'pen' | 'freehand';

/** Small icons (24×24) for the menu. */
const ICONS: Record<ShapeTool, string> = {
  rect: 'M4 6 H20 V18 H4 Z',
  rounded: 'M8 6 H16 Q20 6 20 10 V14 Q20 18 16 18 H8 Q4 18 4 14 V10 Q4 6 8 6 Z',
  squircle: 'M12 4 C19 4 20 5 20 12 C20 19 19 20 12 20 C5 20 4 19 4 12 C4 5 5 4 12 4 Z',
  ellipse: 'M12 5 C17 5 21 8 21 12 C21 16 17 19 12 19 C7 19 3 16 3 12 C3 8 7 5 12 5 Z',
  triangle: 'M12 4 L21 19 H3 Z',
  polygon: 'M7.5 4.2 H16.5 L21 12 L16.5 19.8 H7.5 L3 12 Z',
  star: 'M12 3 L14.6 9 L21 9.5 L16 13.7 L17.6 20 L12 16.6 L6.4 20 L8 13.7 L3 9.5 L9.4 9 Z',
  line: 'M4 19 L20 5',
  arrow: 'M4 19 L18 7 M12 6 L19 6 L18 13',
  'curved-arrow': 'M4 18 Q8 6 19 8 M14 4 L19 8 L15 12',
  pen: 'M4 20 C8 8 14 18 20 4 M4 20 m-1.5 0 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0',
  freehand: 'M3 16 C6 8 8 20 11 12 S16 6 21 10',
};

const FILLED = new Set<ShapeTool>([
  'rect',
  'rounded',
  'squircle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
]);

const TOOLS: { id: ShapeTool; label: string }[] = [
  ...SHAPE_PRESETS.map((p) => ({ id: p.id as ShapeTool, label: p.label })),
  { id: 'pen', label: 'Pen' },
  { id: 'freehand', label: 'Freehand' },
];

/** Toolbar "Shape ▾": pick a shape or drawing tool, then draw it on the slide. */
export function ShapeMenu(props: {
  disabled: boolean;
  /** The tool waiting for the canvas. */
  active: ShapeTool | null;
  onTool: (tool: ShapeTool) => void;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  const activeLabel = TOOLS.find((t) => t.id === props.active)?.label;
  return (
    <div className="menu-anchor" ref={root}>
      <button
        type="button"
        disabled={props.disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={!!props.active}
        data-tool={props.active ?? undefined}
        title={
          activeLabel
            ? `${activeLabel}: draw on the slide (Esc cancels)`
            : 'Add a shape, line or arrow, or draw a path'
        }
        onClick={() => (props.active ? props.onCancel() : setOpen(!open))}
      >
        {/* Same label while a tool is active: a wider button could re-flow the toolbar and move
            the slide under the pointer. */}
        Shape ▾
      </button>
      {open && (
        <div className="menu shape-menu" role="menu" aria-label="Shapes">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="menuitem"
              title={t.label}
              aria-label={t.label}
              onClick={() => {
                setOpen(false);
                props.onTool(t.id);
              }}
            >
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                <path
                  d={ICONS[t.id]}
                  fill={FILLED.has(t.id) ? 'currentColor' : 'none'}
                  fillOpacity={0.25}
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              </svg>
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
