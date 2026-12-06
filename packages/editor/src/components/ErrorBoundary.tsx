import { Component, type ReactNode } from 'react';
import type { DeckSession } from '../session/DeckSession';
import { downloadBlob } from '../export/run-export';

interface Props {
  session: DeckSession;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * A crash in the editor UI shows this instead of a blank page. The deck model lives outside React
 * and is unaffected, so the pending save is attempted first; unsaved changes can be downloaded.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown) {
    console.error('slidesmith editor crashed:', error);
    void this.props.session.saveNow().finally(() => this.forceUpdate());
  }

  private reload = async () => {
    await this.props.session.saveNow().catch(() => {});
    location.reload();
  };

  private download = () => {
    const html = this.props.session.currentHtml();
    if (html) downloadBlob(new Blob([html], { type: 'text/html' }), 'index.html');
  };

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const unsaved = this.props.session.hasUnsavedChanges;
    return (
      <div className="center-screen">
        <div className="card crash-card" role="alert">
          <h1>Something went wrong</h1>
          <p className="muted">
            The editor ran into an error it can&apos;t recover from.{' '}
            {unsaved
              ? 'Your latest changes could not be saved yet: download them before reloading, to be safe.'
              : 'Your deck is saved.'}
          </p>
          <pre className="crash-detail">{error.message}</pre>
          <div className="modal-actions">
            {unsaved && (
              <button type="button" onClick={this.download}>
                Download unsaved index.html
              </button>
            )}
            <button type="button" className="primary" onClick={() => void this.reload()}>
              Reload editor
            </button>
          </div>
        </div>
      </div>
    );
  }
}
