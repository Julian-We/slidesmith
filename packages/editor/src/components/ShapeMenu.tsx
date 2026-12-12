import { useEffect, useRef } from 'react';
import { formatKey, shortcutFor, type Keymap } from '../ui/hotkeys';
import { Shapes } from 'lucide-react';
import { IconButton } from '../ui/IconButton';
import { SHAPE_PRESETS, type ShapePresetId } from '@slidesmith/deck-core';

export type ShapeTool = ShapePresetId | 'pen' | 'freehand' | 'highlight';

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
  brace: 'M15 3 C11 3 12 5 12 8 V10 C12 11 11 12 8 12 C11 12 12 13 12 14 V16 C12 19 11 21 15 21',
  bracket: 'M15 3 H9 V21 H15',
  label: 'M11 6 H21 V12 H11 Z M11 10 L4 18 M4 18 m-1.5 0 a1.5 1.5 0 1 0 3 0 a1.5 1.5 0 1 0 -3 0',
  bubble: 'M6 4 H18 Q21 4 21 7 V12 Q21 15 18 15 H11 L6 20 V15 Q3 15 3 12 V7 Q3 4 6 4 Z',
  highlight: 'M3 15 C8 13 14 13 21 11',
  ring: 'M12 5 C17 5 21 8 21 12 C21 16 17 19 12 19 C7 19 3 16 3 12 C3 8 7 5 12 5 Z',
  'sketch-ring': 'M7 7 C11 3 20 5 21 11 C22 17 15 20 10 19 C4 18 2 13 4 9 C6 5 12 4 15 6',
  'block-arrow': 'M3 9 H13 V5 L21 12 L13 19 V15 H3 Z',
  'double-arrow': 'M3 12 L8 6 V9 H16 V6 L21 12 L16 18 V15 H8 V18 Z',
  chevron: 'M4 5 H14 L20 12 L14 19 H4 L10 12 Z',
  scalebar: 'M4 14 H20 V17 H4 Z M8 11 H16',
};

/** Icons drawn as strokes with extra weight (highlighter). */
const WIDE = new Set<ShapeTool>(['highlight']);

const FILLED = new Set<ShapeTool>([
  'rect',
  'rounded',
  'squircle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
  'bubble',
  'block-arrow',
  'double-arrow',
  'chevron',
  'scalebar',
]);

type Tool = { id: ShapeTool; label: string };
const isAnnotation = (p: (typeof SHAPE_PRESETS)[number]) => 'group' in p;
const BASIC: Tool[] = [
  ...SHAPE_PRESETS.filter((p) => !isAnnotation(p)).map((p) => ({ id: p.id, label: p.label })),
  { id: 'pen', label: 'Pen' },
  { id: 'freehand', label: 'Freehand' },
];
const ANNOTATE: Tool[] = [
  ...SHAPE_PRESETS.filter(isAnnotation).map((p) => ({ id: p.id, label: p.label })),
  { id: 'highlight', label: 'Highlighter' },
];
const TOOLS = [...BASIC, ...ANNOTATE];

/** Toolbar "Shape": pick a shape or drawing tool, then draw it on the slide. */
export function ShapeMenu(props: {
  /** Open state (controlled: the Shape menu hotkey opens it too). */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Current hotkeys, shown next to the tools. */
  keymap: Keymap;
  disabled: boolean;
  /** The tool waiting for the canvas. */
  active: ShapeTool | null;
  onTool: (tool: ShapeTool) => void;
  onCancel: () => void;
}) {
  const { open, onOpenChange: setOpen } = props;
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
  }, [open, setOpen]);
  const activeLabel = TOOLS.find((t) => t.id === props.active)?.label;
  return (
    <div className="menu-anchor" ref={root}>
      <IconButton
        icon={Shapes}
        label="Shape"
        detail={
          activeLabel
            ? `${activeLabel}: draw on the slide (Esc cancels)`
            : 'Add a shape, line or arrow, or draw a path'
        }
        disabled={props.disabled}
        shortcut={shortcutFor('insert:shape-menu', props.keymap)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={!!props.active}
        data-tool={props.active ?? undefined}
        onClick={() => (props.active ? props.onCancel() : setOpen(!open))}
      />
      {open && (
        <div className="menu shape-menu" role="menu" aria-label="Shapes">
          {[
            { title: 'Shapes', tools: BASIC },
            { title: 'Annotate', tools: ANNOTATE },
          ].map((section) => (
            <div
              key={section.title}
              className="shape-menu-section"
              role="group"
              aria-label={section.title}
            >
              <h4>{section.title}</h4>
              {section.tools.map((t) => (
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
                      strokeWidth={WIDE.has(t.id) ? 5 : 1.6}
                      strokeOpacity={WIDE.has(t.id) ? 0.5 : 1}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span>{t.label}</span>
                  {props.keymap[`shape:${t.id}`] && (
                    <kbd className="menu-key">{formatKey(props.keymap[`shape:${t.id}`])}</kbd>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
