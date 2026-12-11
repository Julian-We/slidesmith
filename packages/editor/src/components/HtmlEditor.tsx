import { useEffect, useRef, useState } from 'react';
import { html } from '@codemirror/lang-html';
import { EditorView, basicSetup } from 'codemirror';
import { appearanceTheme } from '../ui/codemirror-theme';

interface Props {
  label: string;
  initial: string;
  readOnly: boolean;
  /** Returns an error message, or null when the change was applied. */
  onApply: (html: string) => string | null;
  /** Reformat the editor text (one element per line); the change reaches the deck on Apply. */
  onFormat: (html: string) => string;
  onClose: () => void;
}

/** Per-slide HTML source editor (CodeMirror 6), loaded on demand. */
export default function HtmlEditor({
  label,
  initial,
  readOnly,
  onApply,
  onFormat,
  onClose,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    view.current = new EditorView({
      doc: initial,
      parent: host.current!,
      extensions: [
        basicSetup,
        appearanceTheme(),
        html(),
        EditorView.lineWrapping,
        EditorView.editable.of(!readOnly),
      ],
    });
    return () => view.current?.destroy();
  }, [initial, readOnly]);

  const apply = () => {
    const text = view.current?.state.doc.toString() ?? '';
    setError(onApply(text));
  };

  const format = () => {
    const v = view.current;
    if (!v) return;
    const text = v.state.doc.toString();
    const next = onFormat(text);
    if (next !== text) v.dispatch({ changes: { from: 0, to: text.length, insert: next } });
  };

  return (
    <aside className="html-panel" aria-label="Slide HTML">
      <div className="html-panel-head">
        <strong>{label} HTML</strong>
        <div className="spacer" />
        <button
          type="button"
          onClick={format}
          disabled={readOnly}
          title="One element per line (text inside paragraphs and code stays as it is)"
        >
          Format
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
        <button type="button" className="primary" onClick={apply} disabled={readOnly}>
          Apply
        </button>
      </div>
      <p className="muted small">
        One or more <code>&lt;section&gt;</code> elements. Extra sections are added as new slides
        after this one. Apply is undoable.
      </p>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="cm-host" ref={host} data-testid="html-editor" />
    </aside>
  );
}
