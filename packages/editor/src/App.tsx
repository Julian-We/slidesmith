import { useEffect, useState } from 'react';
import { api, type DeckStatus, type Health } from './api';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; health: Health; deck: DeckStatus };

/** Phase 0 placeholder: shows the deck folder status and a live preview of the sample deck. */
export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    Promise.all([api.health(), api.deck()])
      .then(([health, deck]) => setState({ kind: 'ready', health, deck }))
      .catch((err: unknown) => setState({ kind: 'error', message: String(err) }));
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <strong>slidesmith</strong>
        {state.kind === 'ready' && <span className="muted">v{state.health.version}</span>}
      </header>
      <main className="content">
        <section className="panel" aria-label="Deck folder">
          <h2>Deck folder</h2>
          {state.kind === 'loading' && <p className="muted">Loading…</p>}
          {state.kind === 'error' && (
            <p className="error">Cannot reach the server: {state.message}</p>
          )}
          {state.kind === 'ready' && (
            <dl>
              <dt>Folder</dt>
              <dd>
                <code>{state.deck.hostPath}</code>
              </dd>
              <dt>index.html</dt>
              <dd data-testid="has-index">
                {state.deck.hasIndex ? 'found' : 'not found (empty folder: new deck in Phase 1)'}
              </dd>
              <dt>Writable</dt>
              <dd>{state.deck.writable ? 'yes' : 'no'}</dd>
            </dl>
          )}
        </section>
        <section className="preview" aria-label="Preview">
          <iframe title="Sample deck preview" src="/sample/index.html" />
        </section>
      </main>
    </div>
  );
}
