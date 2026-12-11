import { PanelRightClose, Sparkles, type LucideIcon } from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import { useEffect, useState } from 'react';
import { isInlineSvg, isShape, shapeSvg } from '@slidesmith/deck-core';
import type { SelectionCommands, SelectionInfo } from '../../preview/SelectionController';
import type { DeckSession, SessionSnapshot } from '../../session/DeckSession';
import { AnimateTab, type AnimateMode } from './AnimateTab';
import { AiTab } from './AiTab';
import { PlaceholderGroup } from './PlaceholderGroup';
import { DesignTab } from './DesignTab';
import { LayersTab } from './LayersTab';
import { SetupTab } from './SetupTab';
import type { AnimActions } from './SvgAnimPanel';
import { layerIds } from './SvgLayerTree';
import { ScaleGroup } from './ScaleGroup';
import { TiffGroup } from './TiffGroup';
import { isTiffSrc } from '../../image-import';
import { ShapePanel } from './ShapePanel';
import { SvgLayerPanel } from './SvgLayerPanel';

export type InspectorTab = 'design' | 'animate' | 'layers' | 'setup' | 'ai';

const TABS: { id: InspectorTab; label: string; icon?: LucideIcon }[] = [
  { id: 'design', label: 'Design' },
  { id: 'animate', label: 'Animate' },
  { id: 'layers', label: 'Layers' },
  { id: 'setup', label: 'Setup' },
  { id: 'ai', label: 'AI', icon: Sparkles },
];

const TAB_KEY = 'slidesmith.inspectorTab';

function storedTab(): InspectorTab {
  try {
    const t = localStorage.getItem(TAB_KEY);
    return TABS.some((x) => x.id === t) ? (t as InspectorTab) : 'design';
  } catch {
    return 'design';
  }
}

interface Props {
  session: DeckSession;
  snap: SessionSnapshot;
  section: Element | null;
  info: SelectionInfo;
  selection: SelectionCommands;
  onShowStep: (section: Element | null, step: number | null) => void;
  onError: (message: string) => void;
  /** Open the lib/ update dialog (Setup → Deck files). */
  onOpenLibUpdate: () => void;
  /** Open the slide size dialog (Setup → Deck). */
  onOpenSlideSize: () => void;
  onHide: () => void;
  anim: AnimActions;
  /** Outline an SVG layer (deck element) in the preview. */
  onHighlightLayer: (el: Element | null) => void;
  onMakeAnimatable: (img: Element, file?: File) => void;
  /** Point editing of a path shape on the canvas (null ends it) and the shape being edited. */
  onEditShapePoints: (el: Element | null) => void;
  pointsShape: Element | null;
  /** Measure two points on the slide (Set scale…). */
  onMeasureScale: (done: (distance: number | null) => void) => boolean;
}

/** Right sidebar: Design, Animate, Layers and Setup of the selection / slide / deck. */
export function Inspector(props: Props) {
  const { snap, section, info, selection } = props;
  const [tab, setTab] = useState<InspectorTab>(storedTab);
  const [mode, setMode] = useState<AnimateMode>('object');
  const [layerChoice, setLayer] = useState<string | null>(null);
  const first = info.count === 1 ? info.elements[0]! : null;
  // A shape animates through its inner SVG.
  const selectedSvg = first
    ? isInlineSvg(first)
      ? first
      : isShape(first)
        ? shapeSvg(first)
        : null
    : null;
  const shapes = info.elements.filter((el) => isShape(el));
  // Images and inline SVGs (not shapes) can be calibrated for scale bars.
  const scalable =
    first && !isShape(first) && (info.single?.isImage || isInlineSvg(first)) ? first : null;
  // The chosen layer only counts while its SVG is selected.
  const layer =
    selectedSvg && layerChoice && layerIds(selectedSvg).has(layerChoice) ? layerChoice : null;
  const layerEl = layer
    ? (Array.from(selectedSvg!.querySelectorAll('[id]')).find((el) => el.id === layer) ?? null)
    : null;
  const { onHighlightLayer } = props;
  useEffect(() => {
    onHighlightLayer(layerEl);
  }, [layerEl, tab, snap.revision, onHighlightLayer]);
  const choose = (t: InspectorTab) => {
    setTab(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      // not remembered
    }
  };
  const key = snap.currentPath.join('.');
  const slide = snap.slides.find((s) => s.key === key) ?? null;
  const deckTransition = snap.revealOptions.ok
    ? String(snap.revealOptions.values.transition)
    : 'slide';

  return (
    <aside className="inspector" aria-label="Inspector">
      <div className="inspector-tabs" role="tablist" aria-label="Inspector tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`inspector-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="inspector-panel"
            onClick={() => choose(t.id)}
            onKeyDown={(e) => {
              const i = TABS.findIndex((x) => x.id === tab);
              const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!d) return;
              e.preventDefault();
              const next = TABS[(i + d + TABS.length) % TABS.length]!;
              choose(next.id);
              document.getElementById(`inspector-tab-${next.id}`)?.focus();
            }}
            tabIndex={tab === t.id ? 0 : -1}
          >
            {t.icon && <t.icon size={14} strokeWidth={1.75} className="sparkle" aria-hidden />}
            {t.label}
          </button>
        ))}
        <div className="spacer" />
        <IconButton
          icon={PanelRightClose}
          className="icon"
          label="Hide inspector"
          detail="Hide inspector"
          onClick={props.onHide}
        />
      </div>
      <div
        className="inspector-body"
        role="tabpanel"
        id="inspector-panel"
        aria-labelledby={`inspector-tab-${tab}`}
      >
        {tab === 'design' &&
          (snap.readOnly ? (
            <p className="muted small inspector-hint">The deck is read-only.</p>
          ) : (
            <DesignTab
              info={info}
              selection={selection}
              placeholder={
                snap.template && (
                  <PlaceholderGroup
                    session={props.session}
                    el={first}
                    section={section}
                    readOnly={snap.readOnly}
                  />
                )
              }
              imageScale={
                scalable && (
                  <>
                    {scalable.localName === 'img' &&
                      isTiffSrc(scalable.getAttribute('src') ?? '') && (
                        <TiffGroup session={props.session} el={scalable} />
                      )}
                    <ScaleGroup
                      session={props.session}
                      selection={selection}
                      el={scalable}
                      revision={snap.revision}
                      onMeasure={props.onMeasureScale}
                    />
                  </>
                )
              }
              shape={
                shapes.length > 0 && (
                  <ShapePanel
                    session={props.session}
                    shapes={shapes}
                    revision={snap.revision}
                    onEditPoints={props.onEditShapePoints}
                    editingPoints={!!props.pointsShape && shapes.includes(props.pointsShape)}
                  />
                )
              }
              svgLayer={
                selectedSvg && (
                  <SvgLayerPanel
                    session={props.session}
                    svg={selectedSvg}
                    layer={layer}
                    onLayer={setLayer}
                    revision={snap.revision}
                    actions={props.anim}
                  />
                )
              }
            />
          ))}
        {tab === 'animate' && (
          <AnimateTab
            mode={mode}
            onMode={setMode}
            info={info}
            selection={selection}
            session={props.session}
            section={section}
            slide={slide}
            revision={snap.revision}
            readOnly={snap.readOnly}
            deckTransition={deckTransition}
            onShowStep={props.onShowStep}
            svg={selectedSvg}
            layer={layer}
            onLayer={setLayer}
            anim={props.anim}
            onMakeAnimatable={props.onMakeAnimatable}
            templateMode={snap.template !== null}
          />
        )}
        {tab === 'layers' && (
          <LayersTab
            section={section}
            info={info}
            selection={selection}
            readOnly={snap.readOnly}
            svg={selectedSvg}
            layer={layer}
            onLayer={setLayer}
          />
        )}
        {tab === 'ai' && snap.template && (
          <p className="muted small inspector-hint" data-testid="template-mode-note">
            The AI works on the deck’s slides. Click Done to leave template mode.
          </p>
        )}
        {tab === 'ai' && !snap.template && (
          <AiTab
            selected={first}
            slideLabel={`Slide ${snap.currentPath.map((n) => n + 1).join('.')}`}
            readOnly={snap.readOnly}
          />
        )}
        {tab === 'setup' && (
          <SetupTab
            session={props.session}
            section={section}
            options={snap.revealOptions}
            readOnly={snap.readOnly}
            revision={snap.revision}
            hasCustomCssLink={snap.hasCustomCssLink}
            onError={props.onError}
            cssRevision={snap.cssRevision}
            libStatus={snap.libStatus}
            onOpenLibUpdate={props.onOpenLibUpdate}
            slideSize={snap.slideSize}
            onOpenSlideSize={props.onOpenSlideSize}
            templateMode={snap.template !== null}
          />
        )}
      </div>
    </aside>
  );
}
