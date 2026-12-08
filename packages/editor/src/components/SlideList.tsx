import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { dropTarget, getSlideAt, keyboardMoveTarget, type MoveTarget } from '@slidesmith/deck-core';
import type { SlideThumbnails } from '../preview/SlideThumbnails';
import type { DeckSession, SlideItem } from '../session/DeckSession';
import { SlideThumb } from './SlideThumb';

interface Props {
  session: DeckSession;
  slides: SlideItem[];
  currentPath: number[];
  leafCount: number;
  readOnly: boolean;
  onSelect: (path: number[]) => void;
  /** Open the template picker for a new slide after / below `path`. */
  onAddSlide: (where: { after: number[] } | { below: number[] }) => void;
  onSaveTemplate: (path: number[]) => void;
  /** Copy a slide with the end state of its SVG animations (shown for slides with an SVG). */
  onDuplicateWithEndState: (path: number[]) => void;
  /** Thumbnail contents (null until the preview exists). */
  thumbnails: SlideThumbnails | null;
}

type ListMode = 'thumbs' | 'list';
const MODE_KEY = 'slidesmith.slideListMode';
/** Thumbnail widths (px) of top-level and vertical slides. */
const THUMB_WIDTH = 96;
const THUMB_WIDTH_VERTICAL = 80;

function storedMode(): ListMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'list' ? 'list' : 'thumbs';
  } catch {
    return 'thumbs';
  }
}

/** Pointer offset (px) to the right that turns a drop into a vertical slide. */
const VERTICAL_OFFSET = 24;
const DRAG_THRESHOLD = 4;

interface DragState {
  from: number[];
  startX: number;
  startY: number;
  active: boolean;
  gap: number;
  target: MoveTarget | null;
}

/**
 * Sidebar list of slides: a small thumbnail with "1 · Title" (or titles only, switchable and
 * remembered in the browser), vertical slides indented as "2.1 · Title".
 * Drag a row to reorder (pointer > 24 px to the right → vertical), ⋯ menu for slide commands,
 * Alt+arrows to move, Delete to delete.
 */
export function SlideList({
  session,
  slides,
  currentPath,
  leafCount,
  readOnly,
  onSelect,
  onAddSlide,
  onSaveTemplate,
  onDuplicateWithEndState,
  thumbnails,
}: Props) {
  const [mode, setMode] = useState<ListMode>(storedMode);
  const changeMode = (next: ListMode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // private mode: not remembered
    }
  };
  const showThumbs = mode === 'thumbs' && !!thumbnails;
  const current = currentPath.join('.');
  const hasSvg = (path: number[]) => {
    const section = session.doc && getSlideAt(session.doc, path);
    return !!section?.querySelector('svg[data-ss-svg]');
  };
  const listRef = useRef<HTMLOListElement>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const focusAfterMove = useRef(false);

  // Keep keyboard focus on the moved slide.
  useEffect(() => {
    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-key="${current}"]`)?.focus();
  }, [current, slides]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && (e.target as Element).closest?.('.slide-menu')) return;
      setMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [menu]);

  const run = (fn: () => unknown) => {
    setMenu(null);
    fn();
  };

  const gapAt = (y: number): number => {
    const rows = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>(':scope > li.row:not(.end)') ?? [],
    );
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!.getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return rows.length;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, s: SlideItem) => {
    if (e.button !== 0 || readOnly) return;
    const state: DragState = {
      from: s.path,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      gap: -1,
      target: null,
    };
    dragRef.current = state;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || !session.doc) return;
    if (!d.active && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD)
      return;
    const gap = gapAt(e.clientY);
    const vertical = e.clientX - d.startX > VERTICAL_OFFSET;
    const next = { ...d, active: true, gap, target: dropTarget(session.doc, gap, vertical) };
    dragRef.current = next;
    setDrag(next);
  };

  const onPointerUp = (s: SlideItem) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d?.active) {
      onSelect(s.isStack ? [...s.path, 0] : s.path);
      return;
    }
    if (d.target) session.moveSlide(d.from, d.target);
  };

  const onKeyDown = (e: React.KeyboardEvent, s: SlideItem) => {
    if (readOnly || !session.doc) return;
    if (e.altKey && e.key.startsWith('Arrow')) {
      const key = (
        { ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'in', ArrowLeft: 'out' } as const
      )[e.key as 'ArrowUp' | 'ArrowDown' | 'ArrowRight' | 'ArrowLeft'];
      const target = key && keyboardMoveTarget(session.doc, s.path, key);
      e.preventDefault();
      if (target) {
        focusAfterMove.current = true;
        session.moveSlide(s.path, target);
      }
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && canDelete(s)) {
      e.preventDefault();
      focusAfterMove.current = true;
      session.deleteSlide(s.path);
    }
  };

  const canDelete = (s: SlideItem) => {
    const removed = s.isStack
      ? slides.filter((x) => x.path[0] === s.path[0] && x.path.length === 2).length
      : 1;
    return leafCount - removed >= 1;
  };

  const dropLine = drag?.active && drag.target ? drag : null;
  const dropIndent = dropLine?.target?.kind === 'vertical';

  return (
    <nav className={`slide-list${showThumbs ? ' thumbs' : ''}`} aria-label="Slides">
      <div className="slide-list-mode" role="group" aria-label="Slide list view">
        <button
          type="button"
          aria-pressed={mode === 'thumbs'}
          title="Thumbnails"
          aria-label="Thumbnails"
          onClick={() => changeMode('thumbs')}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="1" y="2" width="6" height="4" rx="1" />
            <rect x="1" y="10" width="6" height="4" rx="1" />
            <path d="M9 4h6M9 12h6" />
          </svg>
        </button>
        <button
          type="button"
          aria-pressed={mode === 'list'}
          title="List"
          aria-label="List"
          onClick={() => changeMode('list')}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M1 3h14M1 8h14M1 13h14" />
          </svg>
        </button>
      </div>
      <ol ref={listRef}>
        {slides.map((s, i) => {
          const number = s.path.map((n) => n + 1).join('.');
          const selected = s.key === current;
          const inStack = s.path.length === 2;
          const prevTop = s.path[0]! > 0 && !inStack;
          const prevIsStack =
            prevTop && slides.some((x) => x.isStack && x.path[0] === s.path[0]! - 1);
          const section =
            showThumbs && !s.isStack && session.doc ? getSlideAt(session.doc, s.path) : null;
          const label = (
            <>
              <span className="num">{number}</span>
              {s.untitled ? (
                <span className="title muted">Untitled</span>
              ) : (
                <span className="title">{s.title}</span>
              )}
            </>
          );
          return (
            <li key={s.key} className={`row${inStack ? ' vertical' : ''}`}>
              {dropLine && dropLine.gap === i && (
                <div
                  className={`drop-line${dropIndent ? ' indent' : ''}`}
                  data-testid="drop-line"
                />
              )}
              <div
                className={`row-inner${drag?.active && drag.from.join('.') === s.key ? ' dragging' : ''}`}
              >
                <button
                  type="button"
                  data-key={s.key}
                  className={selected && !s.isStack ? 'selected' : s.isStack ? 'stack' : undefined}
                  aria-current={selected && !s.isStack ? 'true' : undefined}
                  onPointerDown={(e) => onPointerDown(e, s)}
                  onPointerMove={onPointerMove}
                  onPointerUp={() => onPointerUp(s)}
                  onPointerCancel={() => {
                    dragRef.current = null;
                    setDrag(null);
                  }}
                  onKeyDown={(e) => onKeyDown(e, s)}
                  onClick={(e) => {
                    // Keyboard activation (Enter/Space); pointer clicks are handled on pointerup.
                    if (e.detail === 0) onSelect(s.isStack ? [...s.path, 0] : s.path);
                  }}
                >
                  {section && thumbnails ? (
                    <>
                      <SlideThumb
                        thumbnails={thumbnails}
                        section={section}
                        width={inStack ? THUMB_WIDTH_VERTICAL : THUMB_WIDTH}
                      />
                      <span className="row-label">{label}</span>
                    </>
                  ) : (
                    label
                  )}
                  {s.autoAnimate && (
                    <span
                      className="aa-mark"
                      title="Auto-animates from the previous slide (Inspector → Animate → Slide)"
                    >
                      ↻
                    </span>
                  )}
                </button>
                {!readOnly && (
                  <button
                    type="button"
                    className="row-menu-button"
                    aria-label={`Slide ${number} actions`}
                    aria-haspopup="menu"
                    aria-expanded={menu === s.key}
                    onClick={() => setMenu(menu === s.key ? null : s.key)}
                  >
                    ⋯
                  </button>
                )}
              </div>
              {menu === s.key && (
                <div className="slide-menu" role="menu" aria-label={`Slide ${number} actions`}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => run(() => onAddSlide({ after: s.path }))}
                  >
                    Add slide after
                  </button>
                  {!s.isStack && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => run(() => onAddSlide({ below: s.path }))}
                    >
                      Add vertical slide below
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => run(() => session.duplicateSlide(s.path))}
                  >
                    {s.isStack ? 'Duplicate stack' : 'Duplicate'}
                  </button>
                  {!s.isStack && hasSvg(s.path) && (
                    <button
                      type="button"
                      role="menuitem"
                      title="A copy showing how the SVG animations end, with Auto-animate on"
                      onClick={() => run(() => onDuplicateWithEndState(s.path))}
                    >
                      Duplicate with end state
                    </button>
                  )}
                  {!s.isStack && !inStack && s.path[0]! > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        run(() => {
                          const t = session.doc && keyboardMoveTarget(session.doc, s.path, 'in');
                          if (t) session.moveSlide(s.path, t);
                        })
                      }
                    >
                      {prevIsStack ? 'Move into previous stack' : 'Make vertical (below previous)'}
                    </button>
                  )}
                  {inStack && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        run(() =>
                          session.moveSlide(s.path, { kind: 'horizontal', before: s.path[0]! + 1 }),
                        )
                      }
                    >
                      Move out of stack
                    </button>
                  )}
                  {!s.isStack && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => run(() => onSaveTemplate(s.path))}
                    >
                      Save as template…
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="danger"
                    disabled={!canDelete(s)}
                    title={canDelete(s) ? undefined : 'The last slide cannot be deleted'}
                    onClick={() => run(() => session.deleteSlide(s.path))}
                  >
                    {s.isStack ? 'Delete stack' : 'Delete'}
                  </button>
                </div>
              )}
            </li>
          );
        })}
        {dropLine && dropLine.gap === slides.length && (
          <li className="row end">
            <div className="drop-line" data-testid="drop-line" />
          </li>
        )}
      </ol>
      {!readOnly && (
        <button
          type="button"
          className="add-slide"
          onClick={() => onAddSlide({ after: [currentPath[0] ?? slides.length - 1] })}
        >
          + Slide
        </button>
      )}
    </nav>
  );
}
