import { useState } from 'react';
import type { DeckSession, TemplateEditState } from '../session/DeckSession';

interface Props {
  session: DeckSession;
  template: TemplateEditState;
  readOnly: boolean;
  /** Called before leaving (commit a text edit in progress). */
  onBeforeDone: () => void;
}

/** Template mode: the template's name (renames the file) and Done (back to the deck). */
export function TemplateBar({ session, template, readOnly, onBeforeDone }: Props) {
  const [name, setName] = useState(template.name);
  const [prev, setPrev] = useState(template.name);
  if (template.name !== prev) {
    setPrev(template.name);
    setName(template.name);
  }
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rename = async () => {
    const next = name.trim();
    if (!next || next === template.name) {
      setName(template.name);
      return;
    }
    setBusy(true);
    try {
      const result = await session.renameTemplate(next);
      if (result === 'exists') setMessage('A template with that name exists.');
      else setMessage(null);
    } catch (err) {
      setMessage(`Could not rename: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const done = async () => {
    onBeforeDone();
    setBusy(true);
    try {
      await session.exitTemplate();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="template-bar" role="region" aria-label="Template mode">
      <strong>Editing template</strong>
      <label className="template-name">
        <span className="sr-only">Template name</span>
        <input
          aria-label="Template name"
          value={name}
          maxLength={80}
          disabled={readOnly || busy}
          onChange={(e) => {
            setName(e.target.value);
            setMessage(null);
          }}
          onBlur={() => void rename()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void rename();
            if (e.key === 'Escape') setName(template.name);
          }}
        />
      </label>
      {message && (
        <span className="error small" role="alert">
          {message}
        </span>
      )}
      <span className="muted small">
        Saved to your templates automatically. The deck isn’t changed.
      </span>
      <div className="spacer" />
      <button type="button" className="primary" disabled={busy} onClick={() => void done()}>
        Done
      </button>
    </div>
  );
}
