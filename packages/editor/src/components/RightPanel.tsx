import { useSyncExternalStore, type ReactNode } from 'react';
import {
  Clapperboard,
  FileCode,
  Layers,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Settings,
  SlidersHorizontal,
  Sparkles,
  SquareCode,
  type LucideIcon,
} from 'lucide-react';
import { IconButton } from '../ui/IconButton';
import {
  PANEL_LABELS,
  getKeymap,
  shortcutFor,
  subscribeHotkeys,
  type PanelId,
} from '../ui/hotkeys';

/** What the right-hand column shows: an inspector panel, an editor, or the code panel. */
export type RightView = PanelId | 'code';

const ICONS: Record<PanelId, LucideIcon> = {
  design: SlidersHorizontal,
  animate: Clapperboard,
  layers: Layers,
  setup: Settings,
  ai: Sparkles,
  theme: Palette,
  css: FileCode,
  html: SquareCode,
};

const DETAILS: Partial<Record<PanelId, string>> = {
  design: 'Position, size, style of the selection',
  animate: 'Build steps, SVG animation, transitions',
  layers: 'Stacking order and SVG layers',
  setup: 'Deck and slide options',
  ai: 'Change slides with Claude',
  theme: 'Design the deck theme',
  css: 'Edit theme/custom.css',
  html: "Edit the current slide's HTML",
};

const GROUPS: PanelId[][] = [
  ['design', 'animate', 'layers', 'setup', 'ai'],
  ['theme', 'css', 'html'],
];

interface Props {
  /** The view shown (or last shown, when collapsed). */
  view: RightView;
  collapsed: boolean;
  /** Template mode: the deck-wide Theme and Custom CSS entries are hidden. */
  templateMode: boolean;
  onSelect: (panel: PanelId) => void;
  onToggleCollapsed: () => void;
  children: ReactNode;
}

/** The right-hand column: the panel area plus the icon rail (Phase 9b). */
export function RightPanel(props: Props) {
  const keymap = useSyncExternalStore(subscribeHotkeys, getKeymap);
  const entries = GROUPS.map((g) =>
    g.filter((p) => !(props.templateMode && (p === 'theme' || p === 'css'))),
  );
  const flat = entries.flat();
  const selected = props.collapsed ? null : props.view;
  // Roving focus: the selected entry, else the first.
  const focusable = flat.includes(selected as PanelId) ? (selected as PanelId) : flat[0];
  const move = (from: PanelId, d: number) => {
    const i = flat.indexOf(from);
    const next = flat[(i + d + flat.length) % flat.length]!;
    props.onSelect(next);
    document.getElementById(`rail-tab-${next}`)?.focus();
  };
  return (
    <div className={`right-column${props.collapsed ? ' collapsed' : ''}`}>
      {!props.collapsed && (
        <div
          className="panel-area"
          id="right-panel"
          role="tabpanel"
          {...(props.view === 'code'
            ? { 'aria-label': 'Code block' }
            : { 'aria-labelledby': `rail-tab-${props.view}` })}
        >
          {props.children}
        </div>
      )}
      <nav className="rail" aria-label="Panels">
        <div role="tablist" aria-orientation="vertical" aria-label="Panels" className="rail-tabs">
          {entries.map((group, gi) => (
            <div key={gi} className="rail-group">
              {group.map((p) => {
                const Icon = ICONS[p];
                return (
                  <button
                    key={p}
                    type="button"
                    role="tab"
                    id={`rail-tab-${p}`}
                    aria-label={PANEL_LABELS[p]}
                    aria-selected={selected === p}
                    aria-controls={props.collapsed ? undefined : 'right-panel'}
                    tabIndex={focusable === p ? 0 : -1}
                    data-tip={PANEL_LABELS[p]}
                    data-tip-detail={DETAILS[p]}
                    data-shortcut={shortcutFor(`panel:${p}`, keymap)}
                    onClick={() => props.onSelect(p)}
                    onKeyDown={(e) => {
                      const d =
                        e.key === 'ArrowDown' || e.key === 'ArrowRight'
                          ? 1
                          : e.key === 'ArrowUp' || e.key === 'ArrowLeft'
                            ? -1
                            : 0;
                      if (!d) return;
                      e.preventDefault();
                      move(p, d);
                    }}
                  >
                    <Icon size={19} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <IconButton
          icon={props.collapsed ? PanelRightOpen : PanelRightClose}
          className="rail-hide"
          label={props.collapsed ? 'Show panel' : 'Hide panel'}
          onClick={props.onToggleCollapsed}
        />
      </nav>
    </div>
  );
}
