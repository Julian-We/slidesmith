import { useCallback, useEffect, useRef, useState } from 'react';
import { css } from '@codemirror/lang-css';
import { Transaction } from '@codemirror/state';
import { EditorView, basicSetup } from 'codemirror';
import { appearanceTheme } from '../ui/codemirror-theme';
import { api, ApiError } from '../api';

interface Props {
  readOnly: boolean;
  /** False when index.html doesn't load theme/custom.css. */
  hasLink: boolean;
  onAddLink: () => void;
  /** The file was written: reload it in the preview. */
  onSaved: () => void;
  onClose: () => void;
}

type Status = 'loading' | 'saved' | 'dirty' | 'saving' | 'conflict' | 'error';

const SAVE_DELAY_MS = 1000;
const STATUS_LABELS: Record<Status, string> = {
  loading: 'Loading…',
  saved: 'Saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  conflict: 'Not saved (conflict)',
  error: 'Save failed',
};

/** Side panel: edit `theme/custom.css` with live preview (autosave after 1 s idle). */
export default function CssEditor({ readOnly, hasLink, onAddLink, onSaved, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const version = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [exists, setExists] = useState(true);
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  const save = useCallback(async (force = false) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const text = view.current?.state.doc.toString();
    if (text === undefined) return;
    setStatus('saving');
    try {
      const res = await api.saveCustomCss(text, version.current, force);
      version.current = res.version;
      setExists(true);
      setStatus('saved');
      setError(null);
      onSavedRef.current();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setStatus('conflict');
      } else {
        setStatus('error');
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }, []);

  /** Show a file read from disk (first load, or "Reload from disk"). */
  const apply = useCallback(
    (res: { css: string | null; version: string | null }) => {
      version.current = res.version;
      setExists(res.css !== null);
      const doc = res.css ?? '';
      if (view.current) {
        view.current.dispatch({
          changes: { from: 0, to: view.current.state.doc.length, insert: doc },
        });
      } else {
        view.current = new EditorView({
          doc,
          parent: host.current!,
          extensions: [
            basicSetup,
            appearanceTheme(),
            css(),
            EditorView.lineWrapping,
            EditorView.editable.of(!readOnly),
            EditorView.updateListener.of((u) => {
              // Only user edits (typing, paste, undo…) schedule a save, not reloading the file.
              if (!u.docChanged || !u.transactions.some((t) => t.annotation(Transaction.userEvent)))
                return;
              setStatus((s) => (s === 'conflict' ? s : 'dirty'));
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
            }),
          ],
        });
      }
      setStatus('saved');
    },
    [readOnly, save],
  );

  const fail = (err: unknown) => {
    setStatus('error');
    setError(err instanceof Error ? err.message : String(err));
  };

  useEffect(() => {
    api.customCss().then(apply, fail);
    return () => {
      // Flush a pending save when the panel closes.
      if (timer.current) void save();
      view.current?.destroy();
      view.current = null;
    };
  }, [apply, save]);

  return (
    <aside className="html-panel css-panel" aria-label="Custom CSS">
      <div className="html-panel-head">
        <strong>theme/custom.css</strong>
        <span className={`save-state ${status}`} data-testid="css-save-state">
          {STATUS_LABELS[status]}
        </span>
        <div className="spacer" />
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="muted small">
        Styles for this deck, on top of the theme. Changes are saved automatically and show up in
        the preview.{!exists && ' The file will be created when you start typing.'}
      </p>
      {!hasLink && (
        <p className="warning small" role="alert">
          This deck doesn’t load <code>theme/custom.css</code>.{' '}
          <button type="button" onClick={onAddLink} disabled={readOnly}>
            Add to deck
          </button>
        </p>
      )}
      {status === 'conflict' && (
        <p className="warning small" role="alert">
          <code>theme/custom.css</code> was changed outside slidesmith.{' '}
          <button type="button" onClick={() => void api.customCss().then(apply, fail)}>
            Reload from disk
          </button>{' '}
          <button type="button" onClick={() => void save(true)}>
            Overwrite with mine
          </button>
        </p>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="cm-host" ref={host} data-testid="css-editor" />
    </aside>
  );
}
