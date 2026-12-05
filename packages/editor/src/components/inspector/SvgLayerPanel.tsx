import { useEffect, useState } from 'react';
import {
  isAutoAnimateFromPrevious,
  isLayerIdentity,
  readLayerState,
  type LayerState,
} from '@slidesmith/deck-core';
import type { DeckSession } from '../../session/DeckSession';
import { Group, NumberField, PaintField, SelectField } from './fields';
import type { AnimActions } from './SvgAnimPanel';
import { flatLayers } from './SvgLayerTree';

interface Props {
  session: DeckSession;
  svg: Element;
  layer: string | null;
  onLayer: (id: string | null) => void;
  revision: number;
  actions: AnimActions;
}

/**
 * Per-slide state of an SVG group (Design tab): offset, scale, rotation, opacity and fill on this
 * slide only. Between two slides with Auto-animate, groups morph from one state to the next.
 */
export function SvgLayerPanel({ session, svg, layer, onLayer, revision, actions }: Props) {
  const [dragging, setDragging] = useState(false);
  const el = layer
    ? (Array.from(svg.querySelectorAll('[id]')).find((e) => e.id === layer) ?? null)
    : null;
  const state = el ? readLayerState(el) : null;
  const section = svg.closest('section');

  const apply = (patch: Partial<LayerState>, mergeKey?: string) => {
    if (!el || !state) return;
    actions.withSvgAnim(() => {
      const next = { ...readLayerState(el), ...patch };
      const transform = actions.layerTransform(el, next);
      const stroked = actions.strokedShapes(el) ?? undefined;
      if (transform !== null) session.setLayerState(el, next, { transform, stroked }, mergeKey);
    });
  };

  const drag = dragging && !!el && !actions.playing;
  useEffect(() => {
    if (!drag || !el) {
      actions.dragLayer(null);
      return;
    }
    actions.dragLayer(el, (dx, dy) => {
      const s = readLayerState(el);
      apply({ dx: s.dx + dx, dy: s.dy + dy });
    });
    // `apply` reads the current element and state; re-attached after every change (revision).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, el, revision, actions]);
  useEffect(() => () => actions.dragLayer(null), [actions]);

  const r = (n: number, k = 10) => Math.round(n * k) / k;
  return (
    <Group title="SVG layer on this slide">
      <SelectField
        label="Layer"
        value={layer ?? ''}
        options={[
          { value: '', label: '(choose a group)' },
          ...flatLayers(svg).map((t) => ({ value: t.id, label: t.label })),
        ]}
        onChange={(v) => onLayer(v || null)}
      />
      {state && (
        <>
          <div className="field-grid">
            <NumberField
              key={`lx${state.dx}`}
              label="Offset X"
              value={r(state.dx)}
              onCommit={(v) => apply({ dx: Math.round(v) })}
            />
            <NumberField
              key={`ly${state.dy}`}
              label="Offset Y"
              value={r(state.dy)}
              onCommit={(v) => apply({ dy: Math.round(v) })}
            />
            <NumberField
              key={`ls${state.scale}`}
              label="Scale ×"
              value={r(state.scale, 100)}
              onCommit={(v) => apply({ scale: Math.max(0, Math.min(100, v)) })}
            />
            <NumberField
              key={`lr${state.rotate}`}
              label="Rotation °"
              value={r(state.rotate)}
              onCommit={(v) => apply({ rotate: Math.max(-3600, Math.min(3600, v)) })}
            />
            <NumberField
              key={`lo${state.opacity}`}
              label="Opacity"
              value={r(state.opacity, 100)}
              onCommit={(v) => apply({ opacity: Math.max(0, Math.min(1, v)) })}
            />
          </div>
          <PaintField
            label="Fill"
            value={state.fill ?? undefined}
            emptyLabel="unchanged"
            onChange={(v) => apply({ fill: v ?? null }, `layer:${layer}:fill`)}
          />
          <PaintField
            label="Stroke"
            value={state.stroke ?? undefined}
            emptyLabel="unchanged"
            onChange={(v) => apply({ stroke: v ?? null }, `layer:${layer}:stroke`)}
          />
          <div className="button-row">
            <button
              type="button"
              className="small"
              aria-pressed={drag}
              disabled={actions.playing}
              onClick={() => setDragging(!dragging)}
            >
              {drag ? 'Done dragging' : 'Drag on canvas…'}
            </button>
            <button
              type="button"
              className="small"
              disabled={isLayerIdentity(state)}
              onClick={() =>
                apply({ dx: 0, dy: 0, scale: 1, rotate: 0, opacity: 1, fill: null, stroke: null })
              }
            >
              Reset
            </button>
          </div>
          <p className="muted small">
            {section && isAutoAnimateFromPrevious(section)
              ? 'Changes apply to this slide only; the group morphs here from the previous slide.'
              : 'Changes apply to this slide only. Turn on Animate → Slide → Auto-animate on the next slide to morph to it.'}
          </p>
        </>
      )}
    </Group>
  );
}
