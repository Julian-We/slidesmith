import { useState } from 'react';
import { readScale, SCALE_UNITS } from '@slidesmith/deck-core';
import type { DeckSession } from '../../session/DeckSession';
import type { SelectionCommands } from '../../preview/SelectionController';
import { Group } from './fields';

interface Props {
  session: DeckSession;
  selection: SelectionCommands;
  /** The selected image or inline SVG (deck element). */
  el: Element;
  revision: number;
  /** Measure two points on the slide; `done` gets their distance (canvas px) or null. */
  onMeasure: (done: (distance: number | null) => void) => boolean;
}

/**
 * Design → Image scale: calibrate an image (measure a known distance on it) so scale bars drawn on
 * it get their length from the value typed in.
 */
export function ScaleGroup({ session, selection, el, onMeasure }: Props) {
  const scale = readScale(el);
  const [measuring, setMeasuring] = useState(false);
  const [distance, setDistance] = useState<number | null>(null);
  const [value, setValue] = useState('100');
  const [unit, setUnit] = useState(scale?.unit ?? 'µm');
  const start = () => {
    setDistance(null);
    if (
      onMeasure((d) => {
        setMeasuring(false);
        setDistance(d && d > 0 ? d : null);
      })
    ) {
      setMeasuring(true);
    }
  };
  const apply = () => {
    const v = Number(value.replace(',', '.'));
    if (!distance || !(v > 0)) return;
    selection.setScale(el, unit.trim() || 'µm', v, distance);
    setDistance(null);
  };
  return (
    <Group title="Image scale">
      {scale ? (
        <p className="small" data-testid="image-scale">
          Width: {Number(scale.width.toPrecision(4))} {scale.unit} (key {scale.key}). Scale bars
          drawn on it are linked to it.
        </p>
      ) : (
        <p className="muted small">
          Calibrate the image to add scale bars with a real length (e.g. µm).
        </p>
      )}
      {measuring && (
        <p className="small" role="status">
          Click both ends of a feature of known length (Shift: 45°, Esc cancels).
        </p>
      )}
      {distance !== null ? (
        <div className="scale-form" role="group" aria-label="Measured distance">
          <span className="small">That distance ({Math.round(distance)} px) is</span>
          <input
            aria-label="Real distance"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && apply()}
            autoFocus
          />
          <input
            aria-label="Unit"
            list="ss-scale-units"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && apply()}
          />
          <datalist id="ss-scale-units">
            {SCALE_UNITS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
          <button type="button" className="small primary" onClick={apply}>
            Set
          </button>
          <button type="button" className="small" onClick={() => setDistance(null)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="button-row">
          <button type="button" className="small" disabled={measuring} onClick={start}>
            {scale ? 'Set scale again…' : 'Set scale…'}
          </button>
          {scale && (
            <button type="button" className="small" onClick={() => session.clearScale(el)}>
              Clear scale
            </button>
          )}
        </div>
      )}
    </Group>
  );
}
