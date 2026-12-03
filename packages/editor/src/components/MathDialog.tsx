import { useEffect, useState } from 'react';
import { loadKatex, type Katex } from '../katex';

interface Props {
  title: string;
  initial: string;
  onSave: (latex: string) => void;
  onClose: () => void;
}

/** Edit a display equation (LaTeX) with a live KaTeX preview. */
export function MathDialog({ title, initial, onSave, onClose }: Props) {
  const [latex, setLatex] = useState(initial);
  const [katex, setKatex] = useState<Katex | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    loadKatex().then(setKatex, (err: unknown) => setLoadError(String(err)));
  }, []);

  let rendered = '';
  let error: string | null = null;
  if (katex && latex.trim()) {
    try {
      rendered = katex.renderToString(latex, { displayMode: true, throwOnError: true });
    } catch (err) {
      error = err instanceof Error ? err.message.replace(/^KaTeX parse error: /, '') : String(err);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal math-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          if (latex.trim()) onSave(latex);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && latex.trim()) onSave(latex);
        }}
      >
        <h2>{title}</h2>
        <label className="field">
          <span>LaTeX</span>
          <textarea
            autoFocus
            rows={4}
            spellCheck={false}
            value={latex}
            onChange={(e) => setLatex(e.target.value)}
            placeholder="E = mc^2"
          />
        </label>
        <div className="math-preview" data-testid="math-preview" aria-live="polite">
          {loadError ? (
            <span className="error small">{loadError}</span>
          ) : error ? (
            <span className="error small">{error}</span>
          ) : (
            <span dangerouslySetInnerHTML={{ __html: rendered }} />
          )}
        </div>
        <p className="muted small">
          Inline math works in any text box too: type <code>$x^2$</code>. For a literal dollar sign,
          type <code>\$</code>.
        </p>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!latex.trim()}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
