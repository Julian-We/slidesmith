import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import {
  formatSlide,
  getSlideAt,
  innerHtmlOf,
  lineIndent,
  outerHtmlOf,
  readMathBlock,
  serializeDeck,
  slidePath,
  slideTitle,
  type PluginStatus,
} from '@slidesmith/deck-core';
import { api } from '../api';
import { PreviewController, type PreviewState } from '../preview/PreviewController';
import { SlideThumbnails } from '../preview/SlideThumbnails';
import { AiSession } from '../session/AiSession';
import { AiContext } from './ai/context';
import { SuggestionBar } from './SuggestionBar';
import type { SelectionCommands, SelectionInfo } from '../preview/SelectionController';
import type { DeckSession, SessionSnapshot } from '../session/DeckSession';
import { Banners } from './Banners';
import { MathDialog } from './MathDialog';
import { NotesPane } from './NotesPane';
import { PluginDialog } from './PluginDialog';
import type { AnimActions } from './inspector/SvgAnimPanel';
import { SaveTemplateDialog } from './SaveTemplateDialog';
import { TemplatePicker } from './TemplatePicker';
import {
  Inspector,
  isInspectorTab,
  rememberTab,
  storedTab,
  type InspectorTab,
} from './inspector/Inspector';
import { RightPanel } from './RightPanel';
import { ShortcutsDialog } from './ShortcutsDialog';
import { ResizeHandle } from '../ui/ResizeHandle';
import { actionForKey, eventKey, getKeymap, type PanelId } from '../ui/hotkeys';
import {
  RAIL_WIDTH,
  WIDTH_LIMITS,
  fitWidths,
  getWidths,
  setWidth,
  subscribeWidths,
  thumbWidth,
} from '../ui/layout';
import { SlideList } from './SlideList';
import type { ShapeTool } from './ShapeMenu';
import type { ShapePresetId } from '@slidesmith/deck-core';
import { Toolbar, type Panel } from './Toolbar';
import { TemplateBar } from './TemplateBar';
import { IMAGE_ACCEPT, isImportableImage } from '../image-import';
import { PdfPageDialog } from './PdfPageDialog';
import { ExportDialog } from './ExportDialog';
import { LibUpdateDialog } from './LibUpdate';
import { SlideSizeDialog } from './SlideSizeDialog';
import { exportBaseName, type ExportKind } from '../export/run-export';

const HtmlEditor = lazy(() => import('./HtmlEditor'));
const CssEditor = lazy(() => import('./CssEditor'));
const ThemePanel = lazy(() => import('./ThemePanel'));
const CodePanel = lazy(() => import('./CodePanel'));

type AddWhere = { after: number[] } | { below: number[] };

interface Props {
  session: DeckSession;
  snap: SessionSnapshot;
}

function isTextInput(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor');
}

const INSPECTOR_KEY = 'slidesmith.inspectorOpen';

function storedInspectorOpen(): boolean {
  try {
    return localStorage.getItem(INSPECTOR_KEY) !== '0';
  } catch {
    return true;
  }
}

/** The HTML editor's "Format": one element per line inside the slide(s), text untouched. */
function formatSlidesHtml(text: string, indent: string): string {
  const doc = document.implementation.createHTMLDocument('');
  const host = doc.createElement('div');
  host.innerHTML = text; // inert document: nothing loads or runs
  for (const section of Array.from(host.children)) {
    if (section.localName === 'section') formatSlide(section, indent);
  }
  return innerHtmlOf(host);
}

const NO_SELECTION: SelectionInfo = {
  count: 0,
  elements: [],
  single: null,
  canZOrder: false,
  fragment: { effect: null, isList: false, oneByOne: false },
};

/** CSS variables that give the preview frame the deck's slide ratio (16:9 when unknown). */
function slideRatioStyle(size: SessionSnapshot['slideSize']): CSSProperties {
  const { width, height } = size.ok ? size : { width: 1920, height: 1080 };
  return {
    '--ss-slide-ratio': String(width / height),
    '--ss-slide-aspect': `${width} / ${height}`,
  } as CSSProperties;
}

export function Editor({ session, snap: realSnap }: Props) {
  // While an AI suggestion is shown, or the server is gone, the deck is locked: the UI behaves
  // as read-only.
  const snap = useMemo(
    () =>
      realSnap.locked || realSnap.connection === 'lost'
        ? { ...realSnap, readOnly: true }
        : realSnap,
    [realSnap],
  );
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const controllerRef = useRef<PreviewController | null>(null);
  const [ai] = useState(() => new AiSession(api, session));
  useEffect(() => void ai.checkStatus(), [ai]);
  const [preview, setPreview] = useState<PreviewState>({ kind: 'loading' });
  const [thumbnails, setThumbnails] = useState<SlideThumbnails | null>(null);
  const [previewController, setPreviewController] = useState<PreviewController | null>(null);
  const [libDialog, setLibDialog] = useState(false);
  const [sizeDialog, setSizeDialog] = useState(false);
  const [selection, setSelection] = useState<SelectionInfo>(NO_SELECTION);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(storedInspectorOpen);
  const [tab, setTab] = useState<InspectorTab>(storedTab);
  /** The panel to return to when the code panel closes. */
  const codeReturn = useRef<Panel | null>(null);
  /** The current hotkey handler (both windows' keydown listeners call it). */
  const hotkeyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  const [shapeMenuOpen, setShapeMenuOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const imageInput = useRef<HTMLInputElement | null>(null);
  const registerImageInput = useCallback((el: HTMLInputElement | null) => {
    imageInput.current = el;
  }, []);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const widths = useSyncExternalStore(subscribeWidths, getWidths);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [codeTarget, setCodeTarget] = useState<Element | null>(null);
  const [mathEdit, setMathEdit] = useState<{ el: Element | null } | null>(null);
  const [pluginPrompt, setPluginPrompt] = useState<{
    plugin: string;
    purpose: string;
    then: () => void;
  } | null>(null);
  const [picker, setPicker] = useState<AddWhere | null>(null);
  const [saveTemplate, setSaveTemplate] = useState<number[] | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [shapeTool, setShapeTool] = useState<ShapeTool | null>(null);
  const [pointsShape, setPointsShape] = useState<Element | null>(null);
  const placeholderInput = useRef<HTMLInputElement>(null);
  /** `withPlugin('svgAnim', …)` for the stable animation actions below. */
  const withSvgAnimRef = useRef<(then: () => void) => void>((then) => then());

  const [exporting, setExporting] = useState<{ kind: ExportKind; html: string } | null>(null);
  const [pdfAsk, setPdfAsk] = useState<{
    name: string;
    pages: number;
    resolve: (page: number | null) => void;
  } | null>(null);
  useEffect(() => {
    session.setPdfPageChooser(
      (pages, name) => new Promise((resolve) => setPdfAsk({ name, pages, resolve })),
    );
  }, [session]);

  const addImages = (files: File[], at?: { x: number; y: number }) => {
    setUploadError(null);
    controllerRef.current?.addImages(files, at).catch((err: unknown) => {
      setUploadError(err instanceof Error ? err.message : String(err));
    });
  };

  const showInspector = useCallback((open: boolean) => {
    setInspectorOpen(open);
    try {
      localStorage.setItem(INSPECTOR_KEY, open ? '1' : '0');
    } catch {
      // not remembered
    }
  }, []);
  const openCode = useCallback(
    (pre: Element) => {
      setCodeTarget(pre);
      setPanel((cur) => {
        if (cur !== 'code') codeReturn.current = cur;
        return 'code';
      });
      showInspector(true);
    },
    [showInspector],
  );

  useEffect(() => {
    const controller = new PreviewController(iframeRef.current!, session);
    const thumbs = new SlideThumbnails(session, controller);
    controller.onState = (state) => {
      setPreview(state);
      thumbs.previewState(state);
    };
    controller.onSelection = setSelection;
    controller.onImageFiles = (files, at) => addImages(files, at);
    controller.onChooseImage = () => placeholderInput.current?.click();
    controller.onEditCode = (pre) => openCode(pre);
    controller.onHotkey = (e) => hotkeyRef.current(e);
    controller.onEditMath = (el) => setMathEdit({ el });
    controller.onPlaying = setPlaying;
    controller.onShapeTool = setShapeTool;
    controller.onPointsShape = setPointsShape;
    controllerRef.current = controller;
    setThumbnails(thumbs);
    setPreviewController(controller);
    ai.attach(controller);
    // A text edit in progress is committed before the lock when the server goes away, so it is
    // part of the unsaved changes that can be downloaded.
    session.setBeforeConnectionLock(() => {
      controller.stopEditing();
      controller.selection.select([]);
    });
    void controller.rebuild();
    return () => {
      session.setBeforeConnectionLock(null);
      ai.attach(null);
      thumbs.dispose();
      controller.dispose();
    };
  }, [session, ai, openCode]);

  const customCssSaved = useCallback(() => {
    controllerRef.current?.reloadCustomCss();
    thumbnails?.customCssSaved();
  }, [thumbnails]);

  // slidesmith wrote custom.css (theme designer, number style, undo/redo of those).
  const cssRevision = snap.cssRevision;
  useEffect(() => {
    if (cssRevision) customCssSaved();
  }, [cssRevision, customCssSaved]);

  // Shortcuts when the focus is in the editor UI rather than in the preview.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextInput(e.target)) return;
      if (hotkeyRef.current(e)) {
        e.preventDefault();
        return;
      }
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
    const [h = 0, v] = session.getSnapshot().currentPath;
    window.open(`/deck/index.html#/${h}${v !== undefined ? `/${v}` : ''}`, '_blank', 'noopener');
  };

  /** Toolbar Design… / Custom CSS / Edit HTML: open that panel, or close it when shown. */
  const togglePanel = (p: Panel) => {
    controllerRef.current?.stopEditing();
    if (panel === p && inspectorOpen) setPanel(null);
    else {
      setPanel(p);
      showInspector(true);
    }
  };

  /** A rail entry (or its hotkey): show that panel. */
  const selectPanel = (p: PanelId) => {
    controllerRef.current?.stopEditing();
    if (isInspectorTab(p)) {
      setPanel(null);
      setTab(p);
      rememberTab(p);
    } else setPanel(p);
    showInspector(true);
  };
  const panelShown = (p: PanelId) =>
    inspectorOpen && (isInspectorTab(p) ? !panel && tab === p : panel === p);
  const closeCode = () => setPanel(codeReturn.current);

  /** The toolbar button: closes a panel in its place, else shows/hides the inspector. */
  const toggleInspector = () => {
    if (panel) {
      setPanel(null);
      showInspector(true);
    } else showInspector(!inspectorOpen);
  };

  /** Run `then` once the deck loads the plugin (asking to enable the plugins first). */
  const withPlugin = (plugin: keyof PluginStatus, purpose: string, then: () => void) => {
    controllerRef.current?.stopEditing();
    if (session.getSnapshot().plugins[plugin]) then();
    else setPluginPrompt({ plugin, purpose, then });
  };

  useEffect(() => {
    withSvgAnimRef.current = (then) => withPlugin('svgAnim', 'animate SVG groups', then);
  });
  /** Copy a slide with the end state of its SVG animations (measured in the preview). */
  const duplicateWithEndState = useCallback(
    (path: number[]) => {
      const run = () => {
        const c = controllerRef.current;
        const section = session.doc && getSlideAt(session.doc, path);
        if (!c || !section) return;
        const layers = c.endLayers(section);
        if (!layers) {
          setUploadError('The slide’s end state could not be measured. Try again.');
          return;
        }
        const transforms: Record<string, string> = {};
        const stroked: Record<string, number[]> = {};
        for (const [id, layer] of Object.entries(layers)) {
          const el = Array.from(section.querySelectorAll('[id]')).find((e) => e.id === id);
          const t = el && c.layerTransform(el, layer);
          if (t) transforms[id] = t;
          const s = el && c.strokedShapes(el);
          if (s) stroked[id] = s;
        }
        session.duplicateWithEndState(path, layers, transforms, stroked);
      };
      withSvgAnimRef.current(() => {
        controllerRef.current?.stopEditing();
        if (session.getSnapshot().currentPath.join('.') === path.join('.')) run();
        else {
          // Measured on the shown slide (hidden slides have no layout).
          session.navigate(path);
          setTimeout(run, 100);
        }
      });
    },
    [session],
  );
  const animActions = useMemo<AnimActions>(
    () => ({
      withSvgAnim: (then) => withSvgAnimRef.current(then),
      playSlide: () => void controllerRef.current?.playSlide(),
      stopPlaying: () => controllerRef.current?.stopPlaying(),
      previewRun: (runId) => void controllerRef.current?.previewRun(runId),
      editMove: (stepId) => controllerRef.current?.editMoveStep(stepId),
      drawPath: (svg, done) => controllerRef.current?.drawPath(svg, done) ?? false,
      editPath: (path) => controllerRef.current?.editPath(path),
      highlightPath: (path) => controllerRef.current?.highlightPath(path),
      dragLayer: (el, commit) => controllerRef.current?.dragLayer(el, commit),
      layerTransform: (el, layer) => controllerRef.current?.layerTransform(el, layer) ?? null,
      strokedShapes: (el) => controllerRef.current?.strokedShapes(el) ?? null,
      duplicateWithEndState: (section) => {
        const path = slidePath(section);
        if (path) duplicateWithEndState(path);
      },
      playing,
    }),
    [playing, duplicateWithEndState],
  );
  const highlightLayer = useCallback(
    (el: Element | null) => controllerRef.current?.highlightLayer(el),
    [],
  );
  const makeAnimatable = (img: Element, file?: File) => {
    setUploadError(null);
    session
      .makeAnimatable(img, file)
      .then((svg) => svg && controllerRef.current?.selection.select([svg]))
      .catch((err: unknown) => setUploadError(err instanceof Error ? err.message : String(err)));
  };

  const canvas = () => controllerRef.current?.canvasSize() ?? { width: 1920, height: 1080 };
  const slideNow = () =>
    session.doc ? getSlideAt(session.doc, session.getSnapshot().currentPath) : null;

  const addCode = () =>
    withPlugin('highlight', 'add a code block', () => {
      const section = slideNow();
      const pre = section && session.addCodeBlock(section, canvas());
      if (pre) {
        controllerRef.current?.selection.select([pre]);
        openCode(pre);
      }
    });

  const showStep = useCallback(
    (section: Element | null, step: number | null) =>
      controllerRef.current?.showStep(section, step),
    [],
  );

  const addMath = () => withPlugin('math', 'add an equation', () => setMathEdit({ el: null }));

  /** Panel and tool hotkeys (Phase 9b); fresh every render, called by both windows' keys. */
  const handleHotkey = (e: KeyboardEvent): boolean => {
    if (e.repeat || e.isComposing || isTextInput(e.target)) return false;
    // Dialogs and open menus keep their keys.
    if (document.querySelector('[role="dialog"], [role="menu"]')) return false;
    const key = eventKey(e);
    const id = key && actionForKey(getKeymap(), key);
    if (!id) return false;
    if (id.startsWith('panel:')) {
      const p = id.slice(6) as PanelId;
      if (snap.template && (p === 'theme' || p === 'css')) return false;
      if (panelShown(p)) showInspector(false);
      else selectPanel(p);
      return true;
    }
    const c = controllerRef.current;
    if (!c || snap.readOnly) return false;
    if (c.toolBusy()) return true; // e.g. a pen path in progress: leave it alone
    if (id === 'insert:text') {
      commit();
      c.addTextBox();
    } else if (id === 'insert:image') imageInput.current?.click();
    else if (id === 'insert:shape-menu') {
      c.cancelShapeTool();
      setShapeMenuOpen(true);
    } else if (id === 'insert:math') addMath();
    else if (id === 'insert:code') addCode();
    else if (id === 'insert:image-placeholder') {
      if (!snap.template) return false;
      c.addImagePlaceholder();
    } else if (id.startsWith('shape:')) {
      commit();
      c.drawShape(id.slice(6) as ShapePresetId | 'pen' | 'freehand' | 'highlight');
    } else return false;
    return true;
  };
  useLayoutEffect(() => {
    hotkeyRef.current = handleHotkey;
  });

  const editorWidth = panel === 'css' || panel === 'html' || panel === 'code';
  const rightKind = editorWidth ? 'editor' : 'panel';
  const fitted = fitWidths(
    widths.list,
    inspectorOpen ? widths[rightKind] : RAIL_WIDTH,
    windowWidth,
    inspectorOpen ? WIDTH_LIMITS[rightKind].min : RAIL_WIDTH,
  );
  const workspaceStyle = {
    '--ss-list-w': `${fitted.list}px`,
    '--ss-right-w': `${fitted.right}px`,
  } as CSSProperties;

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
      chooseImage: () => placeholderInput.current?.click(),
      setFragment: (effect, oneByOne) =>
        controllerRef.current?.selection.setFragment(effect, oneByOne),
      restack: (order) => controllerRef.current?.selection.restack(order),
      select: (els) => controllerRef.current?.selection.select(els),
      setScale: (el, unit, value, distance) =>
        controllerRef.current?.selection.setScale(el, unit, value, distance),
    }),
    [],
  );

  return (
    <AiContext.Provider value={ai}>
      <div className="app">
        <Toolbar
          snap={snap}
          panel={panel}
          onTogglePanel={togglePanel}
          inspectorOpen={inspectorOpen}
          onToggleInspector={toggleInspector}
          onTheme={(name) => {
            commit();
            session.setTheme(name);
          }}
          onCode={addCode}
          onMath={addMath}
          registerImageInput={registerImageInput}
          shapeMenuOpen={shapeMenuOpen}
          onShapeMenuOpen={setShapeMenuOpen}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onUndo={() => {
            commit();
            session.undo();
          }}
          onRedo={() => {
            commit();
            session.redo();
          }}
          onTextBox={() => controllerRef.current?.addTextBox()}
          shapeTool={shapeTool}
          onShape={(tool) => {
            commit();
            controllerRef.current?.drawShape(tool);
          }}
          onCancelShape={() => controllerRef.current?.cancelShapeTool()}
          onImages={(files) => addImages(files)}
          onImagePlaceholder={() => controllerRef.current?.addImagePlaceholder()}
          onPresent={() => void present()}
          onExport={(kind) => {
            controllerRef.current?.stopEditing();
            if (session.doc) setExporting({ kind, html: serializeDeck(session.doc) });
          }}
        />
        <Banners
          session={session}
          snap={realSnap}
          preview={preview}
          uploadError={uploadError}
          onDismissUploadError={() => setUploadError(null)}
          onOpenLibUpdate={() => setLibDialog(true)}
        />
        <input
          ref={placeholderInput}
          type="file"
          accept={IMAGE_ACCEPT}
          hidden
          data-testid="placeholder-image-input"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) addImages(files);
          }}
        />
        <div className="workspace" ref={workspaceRef} style={workspaceStyle}>
          <ResizeHandle
            label="Resize slide list"
            side="list"
            target={workspaceRef}
            variable="--ss-list-w"
            value={fitted.list}
            min={WIDTH_LIMITS.list.min}
            max={WIDTH_LIMITS.list.max}
            defaultValue={WIDTH_LIMITS.list.default}
            onCommit={(w) => setWidth('list', w)}
          />
          {inspectorOpen && (
            <ResizeHandle
              key={rightKind}
              label={editorWidth ? 'Resize editor' : 'Resize inspector'}
              side="right"
              target={workspaceRef}
              variable="--ss-right-w"
              value={fitted.right}
              min={WIDTH_LIMITS[rightKind].min}
              max={WIDTH_LIMITS[rightKind].max}
              defaultValue={WIDTH_LIMITS[rightKind].default}
              onCommit={(w) => setWidth(rightKind, w)}
            />
          )}
          <SlideList
            session={session}
            slides={snap.slides}
            currentPath={snap.currentPath}
            leafCount={snap.leafCount}
            readOnly={snap.readOnly || snap.template !== null}
            onSelect={(path) => session.navigate(path)}
            onAddSlide={(where) => {
              controllerRef.current?.stopEditing();
              setPicker(where);
            }}
            onSaveTemplate={(path) => {
              controllerRef.current?.stopEditing();
              setSaveTemplate(path);
            }}
            onDuplicateWithEndState={duplicateWithEndState}
            thumbnails={thumbnails}
            thumbWidth={thumbWidth(fitted.list)}
          />
          <main className="stage-column">
            {snap.template && (
              <TemplateBar
                key={snap.template.id}
                session={session}
                template={snap.template}
                readOnly={snap.readOnly}
                onBeforeDone={commit}
              />
            )}
            <SuggestionBar
              playing={playing}
              onPlay={() => void controllerRef.current?.playSlide()}
              onStop={() => controllerRef.current?.stopPlaying()}
            />
            <div
              className="stage"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const files = Array.from(e.dataTransfer.files).filter(isImportableImage);
                if (files.length) addImages(files);
              }}
            >
              <iframe
                ref={iframeRef}
                title="Slide preview"
                className="preview-frame"
                style={slideRatioStyle(snap.slideSize)}
              />
              {preview.kind === 'loading' && <div className="stage-overlay">Loading preview…</div>}
            </div>
            <NotesPane
              session={session}
              section={currentSlide}
              revision={snap.revision}
              readOnly={snap.readOnly}
              hasNotesPlugin={snap.plugins.notes}
              onEnableSpeakerView={() => withPlugin('notes', 'use the speaker view', () => {})}
            />
          </main>
          <RightPanel
            view={panel ?? tab}
            collapsed={!inspectorOpen}
            templateMode={snap.template !== null}
            onSelect={selectPanel}
            onToggleCollapsed={() => showInspector(!inspectorOpen)}
          >
            {panel === 'html' && currentSlide && (
              <Suspense fallback={<aside className="html-panel">Loading editor…</aside>}>
                <HtmlEditor
                  key={`${snap.currentPath.join('.')}@${snap.revision}`}
                  label={`Slide ${snap.currentPath.map((n) => n + 1).join('.')}`}
                  initial={outerHtmlOf(currentSlide)}
                  onFormat={(text) => formatSlidesHtml(text, lineIndent(currentSlide))}
                  readOnly={snap.readOnly}
                  onApply={(html) => session.replaceSlide(snap.currentPath, html)}
                  onClose={() => setPanel(null)}
                />
              </Suspense>
            )}
            {panel === 'css' && (
              <Suspense fallback={<aside className="html-panel">Loading editor…</aside>}>
                <CssEditor
                  readOnly={snap.readOnly}
                  hasLink={snap.hasCustomCssLink}
                  onAddLink={() => session.addCustomCssLink()}
                  onSaved={customCssSaved}
                  onClose={() => setPanel(null)}
                />
              </Suspense>
            )}
            {panel === 'theme' && (
              <Suspense fallback={<aside className="html-panel">Loading…</aside>}>
                <ThemePanel
                  session={session}
                  snap={snap}
                  controller={previewController}
                  onClose={() => setPanel(null)}
                />
              </Suspense>
            )}
            {!panel && (
              <Inspector
                tab={tab}
                session={session}
                snap={snap}
                section={currentSlide}
                info={selection}
                selection={commands}
                onShowStep={showStep}
                onError={setUploadError}
                onOpenLibUpdate={() => setLibDialog(true)}
                onOpenSlideSize={() => setSizeDialog(true)}
                anim={animActions}
                onHighlightLayer={highlightLayer}
                onMakeAnimatable={makeAnimatable}
                onEditShapePoints={(el) => controllerRef.current?.editShapePoints(el)}
                onMeasureScale={(done) => controllerRef.current?.measureScale(done) ?? false}
                pointsShape={pointsShape}
              />
            )}
            {panel === 'code' && codeTarget?.isConnected && (
              <Suspense fallback={<aside className="html-panel">Loading editor…</aside>}>
                <CodePanel
                  session={session}
                  pre={codeTarget}
                  revision={snap.revision}
                  readOnly={snap.readOnly}
                  hasHighlightPlugin={snap.plugins.highlight}
                  onEnablePlugins={() => withPlugin('highlight', 'highlight code', () => {})}
                  onClose={closeCode}
                />
              </Suspense>
            )}
          </RightPanel>
        </div>
        {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
        {mathEdit && (
          <MathDialog
            title={mathEdit.el ? 'Edit equation' : 'New equation'}
            initial={(mathEdit.el && readMathBlock(mathEdit.el)) ?? ''}
            onClose={() => setMathEdit(null)}
            onSave={(latex) => {
              const target = mathEdit.el;
              setMathEdit(null);
              if (target) session.updateMathBlock(target, latex);
              else {
                const section = slideNow();
                const el = section && session.addMathBlock(section, latex, canvas());
                if (el) controllerRef.current?.selection.select([el]);
              }
            }}
          />
        )}
        {pluginPrompt && (
          <PluginDialog
            session={session}
            snap={snap}
            purpose={pluginPrompt.purpose}
            plugin={pluginPrompt.plugin}
            onClose={() => setPluginPrompt(null)}
            onDone={() => {
              const then = pluginPrompt.then;
              setPluginPrompt(null);
              then();
            }}
          />
        )}
        {picker && session.doc && (
          <TemplatePicker
            doc={session.doc}
            revealExternal={snap.revealStatus === 'external'}
            canvas={
              snap.slideSize.ok
                ? { width: snap.slideSize.width, height: snap.slideSize.height }
                : { width: 1920, height: 1080 }
            }
            title={'below' in picker ? 'New vertical slide' : 'New slide'}
            readOnly={snap.readOnly}
            onClose={() => setPicker(null)}
            onEdit={(template, opts) => {
              setPicker(null);
              // The theme and custom.css belong to the deck (their buttons hide in template mode).
              setPanel((p) => (p === 'theme' || p === 'css' ? null : p));
              commit();
              session.editTemplate(template, opts).catch((err: unknown) => {
                setUploadError(err instanceof Error ? err.message : String(err));
              });
            }}
            onPick={(html) => {
              const where = picker;
              setPicker(null);
              const canvas = controllerRef.current?.canvasSize() ?? { width: 1920, height: 1080 };
              session.addSlideFromTemplate(html, where, canvas).catch((err: unknown) => {
                setUploadError(err instanceof Error ? err.message : String(err));
              });
            }}
          />
        )}
        {saveTemplate && session.doc && (
          <SaveTemplateDialog
            session={session}
            path={saveTemplate}
            defaultName={(() => {
              const s = getSlideAt(session.doc, saveTemplate);
              return (s && slideTitle(s)) || 'My template';
            })()}
            onClose={() => setSaveTemplate(null)}
            onSaved={() => setSaveTemplate(null)}
          />
        )}
        {sizeDialog && snap.slideSize.ok && (
          <SlideSizeDialog
            session={session}
            current={snap.slideSize}
            onClose={() => setSizeDialog(false)}
          />
        )}
        {libDialog && snap.libStatus && (
          <LibUpdateDialog
            session={session}
            status={snap.libStatus}
            onClose={() => setLibDialog(false)}
          />
        )}
        {exporting && (
          <ExportDialog
            kind={exporting.kind}
            html={exporting.html}
            defaultName={exportBaseName(snap.deckStatus?.hostPath)}
            onClose={() => setExporting(null)}
          />
        )}
        {pdfAsk && (
          <PdfPageDialog
            name={pdfAsk.name}
            pages={pdfAsk.pages}
            onDone={(page) => {
              pdfAsk.resolve(page);
              setPdfAsk(null);
            }}
          />
        )}
      </div>
    </AiContext.Provider>
  );
}
