import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getKeymap, shortcutFor, subscribeHotkeys } from '../ui/hotkeys';
import {
  Check,
  ChevronDown,
  CodeXml,
  FileCode,
  Image as ImageIcon,
  ImagePlus,
  Keyboard,
  Monitor,
  Moon,
  PanelRight,
  Palette,
  Play,
  Redo2,
  Sigma,
  SquareCode,
  Sun,
  Type,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { IconButton } from '../ui/IconButton';
import {
  getAppearance,
  onAppearanceChange,
  setAppearance,
  type Appearance,
} from '../ui/appearance';
import { REVEAL_THEMES } from '@slidesmith/deck-core';
import type { SaveState, SessionSnapshot } from '../session/DeckSession';
import { ShapeMenu, type ShapeTool } from './ShapeMenu';
import { IMAGE_ACCEPT } from '../image-import';
import { ExportMenu } from './ExportDialog';
import type { ExportKind } from '../export/run-export';

const SAVE_LABELS: Record<SaveState, string> = {
  saved: 'Saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  error: 'Save failed',
  conflict: 'Not saved (conflict)',
};

export type Panel = 'html' | 'css' | 'code' | 'theme';

interface Props {
  snap: SessionSnapshot;
  panel: Panel | null;
  onTogglePanel: (panel: Panel) => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onTheme: (name: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onTextBox: () => void;
  onImages: (files: File[]) => void;
  onCode: () => void;
  onMath: () => void;
  shapeTool: ShapeTool | null;
  onShape: (tool: ShapeTool) => void;
  onCancelShape: () => void;
  onPresent: () => void;
  onExport: (kind: ExportKind) => void;
  /** Template mode only. */
  onImagePlaceholder: () => void;
  /** Receives the image file input (the Image hotkey clicks it too). */
  registerImageInput: (el: HTMLInputElement | null) => void;
  shapeMenuOpen: boolean;
  onShapeMenuOpen: (open: boolean) => void;
  onOpenShortcuts: () => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

export function Toolbar(props: Props) {
  const { snap, panel } = props;
  /** Template mode: deck-wide things (theme, CSS, export, present) are the deck's, not here. */
  const tm = snap.template !== null;
  const fileInput = useRef<HTMLInputElement>(null);
  const keymap = useSyncExternalStore(subscribeHotkeys, getKeymap);
  const key = (id: string) => shortcutFor(id, keymap);
  const shown = (p: Panel) => props.inspectorOpen && panel === p;
  return (
    <header className="topbar">
      <AppMenu onOpenShortcuts={props.onOpenShortcuts} />
      <span className="deck-title" title={snap.deckStatus?.hostPath}>
        {snap.title || 'Untitled'}
      </span>
      <span className={`save-state ${snap.saveState}`} data-testid="save-state" aria-live="polite">
        {SAVE_LABELS[snap.saveState]}
      </span>
      <div className="spacer" />
      <IconButton
        icon={Undo2}
        label="Undo"
        shortcut={`${mod}Z`}
        onClick={props.onUndo}
        disabled={!snap.canUndo}
      />
      <IconButton
        icon={Redo2}
        label="Redo"
        shortcut={isMac ? '⇧⌘Z' : 'Ctrl+Y'}
        onClick={props.onRedo}
        disabled={!snap.canRedo}
      />
      <span className="divider" />
      <IconButton
        icon={Type}
        label="Text box"
        detail="Add a text box"
        shortcut={key('insert:text')}
        onClick={props.onTextBox}
        disabled={snap.readOnly}
      />
      <ShapeMenu
        open={props.shapeMenuOpen}
        onOpenChange={props.onShapeMenuOpen}
        keymap={keymap}
        disabled={snap.readOnly}
        active={props.shapeTool}
        onTool={props.onShape}
        onCancel={props.onCancelShape}
      />
      <IconButton
        icon={ImageIcon}
        label="Image"
        detail="Add images (or drop / paste them onto the slide)"
        shortcut={key('insert:image')}
        onClick={() => fileInput.current?.click()}
        disabled={snap.readOnly}
      />
      <input
        ref={(el) => {
          fileInput.current = el;
          props.registerImageInput(el);
        }}
        type="file"
        accept={IMAGE_ACCEPT}
        multiple
        hidden
        data-testid="image-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) props.onImages(files);
        }}
      />
      {tm && (
        <IconButton
          icon={ImagePlus}
          label="Image placeholder"
          shortcut={key('insert:image-placeholder')}
          detail="An empty picture box: double-click it in a slide made from this template to add a picture"
          onClick={props.onImagePlaceholder}
          disabled={snap.readOnly}
        />
      )}
      <IconButton
        icon={CodeXml}
        label="Code"
        detail="Add a code block (syntax highlighted)"
        shortcut={key('insert:code')}
        onClick={props.onCode}
        disabled={snap.readOnly}
      />
      <IconButton
        icon={Sigma}
        label="Math"
        detail="Add an equation (LaTeX). Inline math: type $x^2$ in any text."
        shortcut={key('insert:math')}
        onClick={props.onMath}
        disabled={snap.readOnly}
      />
      <span className="divider" />
      {!tm && (
        <>
          <label className="theme-field" title="reveal.js theme (undoable)">
            <span className="sr-only">Theme</span>
            <select
              value={snap.theme ?? ''}
              disabled={snap.readOnly}
              onChange={(e) => e.target.value && props.onTheme(e.target.value)}
            >
              {snap.theme === null && (
                <option value="" disabled>
                  (other)
                </option>
              )}
              {REVEAL_THEMES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <IconButton
            icon={Palette}
            label="Design…"
            detail="Design the theme: colours, fonts, text sizes, background"
            shortcut={key('panel:theme')}
            onClick={() => props.onTogglePanel('theme')}
            aria-pressed={shown('theme')}
          />
          <IconButton
            icon={FileCode}
            label="Custom CSS"
            detail="Edit theme/custom.css"
            shortcut={key('panel:css')}
            onClick={() => props.onTogglePanel('css')}
            aria-pressed={shown('css')}
          />
          <span className="divider" />
        </>
      )}
      <IconButton
        icon={SquareCode}
        label="Edit HTML"
        detail="Edit this slide's HTML"
        shortcut={key('panel:html')}
        onClick={() => props.onTogglePanel('html')}
        aria-pressed={shown('html')}
      />
      <IconButton
        icon={PanelRight}
        label="Inspector"
        detail="Design, animation, layers and deck setup (right sidebar)"
        onClick={props.onToggleInspector}
        aria-pressed={props.inspectorOpen && !panel}
      />
      {!tm && (
        <>
          <ExportMenu onExport={props.onExport} />
          <IconButton
            icon={Play}
            label="Present"
            showLabel
            className="primary present"
            detail={
              snap.plugins.notes
                ? 'Present from this slide (press S for the speaker view)'
                : 'Present from this slide'
            }
            onClick={props.onPresent}
          />
        </>
      )}
    </header>
  );
}

const APPEARANCES: { value: Appearance; label: string; icon: LucideIcon }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

/** The "slidesmith" name opens the app menu: appearance (later also keyboard shortcuts). */
function AppMenu({ onOpenShortcuts }: { onOpenShortcuts: () => void }) {
  const [open, setOpen] = useState(false);
  const appearance = useSyncExternalStore(onAppearanceChange, getAppearance);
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
  return (
    <div className="menu-anchor" ref={root}>
      <button
        type="button"
        className="brand"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        slidesmith
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <div className="menu app-menu" role="menu" aria-label="slidesmith">
          <div role="group" aria-labelledby="app-menu-appearance">
            <h4 id="app-menu-appearance">Appearance</h4>
            {APPEARANCES.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={appearance === value}
                onClick={() => {
                  setAppearance(value);
                  setOpen(false);
                }}
              >
                <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{label}</span>
                {appearance === value && (
                  <Check size={14} strokeWidth={2} aria-hidden="true" className="check" />
                )}
              </button>
            ))}
          </div>
          <div className="menu-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenShortcuts();
            }}
          >
            <Keyboard size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>Keyboard shortcuts…</span>
          </button>
        </div>
      )}
    </div>
  );
}
