import { useState, type FormEvent } from 'react';
import type { DeckStatus } from '../api';
import type { DeckSession } from '../session/DeckSession';

export function CreateDeck({ session, status }: { session: DeckSession; status: DeckStatus }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await session.create(title);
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
