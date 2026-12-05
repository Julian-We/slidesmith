import { useState } from 'react';

/** Which page of a PDF with several pages to import as an image. */
export function PdfPageDialog(props: {
  name: string;
  pages: number;
  onDone: (page: number | null) => void;
}) {
  const [page, setPage] = useState('1');
  const n = Number(page);
  const valid = Number.isInteger(n) && n >= 1 && n <= props.pages;
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && props.onDone(null)}
    >
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Import PDF page"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) props.onDone(n);
        }}
        onKeyDown={(e) => e.key === 'Escape' && props.onDone(null)}
      >
        <h2>Import PDF page</h2>
        <p className="small">
          {props.name} has {props.pages} pages. Which one should go on the slide?
        </p>
        <label className="field">
          <span>Page</span>
          <input
            autoFocus
            type="number"
            min={1}
            max={props.pages}
            value={page}
            onChange={(e) => setPage(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button type="button" onClick={() => props.onDone(null)}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!valid}>
            Import
          </button>
        </div>
      </form>
    </div>
  );
}
