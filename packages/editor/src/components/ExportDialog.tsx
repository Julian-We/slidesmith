import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { IconButton } from '../ui/IconButton';
import type { ExportWarning, ExportWarningKind, PrintOptions } from '@slidesmith/deck-core';
import {
  buildExport,
  cleanBaseName,
  downloadBlob,
  exportBlob,
  formatBytes,
  openPrintView,
  type BuiltExport,
  type ExportKind,
  type FileExportKind,
} from '../export/run-export';

/** Toolbar "Export ▾". */
export function ExportMenu({ onExport }: { onExport: (kind: ExportKind) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  const pick = (kind: ExportKind) => {
    setOpen(false);
    onExport(kind);
  };
  return (
    <div className="menu-anchor" ref={root}>
      <IconButton
        icon={Download}
        trailing={ChevronDown}
        label="Export"
        showLabel
        detail="Export the deck to open without slidesmith"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div className="menu export-menu" role="menu" aria-label="Export">
          <button type="button" role="menuitem" onClick={() => pick('folder')}>
            <strong>Offline folder (.zip)…</strong>
            <span className="muted small">index.html with lib/, theme and the assets it uses</span>
          </button>
          <button type="button" role="menuitem" onClick={() => pick('single')}>
            <strong>Single HTML file…</strong>
            <span className="muted small">Everything inlined in one file, easy to send</span>
          </button>
          <button type="button" role="menuitem" onClick={() => pick('pdf')}>
            <strong>PDF (print)…</strong>
            <span className="muted small">The browser’s Print dialog: Save as PDF</span>
          </button>
        </div>
      )}
    </div>
  );
}

const GROUPS: { kind: ExportWarningKind; text: string }[] = [
  { kind: 'missing', text: 'Missing files (left out):' },
  { kind: 'outside', text: 'Outside the deck folder (can’t be included, kept as links):' },
  { kind: 'external', text: 'Needs internet (kept as links):' },
  {
    kind: 'not-inlined',
    text: 'Can’t be inlined into one file (still separate files, use the folder export):',
  },
  { kind: 'reveal-unbundled', text: 'No bundled copy, still loaded from its old place:' },
];

function Warnings({ built }: { built: BuiltExport }) {
  const by = (kind: ExportWarningKind) => built.warnings.filter((w) => w.kind === kind);
  const items: ReactNode[] = [];
  const large = by('large')[0];
  if (large) {
    items.push(
      <li key="large">
        The file is {formatBytes(Number(large.detail))}, so it may open slowly and be too big to
        mail. Largest parts:{' '}
        {built.largest.map((f) => `${f.path} (${formatBytes(f.size)})`).join(', ')}. The folder
        export suits big decks better.
      </li>,
    );
  }
  for (const w of by('math-online')) {
    items.push(
      <li key={`math-${w.detail}`}>
        Math is rendered with {w.detail} loaded from the internet (the deck’s math plugin isn’t set
        up for the bundled KaTeX).
      </li>,
    );
  }
  for (const w of by('math-plugin-kept')) {
    items.push(
      <li key="math-kept">
        Math is pre-rendered, but the math plugin couldn’t be removed ({w.detail}); it will report
        errors in the browser console.
      </li>,
    );
  }
  for (const g of GROUPS) {
    const list: ExportWarning[] = by(g.kind);
    if (!list.length) continue;
    items.push(
      <li key={g.kind}>
        {g.text}
        <ul>
          {list.map((w) => (
            <li key={w.detail}>
              <code>{w.detail}</code>
            </li>
          ))}
        </ul>
      </li>,
    );
  }
  if (!items.length) return null;
  return (
    <div className="warning export-warnings" role="alert">
      <ul>{items}</ul>
    </div>
  );
}

interface DialogProps {
  kind: ExportKind;
  /** The deck as saved. */
  html: string;
  defaultName: string;
  onClose: () => void;
}

/** The export dialog for `kind`. */
export function ExportDialog(props: DialogProps) {
  if (props.kind === 'pdf') return <PrintDialog html={props.html} onClose={props.onClose} />;
  return <FileExportDialog {...props} kind={props.kind} />;
}

const PDF_OPTIONS_KEY = 'slidesmith.pdfOptions';

function storedPdfOptions(): PrintOptions {
  try {
    const v = JSON.parse(localStorage.getItem(PDF_OPTIONS_KEY) ?? '{}') as Partial<PrintOptions>;
    return { separateFragments: v.separateFragments === true, notes: v.notes === true };
  } catch {
    return { separateFragments: false, notes: false };
  }
}

/** PDF: options, browser tips, and a button that opens the print view in a new tab. */
function PrintDialog(props: { html: string; onClose: () => void }) {
  const [options, setOptions] = useState(storedPdfOptions);
  const [result, setResult] = useState<'opened' | 'blocked' | { error: string } | null>(null);
  const change = (patch: Partial<PrintOptions>) => {
    const next = { ...options, ...patch };
    setOptions(next);
    setResult(null);
    try {
      localStorage.setItem(PDF_OPTIONS_KEY, JSON.stringify(next));
    } catch {
      // private mode: not remembered
    }
  };
  const open = () => {
    try {
      setResult(openPrintView(props.html, options));
    } catch (e) {
      setResult({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <form
        className="modal export-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Export PDF"
        onSubmit={(e) => {
          e.preventDefault();
          open();
        }}
        onKeyDown={(e) => e.key === 'Escape' && props.onClose()}
      >
        <h2>Export PDF</h2>
        <p className="small muted">
          Opens the slides as pages in a new tab (reveal.js’s print layout) and then the browser’s
          Print dialog: choose “Save as PDF”. Pages have the size of the slides.
        </p>
        <fieldset className="pdf-pages">
          <legend>Pages</legend>
          <label>
            <input
              type="radio"
              name="pdf-pages"
              checked={!options.separateFragments}
              onChange={() => change({ separateFragments: false })}
            />{' '}
            One page per slide (all build steps shown)
          </label>
          <label>
            <input
              type="radio"
              name="pdf-pages"
              checked={options.separateFragments}
              onChange={() => change({ separateFragments: true })}
            />{' '}
            One page per build step (fragments and SVG animation steps)
          </label>
        </fieldset>
        <label className="pdf-notes">
          <input
            type="checkbox"
            checked={options.notes}
            onChange={(e) => change({ notes: e.target.checked })}
          />{' '}
          Include speaker notes (on a page after each slide)
        </label>
        <ul className="small muted pdf-tips">
          <li>Chrome or Edge give the best result.</li>
          <li>
            In the Print dialog set Margins to “None”, and turn on “Background graphics” if
            backgrounds are missing.
          </li>
        </ul>
        {result === 'opened' && (
          <p className="small" role="status">
            The print view opened in a new tab.
          </p>
        )}
        {result === 'blocked' && (
          <p className="warning small" role="alert">
            The browser blocked the new tab. Allow pop-ups for this page and try again.
          </p>
        )}
        {result && typeof result === 'object' && (
          <p className="warning small" role="alert">
            {result.error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={props.onClose}>
            Close
          </button>
          <button type="submit" className="primary" autoFocus>
            Open print view
          </button>
        </div>
      </form>
    </div>
  );
}

/** Build an export, show what's in it and download it. */
function FileExportDialog(props: DialogProps & { kind: FileExportKind }) {
  const { kind } = props;
  const [name, setName] = useState(props.defaultName);
  const [built, setBuilt] = useState<BuiltExport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    buildExport(kind, props.html).then(
      (b) => live && setBuilt(b),
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [kind, props.html]);
  const base = cleanBaseName(name) || 'slides';
  const ext = kind === 'folder' ? '.zip' : '.html';
  const download = async () => {
    if (!built) return;
    setBusy(true);
    try {
      downloadBlob(await exportBlob(built, base), `${base}${ext}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const title = kind === 'folder' ? 'Export offline folder' : 'Export single HTML file';
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <form
        className="modal export-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          void download();
        }}
        onKeyDown={(e) => e.key === 'Escape' && props.onClose()}
      >
        <h2>{title}</h2>
        <p className="small muted">
          {kind === 'folder'
            ? 'A .zip with one folder: unzip it anywhere and open index.html. Works offline, without slidesmith.'
            : 'One .html file with styles, scripts, fonts and pictures inside. Works offline, without slidesmith; math is pre-rendered.'}
        </p>
        <label className="field">
          <span>File name</span>
          <span className="export-name">
            <input
              aria-label="File name"
              value={name}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
            <span className="muted">{ext}</span>
          </span>
        </label>
        {!built && !error && (
          <p className="small" role="status">
            Collecting files…
          </p>
        )}
        {error && (
          <p className="warning small" role="alert">
            The export failed: {error}
          </p>
        )}
        {built && (
          <>
            <p className="small" data-testid="export-summary">
              {kind === 'folder'
                ? `${built.files?.size ?? 0} files, ${formatBytes(built.size)} before compression.`
                : `${formatBytes(built.size)}.`}
            </p>
            <Warnings built={built} />
          </>
        )}
        <div className="modal-actions">
          <button type="button" onClick={props.onClose}>
            Close
          </button>
          <button type="submit" className="primary" disabled={!built || busy}>
            Download
          </button>
        </div>
      </form>
    </div>
  );
}
