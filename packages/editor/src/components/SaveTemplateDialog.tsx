import { useState } from 'react';
import { api, ApiError } from '../api';
import type { DeckSession } from '../session/DeckSession';

interface Props {
  session: DeckSession;
  path: number[];
  defaultName: string;
  onClose: () => void;
  onSaved: (name: string) => void;
}

const LARGE_BYTES = 2 * 1024 * 1024;

type Step =
  | { kind: 'edit' }
  | { kind: 'busy' }
  | { kind: 'large'; html: string; bytes: number }
  | { kind: 'exists'; html: string };

/** "Save as template…": name + "turn text into placeholders"; images are embedded. */
export function SaveTemplateDialog({ session, path, defaultName, onClose, onSaved }: Props) {
  const [name, setName] = useState(defaultName);
  const [placeholders, setPlaceholders] = useState(true);
  const [step, setStep] = useState<Step>({ kind: 'edit' });
  const [error, setError] = useState<string | null>(null);

  const write = async (html: string, overwrite: boolean) => {
    setStep({ kind: 'busy' });
    try {
      await api.saveTemplate(name.trim(), html, overwrite);
      onSaved(name.trim());
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setStep({ kind: 'exists', html });
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
      setStep({ kind: 'edit' });
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setStep({ kind: 'busy' });
    try {
      const html = await session.templateFromSlide(path, { name: name.trim(), placeholders });
      const bytes = new Blob([html]).size;
      if (bytes > LARGE_BYTES) setStep({ kind: 'large', html, bytes });
      else await write(html, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep({ kind: 'edit' });
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="modal save-template"
        role="dialog"
        aria-modal="true"
        aria-label="Save as template"
        onSubmit={(e) => void save(e)}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2>Save as template</h2>
        <label className="field">
          <span>Name</span>
          <input
            autoFocus
            value={name}
            maxLength={80}
            onChange={(e) => {
              setName(e.target.value);
              setStep({ kind: 'edit' });
            }}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={placeholders}
            onChange={(e) => setPlaceholders(e.target.checked)}
          />
          Turn text into placeholders (the current text becomes the prompt)
        </label>
        <p className="muted small">
          Images are stored inside the template, so it works in any deck. Speaker notes are not
          included.
        </p>
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        {step.kind === 'large' && (
          <p className="warning small" role="alert">
            The template is {(step.bytes / 1024 / 1024).toFixed(1)} MB because of its images.{' '}
            <button type="button" onClick={() => void write(step.html, false)}>
              Save anyway
            </button>
          </p>
        )}
        {step.kind === 'exists' && (
          <p className="warning small" role="alert">
            A template with this name already exists.{' '}
            <button type="button" onClick={() => void write(step.html, true)}>
              Replace it
            </button>
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim() || step.kind === 'busy'}>
            {step.kind === 'busy' ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
