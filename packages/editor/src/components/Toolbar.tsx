import { useRef } from 'react';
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
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

export function Toolbar(props: Props) {
  const { snap, panel } = props;
  /** Template mode: deck-wide things (theme, CSS, export, present) are the deck's, not here. */
  const tm = snap.template !== null;
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <header className="topbar">
      <strong className="brand">slidesmith</strong>
      <span className="deck-title" title={snap.deckStatus?.hostPath}>
        {snap.title || 'Untitled'}
      </span>
      <span className={`save-state ${snap.saveState}`} data-testid="save-state" aria-live="polite">
        {SAVE_LABELS[snap.saveState]}
      </span>
      <div className="spacer" />
      <button
        type="button"
        onClick={props.onUndo}
        disabled={!snap.canUndo}
        title={`Undo (${mod}Z)`}
      >
        Undo
      </button>
      <button
        type="button"
        onClick={props.onRedo}
        disabled={!snap.canRedo}
        title={`Redo (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})`}
      >
        Redo
      </button>
      <span className="divider" />
      <button type="button" onClick={props.onTextBox} disabled={snap.readOnly}>
        Text box
      </button>
      <ShapeMenu
        disabled={snap.readOnly}
        active={props.shapeTool}
        onTool={props.onShape}
        onCancel={props.onCancelShape}
      />
      <button
        type="button"
        onClick={() => fileInput.current?.click()}
        disabled={snap.readOnly}
        title="Add images (or drop / paste them onto the slide)"
      >
        Image
      </button>
      <input
        ref={fileInput}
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
        <button
          type="button"
          onClick={props.onImagePlaceholder}
          disabled={snap.readOnly}
          title="An empty picture box: double-click it in a slide made from this template to add a picture"
        >
          Image placeholder
        </button>
      )}
      <button
        type="button"
        onClick={props.onCode}
        disabled={snap.readOnly}
        title="Add a code block (syntax highlighted)"
      >
        Code
      </button>
      <button
        type="button"
        onClick={props.onMath}
        disabled={snap.readOnly}
        title="Add an equation (LaTeX). Inline math: type $x^2$ in any text."
      >
        Math
      </button>
      <span className="divider" />
      {!tm && (
        <>
          <label className="theme-field" title="reveal.js theme (undoable)">
            <span>Theme</span>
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
          <button
            type="button"
            onClick={() => props.onTogglePanel('theme')}
            aria-pressed={panel === 'theme'}
            title="Design the theme: colours, fonts, text sizes, background"
          >
            Design…
          </button>
          <button
            type="button"
            onClick={() => props.onTogglePanel('css')}
            aria-pressed={panel === 'css'}
          >
            Custom CSS
          </button>
        </>
      )}
      <span className="divider" />
      <button
        type="button"
        onClick={() => props.onTogglePanel('html')}
        aria-pressed={panel === 'html'}
      >
        Edit HTML
      </button>
      <button
        type="button"
        onClick={props.onToggleInspector}
        aria-pressed={props.inspectorOpen && !panel}
        title="Design, animation, layers and deck setup (right sidebar)"
      >
        Inspector
      </button>
      {!tm && (
        <>
          <ExportMenu onExport={props.onExport} />
          <button
            type="button"
            className="primary"
            onClick={props.onPresent}
            title={
              snap.plugins.notes
                ? 'Present from this slide (press S for the speaker view)'
                : 'Present from this slide'
            }
          >
            Present
          </button>
        </>
      )}
    </header>
  );
}
