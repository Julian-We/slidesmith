import { Sparkles } from 'lucide-react';
import { Play, Square } from 'lucide-react';
import { IconButton } from '../ui/IconButton';
import { useState } from 'react';
import { originalSvgId, slidePath } from '@slidesmith/deck-core';
import { LOOP_LABELS, TRIGGER_LABELS, TYPE_LABELS } from './inspector/SvgAnimPanel';
import { AiProgress } from './ai/AiStatus';
import { useAi } from './ai/context';

interface Props {
  onPlay: () => void;
  playing: boolean;
  onStop: () => void;
}

/** Bar above the canvas while an AI slide or animation suggestion is shown. */
export function SuggestionBar({ onPlay, playing, onStop }: Props) {
  const ctx = useAi();
  const [refine, setRefine] = useState('');
  const p = ctx?.state.pending;
  if (!ctx || !p || p.kind === 'notes') return null;
  const { ai, state } = ctx;
  const busy = !!state.running;
  const n = (slidePath(p.section) ?? []).map((i) => i + 1).join('.');
  const label =
    p.kind === 'anim'
      ? `Suggested animation (slide ${n})`
      : p.mode === 'new'
        ? `Suggested new slide after slide ${n}`
        : `Suggested change to slide ${n}`;
  const sendRefine = () => {
    if (!refine.trim() || busy) return;
    void ai.refine(refine).then(() => setRefine(''));
  };
  return (
    <div className="suggestion-bar" role="region" aria-label="AI suggestion">
      <div className="suggestion-row">
        <strong className="suggestion-title">
          <Sparkles size={14} strokeWidth={1.75} className="sparkle" aria-hidden /> {label}
        </strong>
        {state.showingOriginal && <span className="muted small">(showing the original)</span>}
        <div className="spacer" />
        <button
          type="button"
          aria-pressed={state.showingOriginal}
          onClick={() => ai.toggleOriginal()}
          disabled={busy}
        >
          Show original
        </button>
        {p.kind === 'anim' && (
          <IconButton
            icon={playing ? Square : Play}
            label={playing ? 'Stop' : 'Play slide'}
            showLabel
            onClick={playing ? onStop : onPlay}
            disabled={busy || state.showingOriginal}
          />
        )}
        <button type="button" onClick={() => ai.reject()}>
          Reject
        </button>
        <button type="button" className="primary" onClick={() => ai.accept()} disabled={busy}>
          Accept
        </button>
      </div>
      {p.kind === 'anim' && (
        <div className="suggestion-detail small">
          {p.proposal.note && <p>{p.proposal.note}</p>}
          {p.proposal.steps.length ? (
            <ol className="suggestion-steps" aria-label="Proposed steps">
              {p.proposal.steps.map((s, i) => (
                <li key={i}>
                  {TRIGGER_LABELS[s.trigger]} · {TYPE_LABELS[s.type]}
                  {s.loop ? ` (${LOOP_LABELS[s.loop]})` : ''} ·{' '}
                  <code>{originalSvgId(p.svg, s.target)}</code>
                  {s.each ? ' · one by one' : ''}
                </li>
              ))}
            </ol>
          ) : (
            <p>No steps: all animations of this SVG are removed.</p>
          )}
        </div>
      )}
      <div className="suggestion-row">
        <input
          className="suggestion-refine"
          aria-label="Refine the suggestion"
          placeholder="Refine… e.g. “shorter” or “move the figure to the right”"
          value={refine}
          onChange={(e) => setRefine(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && sendRefine()}
          disabled={busy}
        />
        <button type="button" onClick={sendRefine} disabled={busy || !refine.trim()}>
          Refine
        </button>
      </div>
      <AiProgress ai={ai} state={state} kind={p.kind} />
    </div>
  );
}
