import { useState, type FormEvent } from 'react';
import { SLIDE_SIZE_PRESETS } from '@slidesmith/deck-core';
import type { DeckStatus } from '../api';
import type { DeckSession } from '../session/DeckSession';

export function CreateDeck({ session, status }: { session: DeckSession; status: DeckStatus }) {
  const [title, setTitle] = useState('');
  const [sizeId, setSizeId] = useState<string>(SLIDE_SIZE_PRESETS[0].id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const p = SLIDE_SIZE_PRESETS.find((s) => s.id === sizeId) ?? SLIDE_SIZE_PRESETS[0];
      await session.create(title, { width: p.width, height: p.height });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="center-screen">
      <form className="card" onSubmit={submit} aria-label="Create a new deck">
        <h1>Create a new deck</h1>
        <p className="muted">
          in <code>{status.hostPath}</code>
        </p>
        {!status.isEmpty && (
          <p className="notice" role="note">
            This folder already contains files. slidesmith adds <code>index.html</code>,{' '}
            <code>lib/</code>, <code>assets/</code> and <code>theme/</code> and does not change
            existing files.
          </p>
        )}
        {!status.writable && (
          <p className="error" role="alert">
            The folder is read-only, so a deck cannot be created here.
          </p>
        )}
        <label className="field">
          <span>Title</span>
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Presentation title"
            maxLength={500}
          />
        </label>
        <label className="field">
          <span>Slide size</span>
          <select value={sizeId} onChange={(e) => setSizeId(e.target.value)}>
            {SLIDE_SIZE_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} ({p.width}×{p.height})
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">Can be changed later in Setup, also to a custom size.</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" type="submit" disabled={busy || !status.writable}>
          {busy ? 'Creating…' : 'Create deck'}
        </button>
      </form>
    </div>
  );
}
