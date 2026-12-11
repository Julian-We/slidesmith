import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { AiProgress } from './AiStatus';
import { useAi } from './context';

interface Props {
  svg: Element;
  disabled: boolean;
  /** Runs `then` once the deck loads the svg-anim plugin (asks to enable it first). */
  withSvgAnim: (then: () => void) => void;
}

/** "✨ Suggest animation…" for the selected SVG (the proposal is shown on the canvas). */
export function AiAnimSuggest({ svg, disabled, withSvgAnim }: Props) {
  const ctx = useAi();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!ctx || !ctx.state.available) return null;
  const { ai, state } = ctx;
  const off = disabled || !!state.running || !!state.pending;
  const send = () => {
    if (off || !text.trim()) return;
    withSvgAnim(() => void ai.animation(svg, text));
  };
  return (
    <div className="ai-anim">
      {!open ? (
        <button type="button" className="small" disabled={off} onClick={() => setOpen(true)}>
          <Sparkles size={14} strokeWidth={1.75} className="sparkle" aria-hidden /> Suggest
          animation…
        </button>
      ) : (
        <>
          <textarea
            className="ai-instruction"
            aria-label="Animation instruction for Claude"
            placeholder="e.g. “make the PGCs migrate along the gut to the left one by one”"
            rows={3}
            value={text}
            autoFocus
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                send();
              }
              if (e.key === 'Escape') setOpen(false);
            }}
            disabled={off}
          />
          <div className="icon-row">
            <button
              type="button"
              className="primary small"
              disabled={off || !text.trim()}
              onClick={send}
            >
              Suggest
            </button>
            <button type="button" className="small" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <p className="muted small">
            Replaces this SVG’s animation steps after you accept. Sends the group names and sizes,
            not the drawing.
          </p>
        </>
      )}
      <AiProgress ai={ai} state={state} kind="anim" />
    </div>
  );
}
