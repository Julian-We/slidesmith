import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { instantiateTemplate, parseTemplate } from '@slidesmith/deck-core';
import { api } from '../api';
import { deckStylesHtml, thumbnailSrcdoc } from '../preview/thumbnail';

interface Props {
  /** The deck document (for its stylesheets). */
  doc: Document;
  revealExternal: boolean;
  /** The deck's slide canvas: thumbnails show templates scaled to it, as they'd be inserted. */
  canvas: { width: number; height: number };
  title: string;
  readOnly: boolean;
  onPick: (html: string) => void;
  onClose: () => void;
}

interface Item {
  id: string;
  name: string;
  source: 'builtin' | 'user';
  html: string | null;
  error: string | null;
}

const LAST_KEY = 'slidesmith.lastTemplate';
const THUMB_WIDTH = 224;
const THUMB_HEIGHT = 126;

/** Thumbnail box for the canvas: 224 px wide, or 126 px tall for narrower slides. */
function thumbBox(canvas: { width: number; height: number }) {
  const wide = canvas.width / canvas.height >= THUMB_WIDTH / THUMB_HEIGHT;
  const scale = wide ? THUMB_WIDTH / canvas.width : THUMB_HEIGHT / canvas.height;
  return { width: canvas.width * scale, height: canvas.height * scale, scale };
}

/** The template as it would be inserted into this deck (scaled to its canvas). */
function previewHtml(doc: Document, html: string, canvas: { width: number; height: number }) {
  try {
    return instantiateTemplate(doc, html, canvas);
  } catch {
    return html;
  }
}

function lastUsed(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

/** Modal grid of templates rendered in the deck's theme. */
export function TemplatePicker({
  doc,
  revealExternal,
  canvas,
  title,
  readOnly,
  onPick,
  onClose,
}: Props) {
  const box = thumbBox(canvas);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const styles = useMemo(() => deckStylesHtml(doc, revealExternal), [doc, revealExternal]);

  useEffect(() => {
    const parser = new DOMParser();
    let cancelled = false;
    api
      .templates()
      .then((files) => {
        if (cancelled) return;
        setItems(
          files.map((f) => {
            if (f.html === null) {
              return { id: f.id, name: f.file, source: f.source, html: null, error: f.error ?? '' };
            }
            const t = parseTemplate(f.html, f.file, parser);
            return t.ok
              ? { id: f.id, name: t.name, source: f.source, html: t.html, error: null }
              : { id: f.id, name: t.name, source: f.source, html: null, error: t.error };
          }),
        );
      })
      .catch((err: unknown) => !cancelled && setError(String(err)));
    return () => {
      cancelled = true;
    };
  }, [reload]);

  // Focus the template used last (or the first one) once the list is there.
  useEffect(() => {
    if (!items) return;
    const buttons = Array.from(
      grid.current?.querySelectorAll<HTMLButtonElement>('button.tpl-main:not(:disabled)') ?? [],
    );
    const last = lastUsed();
    (buttons.find((b) => b.dataset.templateId === last) ?? buttons[0])?.focus();
  }, [items]);

  const pick = (item: Item) => {
    if (!item.html) return;
    try {
      localStorage.setItem(LAST_KEY, item.id);
    } catch {
      // storage unavailable: no "last used" highlight
    }
    onPick(item.html);
  };

  const remove = async (item: Item) => {
    if (!window.confirm(`Delete the template "${item.name}"? This cannot be undone.`)) return;
    try {
      await api.deleteTemplate(item.id);
      setReload((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (!e.key.startsWith('Arrow')) return;
    const buttons = Array.from(
      grid.current?.querySelectorAll<HTMLButtonElement>('button.tpl-main:not(:disabled)') ?? [],
    );
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const top = buttons[0]!.offsetTop;
    const cols = Math.max(1, buttons.filter((b) => b.offsetTop === top).length);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key] ?? 0;
    const next = buttons[Math.min(buttons.length - 1, Math.max(0, i + step))];
    e.preventDefault();
    next?.focus();
  };

  const section = (source: 'builtin' | 'user', heading: string) => {
    const list = items?.filter((i) => i.source === source) ?? [];
    return (
      <section className="tpl-section" aria-label={heading}>
        <h3>{heading}</h3>
        {source === 'user' && list.length === 0 && (
          <p className="muted small">
            None yet. Use “Save as template…” in a slide’s ⋯ menu, or put template files into{' '}
            <code>~/.config/slidesmith/templates/</code>.
          </p>
        )}
        <div className="tpl-grid">
          {list.map((item) => (
            <div className="tpl-card" key={item.id}>
              <button
                type="button"
                className="tpl-main"
                data-template-id={item.id}
                aria-label={item.name}
                disabled={!item.html || readOnly}
                title={item.error ? `Can’t be used: ${item.error}` : item.name}
                onClick={() => pick(item)}
              >
                <span
                  className="tpl-thumb-box"
                  style={{ width: THUMB_WIDTH, height: THUMB_HEIGHT }}
                >
                  <span className="tpl-thumb" style={{ width: box.width, height: box.height }}>
                    {item.html ? (
                      <iframe
                        title={`${item.name} preview`}
                        tabIndex={-1}
                        srcDoc={thumbnailSrcdoc(
                          styles,
                          previewHtml(doc, item.html, canvas),
                          box.scale,
                          canvas,
                        )}
                      />
                    ) : (
                      <span className="tpl-error small">{item.error}</span>
                    )}
                  </span>
                </span>
                <span className="tpl-name">{item.name}</span>
              </button>
              {item.source === 'user' && (
                <button
                  type="button"
                  className="tpl-delete"
                  aria-label={`Delete template ${item.name}`}
                  title="Delete template"
                  onClick={() => void remove(item)}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    );
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="modal template-picker"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={onKeyDown}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <div className="spacer" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        {!items && !error && <p className="muted">Loading templates…</p>}
        {items && (
          <div ref={grid}>
            {section('builtin', 'Built-in')}
            {section('user', 'My templates')}
          </div>
        )}
      </div>
    </div>
  );
}
