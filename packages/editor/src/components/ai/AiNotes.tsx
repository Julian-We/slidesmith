import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { NotesAction } from '../../session/AiSession';
import { AiProgress } from './AiStatus';
import { useAi } from './context';

const ACTIONS: { id: Exclude<NotesAction, 'custom'>; label: string; needsNotes: boolean }[] = [
  { id: 'draft', label: 'Draft from slide', needsNotes: false },
  { id: 'improve', label: 'Improve', needsNotes: true },
  { id: 'shorten', label: 'Shorten', needsNotes: true },
];

/** ✨ menu in the notes pane head. */
export function AiNotesMenu({ hasNotes, disabled }: { hasNotes: boolean; disabled: boolean }) {
  const ctx = useAi();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState<string | null>(null);
  /** Fixed position of the popover (the notes pane clips overflowing content). */
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  if (!ctx || !ctx.state.available) return null;
  const { ai, state } = ctx;
  const off = disabled || !!state.running || !!state.pending;
  const run = (action: NotesAction, text = '') => {
    setOpen(false);
    setCustom(null);
    void ai.notes(action, text);
  };
  return (
    <div className="ai-notes-menu" ref={root}>
      <button
        type="button"
        className="link small"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={off}
        title={state.pending ? 'Accept or reject the current suggestion first' : 'Notes with AI'}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ left: r.left, bottom: window.innerHeight - r.top + 4 });
          setOpen((o) => !o);
        }}
      >
        <Sparkles size={14} strokeWidth={1.75} className="sparkle" aria-hidden /> AI
      </button>
      {open && (
        <div
          className="menu-popover"
          role="menu"
          aria-label="Notes with AI"
          style={at ? { left: at.left, bottom: at.bottom } : undefined}
        >
          {ACTIONS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="menuitem"
              disabled={a.needsNotes && !hasNotes}
              onClick={() => run(a.id)}
            >
              {a.label}
            </button>
          ))}
          <button type="button" role="menuitem" onClick={() => setCustom('')}>
            Custom…
          </button>
          {custom !== null && (
            <div className="ai-custom">
              <input
                aria-label="Notes instruction"
                placeholder="e.g. “add a transition to the next slide”"
                value={custom}
                autoFocus
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && custom.trim()) run('custom', custom);
                  if (e.key === 'Escape') setOpen(false);
                }}
              />
              <button
                type="button"
                className="primary"
                disabled={!custom.trim()}
                onClick={() => run('custom', custom)}
              >
                Go
              </button>
            </div>
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {state.running?.kind === 'notes' ? state.running.label : ''}
      </span>
    </div>
  );
}

/** The proposed notes for `section` (with Accept / Reject / Refine), progress and errors. */
export function AiNotesProposal({ section }: { section: Element | null }) {
  const ctx = useAi();
  const [refine, setRefine] = useState('');
  if (!ctx) return null;
  const { ai, state } = ctx;
  const p =
    state.pending?.kind === 'notes' && state.pending.section === section ? state.pending : null;
  const busy = !!state.running;
  const sendRefine = () => {
    if (!refine.trim() || busy) return;
    void ai.refine(refine).then(() => setRefine(''));
  };
  return (
    <>
      {p && (
        <div className="notes-proposal" role="region" aria-label="Suggested notes">
          <div className="suggestion-row">
            <strong className="small">
              <Sparkles size={14} strokeWidth={1.75} className="sparkle" aria-hidden /> Suggested
              notes
            </strong>
            <div className="spacer" />
            <button type="button" onClick={() => ai.reject()}>
              Reject
            </button>
            <button type="button" className="primary" onClick={() => ai.accept()} disabled={busy}>
              Accept
            </button>
          </div>
          {/* Sanitized by sanitizeNotesHtml: p/br/strong/em/ul/ol/li/code, no attributes. */}
          <div className="notes-proposal-text" dangerouslySetInnerHTML={{ __html: p.html }} />
          <div className="suggestion-row">
            <input
              className="suggestion-refine"
              aria-label="Refine the notes"
              placeholder="Refine… e.g. “more formal”"
              value={refine}
              onChange={(e) => setRefine(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && sendRefine()}
              disabled={busy}
            />
            <button type="button" onClick={sendRefine} disabled={busy || !refine.trim()}>
              Refine
            </button>
          </div>
        </div>
      )}
      <AiProgress ai={ai} state={state} kind="notes" />
    </>
  );
}
