import { useState } from 'react';
import type { DeckSession } from '../../session/DeckSession';
import { Group } from './fields';

/** Design tab, for an `<img>` showing a TIFF: only Safari can display it; offer a PNG copy. */
export function TiffGroup({ session, el }: { session: DeckSession; el: Element }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Group title="TIFF image">
      <p className="small">
        Only Safari shows TIFF images; Chrome and Firefox (and the slidesmith editor in them) show
        nothing. Convert it to PNG: the original .tif stays in assets/.
      </p>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="button-row">
        <button
          type="button"
          className="small primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            session
              .convertTiffImage(el)
              .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? 'Converting…' : 'Convert to PNG'}
        </button>
      </div>
    </Group>
  );
}
