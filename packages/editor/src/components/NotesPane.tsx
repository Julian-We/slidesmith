import { useEffect, useRef, useState } from 'react';
import { cleanEditedHtml, findNotes, NODE_ID_ATTR, slidePath } from '@slidesmith/deck-core';
import type { DeckSession } from '../session/DeckSession';
import { AiNotesMenu, AiNotesProposal } from './ai/AiNotes';
import { useAi } from './ai/context';

interface Props {
  session: DeckSession;
  /** The current slide (deck element), or null. */
  section: Element | null;
  /** Bumped on every deck change (to pick up undo/redo). */
  revision: number;
  readOnly: boolean;
  /** The deck loads the notes plugin (speaker view with S). */
  hasNotesPlugin: boolean;
  onEnableSpeakerView: () => void;
}

const COMMIT_DELAY_MS = 1000;
const COLLAPSED_KEY = 'slidesmith.notesCollapsed';

function storedCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Speaker notes of the current slide, under the canvas. Edits `<aside class="notes">` as HTML
 * (paragraphs, bold, italic, lists); elements that were already in the notes keep their attributes
 * (they are mapped back like the preview's text blocks). `data-notes` is edited as plain text.
 */
export function NotesPane({
  session,
  section,
  revision,
  readOnly,
  hasNotesPlugin,
  onEnableSpeakerView,
}: Props) {
  const [collapsed, setCollapsed] = useState(storedCollapsed);
  const aiPending = useAi()?.state.pending;
  const hasProposal = aiPending?.kind === 'notes' && aiPending.section === section;
  const editor = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const ids = useRef(new Map<string, Element>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The slide the pending edit belongs to. */
  const pendingFor = useRef<Element | null>(null);
  const notes = section ? findNotes(section) : null;
  const kind = notes?.kind ?? 'none';

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const target = pendingFor.current;
    pendingFor.current = null;
    if (!target || !target.isConnected) return;
    if (findNotes(target).kind === 'attribute') {
      session.setNotes(target, escapeText(textarea.current?.value ?? ''));
      return;
    }
    const el = editor.current;
    if (!el) return;
    session.setNotes(
      target,
      cleanEditedHtml(el, (id) => ids.current.get(id)),
    );
  };

  const schedule = () => {
    pendingFor.current = section;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, COMMIT_DELAY_MS);
  };

  // Load the notes when the slide changes or the deck changed elsewhere (undo, HTML editor).
  useEffect(() => {
    if (pendingFor.current) return; // our own pending edit: keep what is being typed
    const el = editor.current;
    if (el && document.activeElement === el && notes?.kind === 'aside') return;
    ids.current.clear();
    if (el) {
      el.replaceChildren();
      if (notes?.kind === 'aside') {
        let n = 0;
        for (const child of Array.from(notes.element.childNodes)) {
          const copy = document.importNode(child, true);
          const deckEls =
            child.nodeType === 1
              ? [child as Element, ...Array.from((child as Element).querySelectorAll('*'))]
              : [];
          const copyEls =
            copy.nodeType === 1
              ? [copy as Element, ...Array.from((copy as Element).querySelectorAll('*'))]
              : [];
          deckEls.forEach((d, i) => {
            const id = String(n++);
            ids.current.set(id, d);
            copyEls[i]?.setAttribute(NODE_ID_ATTR, id);
          });
          el.append(copy);
        }
      }
    }
    if (
      textarea.current &&
      notes?.kind === 'attribute' &&
      document.activeElement !== textarea.current
    ) {
      textarea.current.value = notes.text;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on slide/revision only
  }, [section, revision, kind, collapsed]);

  // Commit before switching slides and when the pane goes away.
  useEffect(() => () => flush(), [section]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    flush();
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1');
      } catch {
        // not remembered
      }
      return !c;
    });
  };

  const format = (command: string) => {
    editor.current?.focus();
    document.execCommand(command);
    schedule();
  };

  const label = section ? `Slide ${(slidePath(section) ?? []).map((n) => n + 1).join('.')}` : '';
  const editable = !readOnly && !!section;

  return (
    <section
      className={`notes-pane${collapsed ? ' collapsed' : ''}${hasProposal ? ' has-proposal' : ''}`}
      aria-label="Speaker notes"
    >
      <div className="notes-head">
        <button type="button" className="link" onClick={toggle} aria-expanded={!collapsed}>
          {collapsed ? '▸' : '▾'} Speaker notes
        </button>
        {!collapsed && <span className="muted small">{label}</span>}
        {!collapsed && kind !== 'attribute' && kind !== 'multiple' && editable && (
          <span className="notes-format">
            <button
              type="button"
              className="icon"
              title="Bold"
              aria-label="Bold"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format('bold')}
            >
              <b>B</b>
            </button>
            <button
              type="button"
              className="icon"
              title="Italic"
              aria-label="Italic"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format('italic')}
            >
              <i>I</i>
            </button>
            <button
              type="button"
              className="icon"
              title="Bullet list"
              aria-label="Bullet list"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => format('insertUnorderedList')}
            >
              •
            </button>
          </span>
        )}
        {!collapsed && kind !== 'multiple' && (
          <AiNotesMenu
            hasNotes={
              !!notes &&
              (notes.kind === 'aside'
                ? !!notes.element.textContent?.trim()
                : notes.kind === 'attribute' && !!notes.text.trim())
            }
            disabled={!editable}
          />
        )}
        <div className="spacer" />
        {!collapsed &&
          (hasNotesPlugin ? (
            <span className="muted small">Press S while presenting for the speaker view</span>
          ) : (
            <button
              type="button"
              className="link small"
              onClick={onEnableSpeakerView}
              disabled={readOnly}
            >
              Enable speaker view…
            </button>
          ))}
      </div>
      {!collapsed && <AiNotesProposal section={section} />}
      {!collapsed && kind === 'multiple' && (
        <p className="muted small notes-body">
          This slide has several notes blocks. Edit them with “Edit HTML”.
        </p>
      )}
      {!collapsed && kind === 'attribute' && (
        <textarea
          ref={textarea}
          className="notes-body"
          aria-label="Speaker notes text"
          defaultValue={notes?.kind === 'attribute' ? notes.text : ''}
          readOnly={!editable}
          onChange={schedule}
          onBlur={flush}
        />
      )}
      {!collapsed && kind !== 'attribute' && kind !== 'multiple' && (
        <div
          ref={editor}
          className="notes-body notes-editor"
          role="textbox"
          aria-multiline="true"
          aria-label="Speaker notes text"
          data-placeholder={editable ? 'Notes for this slide (only you see them)' : ''}
          contentEditable={editable}
          suppressContentEditableWarning
          onFocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
          onInput={schedule}
          onBlur={flush}
          onPaste={(e) => {
            e.preventDefault();
            document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
          }}
        />
      )}
    </section>
  );
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
