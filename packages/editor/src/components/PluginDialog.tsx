import { useState } from 'react';
import type { DeckSession, SessionSnapshot } from '../session/DeckSession';

interface Props {
  session: DeckSession;
  snap: SessionSnapshot;
  /** What the user was about to do, e.g. "add a code block". */
  purpose: string;
  /** "svgAnim" enables only the SVG animation runtime; otherwise highlight, math and notes. */
  plugin?: string;
  /** Plugins are enabled (the action can go ahead). */
  onDone: () => void;
  onClose: () => void;
}

type Step = { kind: 'ask' } | { kind: 'busy' } | { kind: 'failed'; reason: string; manual: string };

/** "Enable code, math & speaker notes for this deck?" (copies lib/ files, edits the init script). */
export function PluginDialog({ session, snap, purpose, plugin, onDone, onClose }: Props) {
  const [step, setStep] = useState<Step>({ kind: 'ask' });
  const external = snap.revealStatus === 'external';
  const svg = plugin === 'svgAnim';
  const title = svg ? 'Enable SVG animation' : 'Enable code, math & speaker notes';

  const enable = async () => {
    setStep({ kind: 'busy' });
    try {
      if (external) await session.adoptBundledReveal();
      const failure = await session.enablePlugins(svg ? ['svgAnim'] : undefined);
      if (failure) setStep({ kind: 'failed', ...failure });
      else onDone();
    } catch (err) {
      setStep({
        kind: 'failed',
        reason: err instanceof Error ? err.message : String(err),
        manual: '',
      });
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="modal plugin-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2>{title}?</h2>
        {step.kind !== 'failed' ? (
          <>
            <p>
              {svg ? (
                <>
                  To {purpose}, this deck needs slidesmith’s small SVG animation plugin (
                  <code>svg-anim</code>), so the animations also play when the deck is opened
                  without slidesmith.
                </>
              ) : (
                <>
                  To {purpose}, this deck needs reveal.js’s highlight, math (KaTeX) and notes
                  plugins.
                </>
              )}{' '}
              slidesmith copies {svg ? 'it' : 'them'} into <code>lib/</code> and adds{' '}
              {svg ? 'it' : 'them'} to the deck’s <code>Reveal.initialize</code> script. Nothing
              else in the file changes, and you can undo it.
            </p>
            {external && (
              <p className="warning small">
                The deck loads reveal.js from elsewhere; it will be switched to the bundled copy in{' '}
                <code>lib/reveal/</code> first, so everything works offline.
              </p>
            )}
            <div className="modal-actions">
              <button type="button" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                autoFocus
                disabled={step.kind === 'busy'}
                onClick={() => void enable()}
              >
                {step.kind === 'busy' ? 'Enabling…' : 'Enable'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="error small" role="alert">
              slidesmith can’t change this deck’s script automatically: {step.reason}
            </p>
            {step.manual && (
              <>
                <p className="small">
                  Add these lines to <code>index.html</code> in a text editor:
                </p>
                <pre className="manual-snippet" data-testid="manual-snippet">
                  {step.manual}
                </pre>
                <button
                  type="button"
                  className="small"
                  onClick={() => void navigator.clipboard?.writeText(step.manual)}
                >
                  Copy
                </button>
              </>
            )}
            <div className="modal-actions">
              <button type="button" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
