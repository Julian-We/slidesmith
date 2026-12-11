import { X } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { useState } from 'react';
import { AI_MODEL_LABELS, describeForAi } from '../../session/AiSession';
import { AiProgress, AiSetup } from '../ai/AiStatus';
import { useAi } from '../ai/context';

interface Props {
  /** The single selected element (the instruction's focus), if any. */
  selected: Element | null;
  slideLabel: string;
  readOnly: boolean;
}

/** Inspector tab "AI": edit the current slide or add one after it from an instruction. */
export function AiTab({ selected, slideLabel, readOnly }: Props) {
  const ctx = useAi();
  const [text, setText] = useState('');
  const [dismissedFocus, setDismissedFocus] = useState<Element | null>(null);
  if (!ctx) return null;
  const { ai, state } = ctx;
  const focus = selected && selected !== dismissedFocus ? selected : null;
  const busy = !!state.running;
  const pending = state.pending;

  if (state.available === null) return <p className="muted small">Checking AI status…</p>;
  if (!state.available) return <AiSetup />;
  if (readOnly && !pending) {
    return <p className="muted small inspector-hint">The deck is read-only.</p>;
  }

  const send = (mode: 'edit' | 'new') => void ai.slide(mode, text, focus);
  const disabled = busy || !!pending || !text.trim();

  return (
    <div className="ai-tab">
      <div className="inspector-group">
        <div className="ai-status-line small">
          <span className="ai-dot" aria-hidden="true" /> Ready
          <div className="spacer" />
          <label className="field-inline">
            <span className="muted">Model</span>
            <select
              aria-label="AI model"
              value={state.model}
              onChange={(e) => ai.setModel(e.target.value)}
            >
              {state.models.map((m) => (
                <option key={m} value={m}>
                  {AI_MODEL_LABELS[m] ?? m}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div className="inspector-group">
        <h3 className="inspector-heading">{slideLabel}</h3>
        <textarea
          className="ai-instruction"
          aria-label="Instruction for Claude"
          placeholder="e.g. “Make the title punchier and add a subtitle” or “Three bullet points on PGC migration, one by one”"
          value={text}
          rows={4}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !disabled) {
              e.preventDefault();
              send('edit');
            }
          }}
          disabled={busy || !!pending}
        />
        {focus && (
          <div className="ai-focus small">
            <span>
              Focus: <strong>{describeForAi(focus)}</strong>
            </span>
            <IconButton
              icon={X}
              className="icon"
              label="Remove focus"
              detail="Apply the instruction to the whole slide"
              onClick={() => setDismissedFocus(focus)}
            />
          </div>
        )}
        <div className="icon-row">
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => send('edit')}
            title="Change the current slide (⌘/Ctrl+Enter)"
          >
            Edit slide
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => send('new')}
            title="Write a new slide after the current one"
          >
            New slide after
          </button>
        </div>
        <AiProgress ai={ai} state={state} kind="slide" />
        {pending && !busy && (
          <p className="muted small">
            Accept or reject the current suggestion first (bar above the slide
            {pending.kind === 'notes' ? ', or in the notes pane' : ''}).
          </p>
        )}
      </div>
      {state.recent.length > 0 && (
        <div className="inspector-group">
          <h3 className="inspector-heading">Recent instructions</h3>
          <ul className="ai-recent">
            {state.recent.map((r) => (
              <li key={r}>
                <button
                  type="button"
                  className="link small"
                  title="Use this instruction again"
                  onClick={() => setText(r)}
                >
                  {r}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="muted small">
        Sends this slide’s text and layout, the slide titles and the theme to Claude (figures stay
        here). Uses your Claude plan’s limits; nothing is sent until you click.
      </p>
    </div>
  );
}
