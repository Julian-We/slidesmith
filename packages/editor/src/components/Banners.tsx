import { useState } from 'react';
import type { PreviewState } from '../preview/PreviewController';
import type { DeckSession, SessionSnapshot } from '../session/DeckSession';
import { downloadBlob } from '../export/run-export';
import { LibBanner } from './LibUpdate';

function keepKey(hostPath: string) {
  return `slidesmith:keep-external-reveal:${hostPath}`;
}

function readKeep(hostPath: string): boolean {
  try {
    return localStorage.getItem(keepKey(hostPath)) === '1';
  } catch {
    return false;
  }
}

interface Props {
  session: DeckSession;
  snap: SessionSnapshot;
  preview: PreviewState;
  uploadError?: string | null;
  onDismissUploadError?: () => void;
  /** Open the lib/ update dialog. */
  onOpenLibUpdate?: () => void;
}

export function Banners({
  session,
  snap,
  preview,
  uploadError,
  onDismissUploadError,
  onOpenLibUpdate,
}: Props) {
  const hostPath = snap.deckStatus?.hostPath ?? '';
  const [keepExternal, setKeepExternal] = useState(() => readKeep(hostPath));
  const [skipped, setSkipped] = useState<string[]>([]);
  const [adoptError, setAdoptError] = useState<string | null>(null);

  const keep = () => {
    try {
      localStorage.setItem(keepKey(hostPath), '1');
    } catch {
      // not persisted; the banner stays hidden for this session only
    }
    setKeepExternal(true);
  };

  const adopt = async () => {
    setAdoptError(null);
    try {
      setSkipped(await session.adoptBundledReveal());
    } catch (err) {
      setAdoptError(err instanceof Error ? err.message : String(err));
    }
  };

  const downloadUnsaved = () => {
    const html = session.currentHtml();
    if (html) downloadBlob(new Blob([html], { type: 'text/html' }), 'index.html');
  };

  return (
    <div className="banners">
      {snap.connection === 'lost' && (
        <div className="banner error" role="alert" data-testid="connection-banner">
          <span>
            <strong>slidesmith has stopped</strong> (its terminal was closed or Ctrl+C was pressed),
            so nothing can be saved and editing is paused.{' '}
            {snap.hasUnsavedChanges && <strong>Your latest changes are not saved. </strong>}
            {snap.otherDeckAtAddress
              ? `Another deck (${snap.otherDeckAtAddress}) is now open at this address, so this tab won't save there. `
              : 'Run slidesmith again for this folder: it opens in a new tab. '}
            This tab reconnects if slidesmith comes back at the same address.
          </span>
          {snap.hasUnsavedChanges && (
            <button type="button" onClick={downloadUnsaved}>
              Download unsaved index.html
            </button>
          )}
        </div>
      )}
      {snap.readOnly && (
        <div className="banner warn" role="status">
          The deck folder is read-only. You can look at the deck, but editing is disabled.
        </div>
      )}
      {snap.saveState === 'conflict' && (
        <div className="banner error" role="alert" data-testid="conflict-banner">
          <span>
            <code>index.html</code> was changed outside slidesmith.{' '}
            {snap.hasUnsavedChanges
              ? 'Your latest changes are not saved.'
              : 'Reload to see the changes, or keep the version shown here.'}
          </span>
          <button type="button" onClick={() => void session.resolveConflict('reload')}>
            Reload from disk
          </button>
          <button type="button" onClick={() => void session.resolveConflict('overwrite')}>
            Overwrite with my version
          </button>
        </div>
      )}
      {snap.saveState === 'error' && (
        <div className="banner error" role="alert">
          <span>Saving failed: {snap.saveError}</span>
          <button type="button" onClick={() => void session.saveNow()}>
            Retry
          </button>
        </div>
      )}
      {snap.revealStatus === 'external' && !keepExternal && !snap.readOnly && !snap.template && (
        <div className="banner info" role="status" data-testid="reveal-banner">
          <span>
            This deck loads reveal.js from outside the deck folder (for example a CDN), so it may
            not work offline. Use slidesmith&apos;s bundled reveal.js {snap.health?.reveal ?? ''}{' '}
            instead? It is copied into <code>lib/</code> and only the reveal.js tags change.
          </span>
          <button type="button" className="primary" onClick={() => void adopt()}>
            Use bundled reveal.js
          </button>
          <button type="button" onClick={keep}>
            Keep as is
          </button>
        </div>
      )}
      {snap.connection === 'ok' && !snap.template && (
        <LibBanner
          key={hostPath}
          status={snap.libStatus}
          hostPath={hostPath}
          readOnly={snap.readOnly}
          onOpen={() => onOpenLibUpdate?.()}
        />
      )}
      {snap.libError && (
        <div className="banner error" role="alert" data-testid="lib-error">
          <span>{snap.libError}</span>
          <button type="button" onClick={() => session.dismissLibError()}>
            Dismiss
          </button>
        </div>
      )}
      {adoptError && (
        <div className="banner error" role="alert">
          Could not switch to the bundled reveal.js: {adoptError}
        </div>
      )}
      {skipped.length > 0 && (
        <div className="banner info" role="status">
          <span>
            Switched to the bundled reveal.js. These files have no bundled equivalent and were kept:{' '}
            {skipped.join(', ')}
          </span>
          <button type="button" onClick={() => setSkipped([])}>
            OK
          </button>
        </div>
      )}
      {uploadError && (
        <div className="banner error" role="alert">
          <span>Could not add the image: {uploadError}</span>
          <button type="button" onClick={onDismissUploadError}>
            OK
          </button>
        </div>
      )}
      {preview.kind === 'error' && (
        <div className="banner error" role="alert">
          Preview unavailable: {preview.message} You can still edit the slide HTML.
        </div>
      )}
    </div>
  );
}
