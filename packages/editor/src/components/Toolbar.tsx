import { useRef } from 'react';
import type { SaveState, SessionSnapshot } from '../session/DeckSession';

const SAVE_LABELS: Record<SaveState, string> = {
  saved: 'Saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  error: 'Save failed',
  conflict: 'Not saved (conflict)',
};

const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml';

interface Props {
  snap: SessionSnapshot;
  htmlOpen: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onTextBox: () => void;
  onImages: (files: File[]) => void;
  onToggleHtml: () => void;
  onPresent: () => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

export function Toolbar(props: Props) {
  const { snap, htmlOpen } = props;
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
        accept={IMAGE_TYPES}
        multiple
        hidden
        data-testid="image-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) props.onImages(files);
        }}
      />
      <span className="divider" />
      <button type="button" onClick={props.onToggleHtml} aria-pressed={htmlOpen}>
        Edit HTML
      </button>
      <button type="button" className="primary" onClick={props.onPresent}>
        Present
      </button>
    </header>
  );
}
