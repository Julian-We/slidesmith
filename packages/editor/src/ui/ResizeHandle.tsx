import { useRef, type RefObject } from 'react';

interface Props {
  /** Accessible name, e.g. "Resize slide list". */
  label: string;
  /** Which edge: the slide list's right edge grows to the right, the right column's left edge
   *  grows to the left. */
  side: 'list' | 'right';
  /** The element whose CSS variable is set live while dragging. */
  target: RefObject<HTMLElement | null>;
  variable: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  /** The final width (on release, keyboard step or double-click). */
  onCommit: (width: number) => void;
}

/**
 * A draggable column edge (Phase 9b). While dragging only a CSS variable on `target` changes (no
 * React render per frame); the width is committed on release. Keyboard: arrows ±16 px (Shift ±64),
 * Home/End = min/max; double-click resets.
 */
export function ResizeHandle(props: Props) {
  const drag = useRef<{ x: number; start: number; last: number } | null>(null);
  const clamp = (v: number) => Math.round(Math.min(props.max, Math.max(props.min, v)));
  const sign = props.side === 'list' ? 1 : -1;
  const end = (el: HTMLElement, pointerId: number) => {
    const d = drag.current;
    drag.current = null;
    document.documentElement.classList.remove('ss-resizing');
    if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId);
    if (d && d.last !== d.start) props.onCommit(d.last);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={props.value}
      aria-valuemin={props.min}
      aria-valuemax={props.max}
      tabIndex={0}
      className={`resize-handle ${props.side}`}
      data-tip={props.label}
      data-tip-detail="Drag; double-click resets"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, start: props.value, last: props.value };
        // The preview iframe would swallow pointer events over it.
        document.documentElement.classList.add('ss-resizing');
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.last = clamp(d.start + sign * (e.clientX - d.x));
        props.target.current?.style.setProperty(props.variable, `${d.last}px`);
      }}
      onPointerUp={(e) => end(e.currentTarget, e.pointerId)}
      onPointerCancel={(e) => end(e.currentTarget, e.pointerId)}
      onDoubleClick={() => props.onCommit(clamp(props.defaultValue))}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        let next: number | null = null;
        if (e.key === 'ArrowRight') next = props.value + sign * step;
        else if (e.key === 'ArrowLeft') next = props.value - sign * step;
        else if (e.key === 'Home') next = props.min;
        else if (e.key === 'End') next = props.max;
        if (next === null) return;
        e.preventDefault();
        props.onCommit(clamp(next));
      }}
    />
  );
}
