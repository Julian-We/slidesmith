import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { getSlideAt, outerHtmlOf } from '@slidesmith/deck-core';
import { PreviewController, type PreviewState } from '../preview/PreviewController';
import type { SelectionCommands, SelectionInfo } from '../preview/SelectionController';
import type { DeckSession, SessionSnapshot } from '../session/DeckSession';
import { Banners } from './Banners';
import { SelectionBar } from './SelectionBar';
import { SlideList } from './SlideList';
import { Toolbar } from './Toolbar';

const HtmlEditor = lazy(() => import('./HtmlEditor'));

interface Props {
  session: DeckSession;
  snap: SessionSnapshot;
}

function isTextInput(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor');
}

const NO_SELECTION: SelectionInfo = { count: 0, single: null, canZOrder: false };

export function Editor({ session, snap }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const controllerRef = useRef<PreviewController | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ kind: 'loading' });
  const [selection, setSelection] = useState<SelectionInfo>(NO_SELECTION);
  const [htmlOpen, setHtmlOpen] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const addImages = (files: File[], at?: { x: number; y: number }) => {
    setUploadError(null);
    controllerRef.current?.addImages(files, at).catch((err: unknown) => {
      setUploadError(err instanceof Error ? err.message : String(err));
    });
  };

  useEffect(() => {
    const controller = new PreviewController(iframeRef.current!, session);
    controller.onState = setPreview;
    controller.onSelection = setSelection;
    controller.onImageFiles = (files, at) => addImages(files, at);
    controllerRef.current = controller;
    void controller.rebuild();
    return () => controller.dispose();
  }, [session]);

  // Shortcuts when the focus is in the editor UI rather than in the preview.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextInput(e.target)) return;
      const controller = controllerRef.current;
      const inSidebar = !!(e.target as Element | null)?.closest?.('.slide-list');
      if (!(e.metaKey || e.ctrlKey)) {
        if (!inSidebar && controller?.handleSelectionKey(e)) e.preventDefault();
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        void session.saveNow();
      } else if (key === 'z' || key === 'y') {
        e.preventDefault();
        controller?.commit();
        if (key === 'y' || e.shiftKey) session.redo();
        else session.undo();
      } else if (!inSidebar && controller?.handleSelectionKey(e)) {
        e.preventDefault();
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTextInput(e.target)) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith('image/'),
      );
      if (files.length) {
        e.preventDefault();
        addImages(files);
      }
    };
    const onFocus = () => void session.checkExternalChange();
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('focus', onFocus);
    };
  }, [session]);

  const commit = () => controllerRef.current?.commit();

  const present = async () => {
    controllerRef.current?.stopEditing();
    await session.saveNow();
    window.open('/deck/index.html', '_blank', 'noopener');
  };

  const currentSlide = session.doc ? getSlideAt(session.doc, snap.currentPath) : null;
  // Commands read the controller when they run (it is created in an effect).
  const commands = useMemo<SelectionCommands>(
    () => ({
      setFields: (f) => controllerRef.current?.selection.setFields(f),
      align: (edge) => controllerRef.current?.selection.align(edge),
      zOrder: (op) => controllerRef.current?.selection.zOrder(op),
      duplicate: () => controllerRef.current?.selection.duplicate(),
      remove: () => controllerRef.current?.selection.remove(),
      setAlt: (alt) => controllerRef.current?.selection.setAlt(alt),
    }),
    [],
  );

  return (
    <div className="app">
      <Toolbar
        snap={snap}
        htmlOpen={htmlOpen}
        onUndo={() => {
          commit();
          session.undo();
        }}
        onRedo={() => {
          commit();
          session.redo();
        }}
        onTextBox={() => controllerRef.current?.addTextBox()}
        onImages={(files) => addImages(files)}
        onToggleHtml={() => {
          controllerRef.current?.stopEditing();
          setHtmlOpen((v) => !v);
        }}
        onPresent={() => void present()}
      />
      <Banners
        session={session}
        snap={snap}
        preview={preview}
        uploadError={uploadError}
        onDismissUploadError={() => setUploadError(null)}
      />
      <div className={`workspace${htmlOpen ? ' with-html' : ''}`}>
        <SlideList
          session={session}
          slides={snap.slides}
          currentPath={snap.currentPath}
          leafCount={snap.leafCount}
          readOnly={snap.readOnly}
          onSelect={(path) => session.navigate(path)}
        />
        <main className="stage-column">
          {!snap.readOnly && <SelectionBar info={selection} selection={commands} />}
          <div
            className="stage"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const files = Array.from(e.dataTransfer.files).filter((f) =>
                f.type.startsWith('image/'),
              );
              if (files.length) addImages(files);
            }}
          >
            <iframe ref={iframeRef} title="Slide preview" className="preview-frame" />
            {preview.kind === 'loading' && <div className="stage-overlay">Loading preview…</div>}
          </div>
        </main>
        {htmlOpen && currentSlide && (
          <Suspense fallback={<aside className="html-panel">Loading editor…</aside>}>
            <HtmlEditor
              key={`${snap.currentPath.join('.')}@${snap.revision}`}
              label={`Slide ${snap.currentPath.map((n) => n + 1).join('.')}`}
              initial={outerHtmlOf(currentSlide)}
              readOnly={snap.readOnly}
              onApply={(html) => session.replaceSlide(snap.currentPath, html)}
              onClose={() => setHtmlOpen(false)}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
