/**
 * Updating the deck's `lib/` (Phase 8b-3): the banner when slidesmith has newer versions of its
 * own unchanged files, the Setup group, and the update dialog (edited or foreign files only when
 * ticked). The update is one undo step; the server keeps the old files.
 */
import { useState } from 'react';
import type { LibStatus } from '../api';
import type { DeckSession } from '../session/DeckSession';

const NAMES: Record<string, string> = {
  reveal: 'reveal.js',
  katex: 'KaTeX',
  'svg-anim': 'svg-anim',
};
/** versions.json keys per lib/ folder. */
const VERSION_KEYS: Record<string, string> = {
  reveal: 'reveal.js',
  katex: 'katex',
  'svg-anim': 'svg-anim',
};
const NOT_NOW_KEY = 'slidesmith.libNotNow';

const packageOf = (path: string) => path.split('/')[0] ?? path;

/** "reveal.js 6.0.1 → 6.0.2", "svg-anim (newer build)" for the packages with these files. */
export function libChanges(status: LibStatus, paths: string[]): string[] {
  const packages = [...new Set(paths.map(packageOf))];
  return packages.map((p) => {
    const name = NAMES[p] ?? p;
    const key = VERSION_KEYS[p] ?? p;
    const from = status.deck?.[key];
    const to = status.bundled[key];
    if (from && to && from !== to) return `${name} ${from} → ${to}`;
    return `${name} (newer build)`;
  });
}

/** Breaking version steps: a new major, or a new minor of a 0.x version. */
export function majorChanges(status: LibStatus, paths: string[]): string[] {
  const out: string[] = [];
  for (const p of new Set(paths.map(packageOf))) {
    const key = VERSION_KEYS[p] ?? p;
    const from = status.deck?.[key]?.split('.').map(Number);
    const to = status.bundled[key]?.split('.').map(Number);
    if (!from || !to || from.some(Number.isNaN) || to.some(Number.isNaN)) continue;
    const breaking = from[0] !== to[0] || (from[0] === 0 && from[1] !== to[1]);
    if (breaking) out.push(`${NAMES[p] ?? p} ${status.deck![key]} → ${status.bundled[key]}`);
  }
  return out;
}

const outdatedPaths = (s: LibStatus) =>
  s.files.filter((f) => f.status === 'outdated').map((f) => f.path);

function readNotNow(hostPath: string): string | null {
  try {
    const map = JSON.parse(localStorage.getItem(NOT_NOW_KEY) ?? '{}') as Record<string, string>;
    return map[hostPath] ?? null;
  } catch {
    return null;
  }
}

function writeNotNow(hostPath: string, fingerprint: string) {
  try {
    const map = JSON.parse(localStorage.getItem(NOT_NOW_KEY) ?? '{}') as Record<string, string>;
    map[hostPath] = fingerprint;
    localStorage.setItem(NOT_NOW_KEY, JSON.stringify(map));
  } catch {
    // not remembered
  }
}

/** Banner: older slidesmith files in lib/ (until "Not now" for these bundled files). */
export function LibBanner(props: {
  status: LibStatus | null;
  hostPath: string;
  readOnly: boolean;
  onOpen: () => void;
}) {
  const { status, hostPath } = props;
  const [dismissed, setDismissed] = useState(() => readNotNow(hostPath));
  if (!status || props.readOnly) return null;
  const outdated = outdatedPaths(status);
  if (!outdated.length || dismissed === status.fingerprint) return null;
  return (
    <div className="banner info" role="status" data-testid="lib-banner">
      <span>
        This deck&apos;s <code>lib/</code> has older slidesmith files:{' '}
        {libChanges(status, outdated).join(', ')}.
      </span>
      <button type="button" className="primary" onClick={props.onOpen}>
        Update lib/…
      </button>
      <button
        type="button"
        onClick={() => {
          writeNotNow(hostPath, status.fingerprint);
          setDismissed(status.fingerprint);
        }}
      >
        Not now
      </button>
    </div>
  );
}

/** Setup → "Deck files (lib/)": status line and the dialog button. */
export function LibSetup(props: {
  status: LibStatus | null;
  readOnly: boolean;
  onOpen: () => void;
}) {
  const { status } = props;
  if (!status) return <p className="small muted">Checking…</p>;
  const c = status.counts;
  const versions = ['reveal.js', 'katex', 'svg-anim']
    .filter((k) => status.bundled[k])
    .map((k) => `${k === 'katex' ? 'KaTeX' : k} ${status.bundled[k]}`)
    .join(', ');
  const parts: string[] = [];
  if (c.outdated) parts.push(`${c.outdated} older ${c.outdated === 1 ? 'file' : 'files'}`);
  if (c.edited + c.different)
    parts.push(
      `${c.edited + c.different} ${c.edited + c.different === 1 ? 'file differs' : 'files differ'} from slidesmith’s`,
    );
  if (c.missing) parts.push(`${c.missing} missing (only needed if the deck uses them)`);
  return (
    <>
      <p className="small" data-testid="lib-setup-status">
        {parts.length ? `${parts.join(', ')}.` : `Up to date (${versions}).`}
      </p>
      <button type="button" disabled={props.readOnly} onClick={props.onOpen}>
        Check for updates…
      </button>
    </>
  );
}

/** The update dialog. */
export function LibUpdateDialog(props: {
  session: DeckSession;
  status: LibStatus;
  onClose: () => void;
}) {
  const { status, session } = props;
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ changed: number } | { error: string } | null>(null);
  const outdated = outdatedPaths(status);
  const differing = status.files.filter((f) => f.status === 'edited' || f.status === 'different');
  const missing = status.files.filter((f) => f.status === 'missing');
  const affected = [...outdated, ...ticked, ...missing.map((f) => f.path)];
  const majors = majorChanges(status, affected);
  const nothing = !outdated.length && !missing.length && !ticked.size;

  const update = async () => {
    setBusy(true);
    try {
      setResult({ changed: await session.updateLib([...ticked]) });
      setTicked(new Set());
    } catch (e) {
      setResult({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <form
        className="modal lib-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Update lib/"
        onSubmit={(e) => {
          e.preventDefault();
          void update();
        }}
        onKeyDown={(e) => e.key === 'Escape' && props.onClose()}
      >
        <h2>
          Update <code>lib/</code>
        </h2>
        <p className="small muted">
          The deck&apos;s <code>lib/</code> folder holds the reveal.js, KaTeX and svg-anim files it
          loads, so it works offline. <code>index.html</code> is not changed.
        </p>
        {outdated.length > 0 ? (
          <p data-testid="lib-changes">
            Newer slidesmith files: {libChanges(status, outdated).join(', ')} ({outdated.length}{' '}
            {outdated.length === 1 ? 'file' : 'files'}).
          </p>
        ) : (
          <p>slidesmith&apos;s own files in this deck are up to date.</p>
        )}
        {missing.length > 0 && (
          <p className="small muted">
            {missing.length} missing {missing.length === 1 ? 'file is' : 'files are'} added too.
          </p>
        )}
        {majors.length > 0 && (
          <p className="warning small" role="alert">
            New major version ({majors.join(', ')}): this may change how slides look. Check them
            after updating; Undo restores the old files.
          </p>
        )}
        {differing.length > 0 && (
          <fieldset className="lib-differing">
            <legend>
              These files differ from every version slidesmith copied (edited by hand, or from
              elsewhere). They are kept unless you tick them:
            </legend>
            {differing.map((f) => (
              <label key={f.path}>
                <input
                  type="checkbox"
                  checked={ticked.has(f.path)}
                  onChange={(e) => {
                    const next = new Set(ticked);
                    if (e.target.checked) next.add(f.path);
                    else next.delete(f.path);
                    setTicked(next);
                  }}
                />{' '}
                <code>lib/{f.path}</code>{' '}
                <span className="muted small">
                  ({f.status === 'edited' ? 'edited' : 'not from slidesmith'})
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {result && 'changed' in result && (
          <p className="small" role="status">
            {result.changed
              ? `Updated ${result.changed} ${result.changed === 1 ? 'file' : 'files'}. Undo restores the previous ones.`
              : 'Nothing to update.'}
          </p>
        )}
        {result && 'error' in result && (
          <p className="warning small" role="alert">
            The update failed: {result.error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={props.onClose}>
            {result && 'changed' in result ? 'Close' : 'Cancel'}
          </button>
          <button type="submit" className="primary" disabled={busy || nothing}>
            Update
          </button>
        </div>
      </form>
    </div>
  );
}
