import { X } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import type { AiKind, AiSession, AiState } from '../../session/AiSession';

/** "Asking Claude…" with Cancel, or the last error of this kind of request. */
export function AiProgress({ ai, state, kind }: { ai: AiSession; state: AiState; kind: AiKind }) {
  return (
    <>
      {state.running?.kind === kind && (
        <div className="ai-running" role="status">
          <span className="ai-spinner" aria-hidden="true" />
          <span>{state.running.label}</span>
          <button type="button" onClick={() => ai.cancel()}>
            Cancel
          </button>
        </div>
      )}
      {state.error?.kind === kind && (
        <div className="ai-error" role="alert">
          <span>{state.error.message}</span>
          <IconButton
            icon={X}
            className="icon"
            label="Dismiss"
            detail="Dismiss"
            onClick={() => ai.dismissError()}
          />
        </div>
      )}
    </>
  );
}

/** Setup steps when no token reached the container. */
export function AiSetup() {
  return (
    <div className="ai-setup" data-testid="ai-setup">
      <p className="small">
        <strong>AI features are not set up.</strong> They use your Claude subscription (Pro or Max)
        through a token:
      </p>
      <ol className="small">
        <li>
          On your computer, run <code>claude setup-token</code> and copy the token.
        </li>
        <li>
          Save it in <code>~/.config/slidesmith/token</code>.
        </li>
        <li>Quit slidesmith (Ctrl+C) and start it again.</li>
      </ol>
      <p className="muted small">The token is never written to your deck.</p>
    </div>
  );
}
