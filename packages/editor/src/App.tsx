import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { CreateDeck } from './components/CreateDeck';
import { Editor } from './components/Editor';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DeckSession } from './session/DeckSession';

const session = new DeckSession(api);

export function App() {
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);

  useEffect(() => {
    void session.load();
    const stopWatching = session.watchConnection();
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!session.hasUnsavedChanges) return;
      void session.saveNow();
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      stopWatching();
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  useEffect(() => {
    document.title = snap.title ? `${snap.title} · slidesmith` : 'slidesmith';
  }, [snap.title]);

  switch (snap.screen) {
    case 'loading':
      return <Message title="Loading…" />;
    case 'error':
      return (
        <Message title="Cannot reach the slidesmith server" detail={snap.error ?? undefined} />
      );
    case 'create':
      return <CreateDeck session={session} status={snap.deckStatus!} />;
    case 'not-reveal':
      return (
        <Message
          title="This folder's index.html is not a reveal.js presentation"
          detail={`${snap.deckStatus?.hostPath ?? ''}/index.html has no <div class="reveal"><div class="slides">. slidesmith leaves it untouched.`}
        />
      );
    case 'ready':
      return (
        <ErrorBoundary session={session}>
          <Editor session={session} snap={snap} />
          <CrashForTest />
        </ErrorBoundary>
      );
  }
}

function Message({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="center-screen">
      <div className="card">
        <h1>{title}</h1>
        {detail && <p className="muted">{detail}</p>}
      </div>
    </div>
  );
}

/** `?ss-debug=crash` throws during rendering, to check the error screen (tests, manual checks). */
function CrashForTest() {
  if (new URLSearchParams(location.search).get('ss-debug') === 'crash') {
    throw new Error('Test crash (?ss-debug=crash)');
  }
  return null;
}
