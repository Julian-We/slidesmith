/**
 * Setup → Slide size (Phase 8b-4): the current size, and a dialog to change it. Positioned
 * content on every slide is scaled to the new size (one undo step).
 */
import { useState } from 'react';
import {
  presetOf,
  SLIDE_SIZE_MAX,
  SLIDE_SIZE_MIN,
  SLIDE_SIZE_PRESETS,
  type SlideSize,
  type SlideSizeInfo,
} from '@slidesmith/deck-core';
import type { DeckSession } from '../session/DeckSession';

export function slideSizeLabel(size: SlideSize, explicit = true): string {
  if (!explicit) return `${size.width}×${size.height} (reveal.js default)`;
  const preset = presetOf(size);
  return `${preset ? preset.label : 'Custom'} · ${size.width}×${size.height}`;
}

/** The row in Setup → Deck. */
export function SlideSizeRow(props: {
  info: SlideSizeInfo;
  readOnly: boolean;
  onChange: () => void;
}) {
  const { info } = props;
  return (
    <div className="slide-size-row">
      <span className="small">Slide size</span>
      {info.ok ? (
        <>
          <span data-testid="slide-size">{slideSizeLabel(info, info.explicit)}</span>
          <button type="button" disabled={props.readOnly} onClick={props.onChange}>
            Change…
          </button>
        </>
      ) : (
        <span className="muted small">{info.reason}</span>
      )}
    </div>
  );
}

export function SlideSizeDialog(props: {
  session: DeckSession;
  current: SlideSize;
  onClose: () => void;
}) {
  const { current, session } = props;
  const currentPreset = presetOf(current);
  const [choice, setChoice] = useState<string>(currentPreset?.id ?? 'custom');
  const [w, setW] = useState(String(current.width));
  const [h, setH] = useState(String(current.height));
  const [error, setError] = useState<string | null>(null);

  const preset = SLIDE_SIZE_PRESETS.find((p) => p.id === choice);
  const size: SlideSize = preset
    ? { width: preset.width, height: preset.height }
    : { width: Number(w), height: Number(h) };
  const valid = [size.width, size.height].every(
    (n) => Number.isInteger(n) && n >= SLIDE_SIZE_MIN && n <= SLIDE_SIZE_MAX,
  );
  const same = size.width === current.width && size.height === current.height;
  const positioned = session.positionedSlideCount();

  const apply = () => {
    const reason = session.setSlideSize(size);
    if (reason) setError(reason);
    else props.onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <form
        className="modal small-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Slide size"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !same) apply();
        }}
        onKeyDown={(e) => e.key === 'Escape' && props.onClose()}
      >
        <h2>Slide size</h2>
        <p className="small muted">
          Now {slideSizeLabel(current)}. Presets keep the short side at 1080 px, so text sizes fit
          every one of them.
        </p>
        <fieldset className="radio-list">
          <legend className="sr-only">Size</legend>
          {SLIDE_SIZE_PRESETS.map((p) => (
            <label key={p.id}>
              <input
                type="radio"
                name="slide-size"
                checked={choice === p.id}
                onChange={() => setChoice(p.id)}
              />{' '}
              {p.label} <span className="muted small">{`${p.width}×${p.height}`}</span>
            </label>
          ))}
          <label>
            <input
              type="radio"
              name="slide-size"
              checked={choice === 'custom'}
              onChange={() => setChoice('custom')}
            />{' '}
            Custom
          </label>
          {choice === 'custom' && (
            <div className="size-fields">
              <label>
                <span className="small">Width</span>
                <input
                  type="number"
                  min={SLIDE_SIZE_MIN}
                  max={SLIDE_SIZE_MAX}
                  step={1}
                  value={w}
                  onChange={(e) => setW(e.target.value)}
                />
              </label>
              <span aria-hidden="true">×</span>
              <label>
                <span className="small">Height</span>
                <input
                  type="number"
                  min={SLIDE_SIZE_MIN}
                  max={SLIDE_SIZE_MAX}
                  step={1}
                  value={h}
                  onChange={(e) => setH(e.target.value)}
                />
              </label>
              <span className="small muted">px</span>
            </div>
          )}
        </fieldset>
        {!valid && (
          <p className="warning small" role="alert">
            Width and height must be whole pixels from {SLIDE_SIZE_MIN} to {SLIDE_SIZE_MAX}.
          </p>
        )}
        {valid && !same && (
          <p className="small" data-testid="slide-size-summary">
            {positioned
              ? `${positioned} ${positioned === 1 ? 'slide has' : 'slides have'} positioned elements; they are scaled to the new size (pictures keep their proportions). Text sizes stay the same.`
              : 'No slide has positioned elements; slides re-flow to the new size.'}{' '}
            Undo restores the old size.
          </p>
        )}
        {error && (
          <p className="warning small" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!valid || same}>
            Apply
          </button>
        </div>
      </form>
    </div>
  );
}
