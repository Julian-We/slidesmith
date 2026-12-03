import { useEffect, useRef, useState } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { Transaction } from '@codemirror/state';
import { CODE_LANGUAGES, isValidLineSteps, readCodeBlock } from '@slidesmith/deck-core';
import type { DeckSession } from '../session/DeckSession';

interface Props {
  session: DeckSession;
  /** The code block (`<pre>` in the deck DOM). */
  pre: Element;
  revision: number;
  readOnly: boolean;
  hasHighlightPlugin: boolean;
  onEnablePlugins: () => void;
  onClose: () => void;
}

const TYPE_DELAY_MS = 500;
let mergeCounter = 0;

/** Side panel for a code block: code, language, line numbers, highlight steps. */
export default function CodePanel({
  session,
  pre,
  revision,
  readOnly,
  hasHighlightPlugin,
  onEnablePlugins,
  onClose,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One undo step per typing session in this panel.
  const mergeKey = useRef(`code:${++mergeCounter}`);
  const block = readCodeBlock(pre);
  const [steps, setSteps] = useState(block?.lineNumbers ?? '');

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const text = view.current?.state.doc.toString();
    if (text !== undefined && pre.isConnected) {
      session.updateCodeBlock(pre, { code: text }, mergeKey.current);
    }
  };

  useEffect(() => {
    const initial = readCodeBlock(pre);
    view.current = new EditorView({
      doc: initial?.code ?? '',
      parent: host.current!,
      extensions: [
        basicSetup,
        EditorView.lineWrapping,
        EditorView.editable.of(!readOnly && !initial?.hasMarkup),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || !u.transactions.some((t) => t.annotation(Transaction.userEvent))) {
            return;
          }
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(flush, TYPE_DELAY_MS);
        }),
      ],
    });
    return () => {
      flush();
      view.current?.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one editor per code block
  }, [pre]);

  // Undo/redo elsewhere: show the block's current code (unless we are typing).
  useEffect(() => {
    const v = view.current;
    const current = readCodeBlock(pre);
    if (!v || !current || timer.current || v.hasFocus) return;
    if (v.state.doc.toString() !== current.code) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: current.code } });
    }
  }, [revision, pre]);

  if (!block || !pre.isConnected) return null;
  const languages =
    CODE_LANGUAGES.some((l) => l.id === block.language) || !block.language
      ? CODE_LANGUAGES
      : [...CODE_LANGUAGES, { id: block.language, label: block.language }];
  const stepsValid = isValidLineSteps(steps);

  return (
    <aside className="html-panel code-panel" aria-label="Code block">
      <div className="html-panel-head">
        <strong>Code block</strong>
        <div className="spacer" />
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {!hasHighlightPlugin && (
        <p className="warning small" role="alert">
          This deck doesn’t load the highlight plugin, so the code is shown without colours.{' '}
          <button type="button" onClick={onEnablePlugins} disabled={readOnly}>
            Enable…
          </button>
        </p>
      )}
      {block.hasMarkup && (
        <p className="warning small" role="alert">
          This code contains HTML markup, which slidesmith doesn’t edit. Use “Edit HTML”.
        </p>
      )}
      <div className="code-fields">
        <label className="field-inline">
          <span>Language</span>
          <select
            value={block.language ?? ''}
            disabled={readOnly}
            onChange={(e) => session.updateCodeBlock(pre, { language: e.target.value || null })}
          >
            <option value="">Auto-detect</option>
            {languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check small">
          <input
            type="checkbox"
            checked={block.lineNumbers !== null}
            disabled={readOnly}
            onChange={(e) => {
              setSteps('');
              session.updateCodeBlock(pre, { lineNumbers: e.target.checked ? '' : null });
            }}
          />
          Line numbers
        </label>
        {block.lineNumbers !== null && (
          <label className="field-inline">
            <span>Highlight steps</span>
            <input
              value={steps}
              placeholder="e.g. 1|2-3|5"
              aria-invalid={!stepsValid}
              disabled={readOnly}
              onChange={(e) => setSteps(e.target.value)}
              onBlur={() =>
                stepsValid && session.updateCodeBlock(pre, { lineNumbers: steps.trim() })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && stepsValid) {
                  session.updateCodeBlock(pre, { lineNumbers: steps.trim() });
                }
              }}
            />
          </label>
        )}
      </div>
      {block.lineNumbers !== null && (
        <p className={`small ${stepsValid ? 'muted' : 'error'}`}>
          {stepsValid
            ? 'Lines to highlight, one step per “|” (each step is a click in the build order). Empty = all lines.'
            : 'Use line numbers and ranges, e.g. 1|2-3,5|7.'}
        </p>
      )}
      <div className="cm-host" ref={host} data-testid="code-editor" />
    </aside>
  );
}
