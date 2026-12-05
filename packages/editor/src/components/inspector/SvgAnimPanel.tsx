import { useEffect, useState } from 'react';
import {
  ANIM_TRIGGERS,
  ANIM_TYPES,
  APPEAR_EFFECTS,
  DEFAULT_DURATION_MS,
  EASINGS,
  HIGHLIGHT_STYLES,
  animStepLabel,
  isInlineSvg,
  listAnimSteps,
  LOOP_EFFECTS,
  DEFAULT_LOOP_PERIOD_MS,
  DEFAULT_LOOP_STRENGTH,
  motionPaths,
  type LoopEffect,
  readAnim,
  runsOf,
  type AnimItem,
  type AnimStep,
  type AnimTrigger,
  type AnimType,
  type LayerState,
} from '@slidesmith/deck-core';
import type { DeckSession } from '../../session/DeckSession';
import { CheckField, ColorField, Group, NumberField, SelectField } from './fields';
import { flatLayers } from './SvgLayerTree';

/** Preview and plugin actions the panel needs from the editor. */
export interface AnimActions {
  /** Run `then` once the deck loads the svg-anim plugin (asks first). */
  withSvgAnim: (then: () => void) => void;
  playSlide: () => void;
  stopPlaying: () => void;
  previewRun: (runId: string) => void;
  /** Drag the target of this move step on the canvas (null ends it). */
  editMove: (stepId: string | null) => void;
  /** Draw a path with the pen in an inline SVG; `done` gets its data (null: cancelled). */
  drawPath: (svg: Element, done: (d: string | null) => void) => boolean;
  /** Edit the points of a drawn path on the canvas (null ends it). */
  editPath: (path: Element | null) => void;
  /** Show a motion path dashed on the canvas (null hides it). */
  highlightPath: (path: Element | null) => void;
  /** Drag an SVG group on the canvas; `commit` gets the distance in root units. null ends it. */
  dragLayer: (el: Element | null, commit?: (dx: number, dy: number) => void) => void;
  /** The `transform` value that shows a layer state on a group (measured in the preview). */
  layerTransform: (el: Element, layer: LayerState) => string | null;
  strokedShapes: (el: Element) => number[] | null;
  /** Insert a copy of the slide showing the end state of its animations. */
  duplicateWithEndState: (section: Element) => void;
  playing: boolean;
}

interface Props {
  session: DeckSession;
  section: Element;
  /** The selected inline SVG, if any. */
  svg: Element | null;
  layer: string | null;
  onLayer: (id: string | null) => void;
  revision: number;
  readOnly: boolean;
  actions: AnimActions;
}

const TYPE_LABELS: Record<AnimType, string> = {
  appear: 'Appear',
  disappear: 'Disappear',
  highlight: 'Highlight',
  move: 'Move',
  scale: 'Scale',
  rotate: 'Rotate',
  color: 'Colour',
  opacity: 'Opacity',
  path: 'Follow path',
  loop: 'Loop',
};
const TRIGGER_LABELS: Record<AnimTrigger, string> = {
  click: 'On click',
  'with-previous': 'With previous',
  'after-previous': 'After previous',
  entry: 'On slide entry',
};
const LOOP_LABELS: Record<LoopEffect, string> = {
  pulse: 'Pulse',
  wiggle: 'Wiggle',
  blink: 'Blink',
  float: 'Float',
  spin: 'Spin',
};
/** Strength field label and the factor between the stored value and the field. */
const STRENGTH: Record<LoopEffect, { label: string; k: number }> = {
  pulse: { label: 'Size +%', k: 100 },
  wiggle: { label: 'Angle ±°', k: 1 },
  blink: { label: 'Fade %', k: 100 },
  float: { label: 'Height', k: 1 },
  spin: { label: 'Turns', k: 1 },
};

const TRIGGER_ICONS: Record<AnimTrigger, string> = {
  click: '🖱',
  'with-previous': '⇉',
  'after-previous': '→',
  entry: '⏵',
};

/** Defaults when a step gets a new type (keeps the shared fields). */
function withType(step: AnimStep, type: AnimType, path?: string): AnimStep {
  const keep = (({ id, target, trigger, each, stagger, duration, delay, easing }) => ({
    id,
    target,
    trigger,
    each,
    stagger,
    duration,
    delay,
    easing,
  }))(step);
  const next: AnimStep = { ...keep, type };
  for (const key of Object.keys(next) as (keyof AnimStep)[]) {
    if (next[key] === undefined) delete next[key];
  }
  if (type === 'path' && path) next.path = path;
  if (type === 'loop') next.loop = 'pulse';
  if (type === 'move') next.by = [100, 0];
  if (type === 'scale') next.to = 1.5;
  if (type === 'rotate') next.to = 45;
  if (type === 'opacity') next.to = 0.3;
  if (type === 'color') next.fill = '#e53935';
  if (type === 'highlight') next.style = 'glow';
  return next;
}

/** The runtime run a step belongs to (its first step's id), or null for native fades. */
function runIdOf(steps: AnimStep[], id: string): string | null {
  const step = steps.find((s) => s.id === id);
  if (!step) return null;
  if (step.trigger === 'entry') return steps.find((s) => s.trigger === 'entry')!.id;
  return runsOf(steps).find((r) => r.steps.some((s) => s.id === id))?.steps[0]?.id ?? null;
}

function StepEditor(props: {
  item: AnimItem;
  section: Element;
  targets: { id: string; label: string }[];
  hasChildren: boolean;
  onChange: (next: AnimStep, mergeKey?: string) => void;
  actions: AnimActions;
  editingMove: boolean;
  onEditMove: (on: boolean) => void;
  /** Start the pen; the drawn path becomes the step's path (with these other changes). */
  onDrawPath: (next: AnimStep) => void;
  drawing: boolean;
  editingPoints: boolean;
  onEditPoints: (on: boolean) => void;
}) {
  const { item, onChange, targets } = props;
  const step = item.step;
  const targetSvg =
    Array.from(props.section.querySelectorAll('[id]'))
      .find((el) => el.id === step.target)
      ?.closest('svg') ?? null;
  const paths = targetSvg ? motionPaths(targetSvg) : [];
  const currentPath = paths.find((p) => p.id === step.path);
  const loop = step.loop ?? 'pulse';
  const k = (field: string) => `anim:${step.id}:${field}`;
  const set = (patch: Partial<AnimStep>, mergeKey?: string) => {
    const next = { ...step, ...patch } as AnimStep;
    for (const key of Object.keys(next) as (keyof AnimStep)[]) {
      if (next[key] === undefined) delete next[key];
    }
    onChange(next, mergeKey);
  };
  const ms = (v: number) => Math.max(0, Math.min(60000, Math.round(v)));
  return (
    <div className="anim-step-editor">
      <SelectField
        label="Target"
        value={step.target}
        options={[
          ...(targets.some((t) => t.id === step.target)
            ? []
            : [{ value: step.target, label: `${step.target} (missing)` }]),
          ...targets.map((t) => ({ value: t.id, label: t.label })),
        ]}
        onChange={(v) => set({ target: v, each: undefined, stagger: undefined })}
      />
      <SelectField
        label="Effect"
        value={step.type}
        options={ANIM_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))}
        onChange={(v) => {
          if (v !== 'path') onChange(withType(step, v));
          else if (paths[0]) onChange(withType(step, v, paths[0].id));
          else props.onDrawPath(withType(step, v));
        }}
      />
      {props.drawing && (
        <p className="muted small" role="status">
          Click to add points, drag for curves (Shift: 45°). Esc, Enter or double-click finishes and
          keeps the path; Backspace removes the last point.
        </p>
      )}
      <SelectField
        label="Start"
        value={step.trigger}
        options={ANIM_TRIGGERS.map((t) => ({ value: t, label: TRIGGER_LABELS[t] }))}
        onChange={(v) => set({ trigger: v })}
      />
      {(step.type === 'appear' || step.type === 'disappear') && (
        <SelectField
          label="Style"
          value={step.effect ?? 'fade'}
          options={APPEAR_EFFECTS.map((e) => ({ value: e, label: e === 'fade' ? 'Fade' : 'Zoom' }))}
          onChange={(v) => set({ effect: v === 'fade' ? undefined : v })}
        />
      )}
      {step.type === 'highlight' && (
        <>
          <SelectField
            label="Style"
            value={step.style ?? 'glow'}
            options={HIGHLIGHT_STYLES.map((s) => ({
              value: s,
              label: s === 'glow' ? 'Glow' : 'Dim the others',
            }))}
            onChange={(v) => set({ style: v })}
          />
          {(step.style ?? 'glow') === 'glow' && (
            <ColorField
              label="Glow"
              value={step.color ?? '#ffcc00'}
              onChange={(v) => set({ color: v }, k('color'))}
            />
          )}
        </>
      )}
      {step.type === 'move' && (
        <>
          <div className="num-row">
            <NumberField
              key={`x${step.by?.[0]}`}
              label="Δx"
              value={step.by?.[0] ?? 0}
              onCommit={(v) => set({ by: [Math.round(v), step.by?.[1] ?? 0] })}
            />
            <NumberField
              key={`y${step.by?.[1]}`}
              label="Δy"
              value={step.by?.[1] ?? 0}
              onCommit={(v) => set({ by: [step.by?.[0] ?? 0, Math.round(v)] })}
            />
          </div>
          <button
            type="button"
            className="small"
            aria-pressed={props.editingMove}
            onClick={() => props.onEditMove(!props.editingMove)}
          >
            {props.editingMove ? 'Done dragging' : 'Drag on canvas…'}
          </button>
          {props.editingMove && (
            <p className="muted small">
              The slide shows the end position: drag the highlighted group to change it.
            </p>
          )}
        </>
      )}
      {step.type === 'scale' && (
        <NumberField
          key={`s${step.to}`}
          label="Scale ×"
          value={step.to ?? 1}
          onCommit={(v) => set({ to: Math.max(0, Math.min(100, v)) })}
        />
      )}
      {step.type === 'rotate' && (
        <NumberField
          key={`r${step.to}`}
          label="Angle °"
          value={step.to ?? 0}
          onCommit={(v) => set({ to: Math.max(-3600, Math.min(3600, v)) })}
        />
      )}
      {step.type === 'opacity' && (
        <NumberField
          key={`o${step.to}`}
          label="Opacity"
          value={step.to ?? 1}
          onCommit={(v) => set({ to: Math.max(0, Math.min(1, v)) })}
        />
      )}
      {step.type === 'path' && (
        <>
          <SelectField
            label="Path"
            value={step.path ?? ''}
            options={[
              ...(currentPath ? [] : [{ value: step.path ?? '', label: `${step.path} (missing)` }]),
              ...paths.map((p) => ({ value: p.id, label: p.label })),
            ]}
            onChange={(v) => set({ path: v })}
          />
          <div className="button-row">
            <button
              type="button"
              className="small"
              disabled={props.drawing || !targetSvg}
              onClick={() => props.onDrawPath(step)}
            >
              ✎ Draw new path
            </button>
            {currentPath?.drawn && (
              <button
                type="button"
                className="small"
                aria-pressed={props.editingPoints}
                disabled={props.drawing}
                onClick={() => props.onEditPoints(!props.editingPoints)}
              >
                {props.editingPoints ? 'Done editing points' : 'Edit points…'}
              </button>
            )}
          </div>
          {props.editingPoints && (
            <p className="muted small">
              Drag points and handles (Alt: move one handle alone). Double-click a point to switch
              between corner and smooth.
            </p>
          )}
          <CheckField
            label="Snap onto path"
            title="Put the element's centre on the path (otherwise it follows the path's shape from where it is)"
            checked={!!step.snap}
            onChange={(on) => set({ snap: on || undefined })}
          />
          <CheckField
            label="Turn with path"
            title="Rotate the element along the path's direction"
            checked={!!step.orient}
            onChange={(on) => set({ orient: on || undefined })}
          />
        </>
      )}
      {step.type === 'loop' && (
        <>
          <SelectField
            label="Loop"
            value={loop}
            options={LOOP_EFFECTS.map((e) => ({ value: e, label: LOOP_LABELS[e] }))}
            onChange={(v) => set({ loop: v, strength: undefined })}
          />
          <div className="num-row">
            <NumberField
              key={`p${step.period}`}
              label="Cycle ms"
              value={step.period ?? DEFAULT_LOOP_PERIOD_MS}
              onCommit={(v) => {
                const p = Math.max(50, Math.min(60000, Math.round(v)));
                set({ period: p === DEFAULT_LOOP_PERIOD_MS ? undefined : p });
              }}
            />
            <NumberField
              key={`k${step.strength}${loop}`}
              label={STRENGTH[loop].label}
              value={(step.strength ?? DEFAULT_LOOP_STRENGTH[loop]) * STRENGTH[loop].k}
              onCommit={(v) => {
                const s = Math.max(-1e4, Math.min(1e4, v / STRENGTH[loop].k));
                set({ strength: s === DEFAULT_LOOP_STRENGTH[loop] ? undefined : s });
              }}
            />
          </div>
          <NumberField
            key={`n${step.repeat}`}
            label="Repeat (0 = until the slide is left)"
            value={step.repeat ?? 0}
            onCommit={(v) => {
              const n = Math.max(0, Math.min(1000, Math.round(v)));
              set({ repeat: n || undefined });
            }}
          />
        </>
      )}
      {step.type === 'color' && (
        <>
          <ColorField
            label="Fill"
            value={step.fill ?? ''}
            onChange={(v) => set({ fill: v }, k('fill'))}
          />
          <ColorField
            label="Stroke"
            value={step.stroke ?? ''}
            onChange={(v) => set({ stroke: v }, k('stroke'))}
          />
        </>
      )}
      <div className="num-row">
        {step.type !== 'loop' && (
          <NumberField
            key={`d${step.duration}`}
            label="Duration ms"
            value={step.duration ?? DEFAULT_DURATION_MS}
            onCommit={(v) => set({ duration: ms(v) === DEFAULT_DURATION_MS ? undefined : ms(v) })}
          />
        )}
        <NumberField
          key={`w${step.delay}`}
          label="Delay ms"
          value={step.delay ?? 0}
          onCommit={(v) => set({ delay: ms(v) || undefined })}
        />
      </div>
      {step.type !== 'loop' && (
        <SelectField
          label="Easing"
          value={step.easing ?? 'ease-in-out'}
          options={[
            ...(step.easing && !(EASINGS as readonly string[]).includes(step.easing)
              ? [{ value: step.easing, label: step.easing }]
              : []),
            ...EASINGS.map((e) => ({ value: e, label: e })),
          ]}
          onChange={(v) => set({ easing: v === 'ease-in-out' ? undefined : v })}
        />
      )}
      {props.hasChildren && (
        <>
          <CheckField
            label="One by one"
            title="Animate the group's elements one after another"
            checked={!!step.each}
            onChange={(on) =>
              set({ each: on || undefined, stagger: on ? (step.stagger ?? 150) : undefined })
            }
          />
          {step.each && (
            <NumberField
              key={`g${step.stagger}`}
              label="Stagger ms"
              value={step.stagger ?? 0}
              onCommit={(v) => set({ stagger: ms(v) || undefined })}
            />
          )}
        </>
      )}
      {item.native && <p className="muted small">Plays as a native reveal.js fragment (fade).</p>}
    </div>
  );
}

/** The slide's SVG animation steps: add, edit, reorder, preview, delete. */
export function SvgAnimPanel(props: Props) {
  const { session, section, svg, layer, readOnly, actions } = props;
  const [open, setOpen] = useState<string | null>(null);
  const [moveStep, setMoveStep] = useState<string | null>(null);
  const [pointsStep, setPointsStep] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const items = listAnimSteps(section);
  const { data, error } = readAnim(section);
  const openItem = items.find((it) => it.step.id === open) ?? null;
  const editingMove =
    !actions.playing &&
    !!moveStep &&
    openItem?.step.id === moveStep &&
    openItem.step.type === 'move';

  // Keep the canvas drag mode in sync with the open step (and end it when leaving).
  useEffect(() => {
    actions.editMove(editingMove ? moveStep : null);
  }, [editingMove, moveStep, props.revision, actions]);
  useEffect(() => () => actions.editMove(null), [actions]);

  // The open path step's path: shown dashed, or with editable points.
  const pathEl =
    openItem?.step.type === 'path' && openItem.step.path
      ? (Array.from(section.querySelectorAll('[id]')).find((el) => el.id === openItem.step.path) ??
        null)
      : null;
  const editingPoints =
    !actions.playing &&
    !drawing &&
    !!pathEl?.hasAttribute('data-ss-motion-path') &&
    pointsStep === openItem?.step.id;
  useEffect(() => {
    actions.highlightPath(drawing || editingPoints ? null : pathEl);
    actions.editPath(editingPoints ? pathEl : null);
  }, [pathEl, editingPoints, drawing, props.revision, actions]);
  useEffect(
    () => () => {
      actions.highlightPath(null);
      actions.editPath(null);
    },
    [actions],
  );

  /** Draw a path with the pen; it becomes the path of step `next` (one undo step). */
  const drawPathFor = (next: AnimStep) => {
    const svg = Array.from(section.querySelectorAll('[id]'))
      .find((el) => el.id === next.target)
      ?.closest('svg');
    if (!svg) return;
    actions.withSvgAnim(() => {
      const started = actions.drawPath(svg, (d) => {
        setDrawing(false);
        if (!d) return;
        const id = session.addMotionPath(section, svg, d, next.id, next);
        setOpen(id);
      });
      setDrawing(started);
    });
  };

  const svgs = Array.from(section.querySelectorAll('svg')).filter(
    (s) => isInlineSvg(s) && s.closest('section') === section,
  );
  const targets = svgs.flatMap((s) => flatLayers(s));
  const targetEl = (id: string) =>
    Array.from(section.querySelectorAll('[id]')).find((el) => el.id === id) ?? null;
  const hasChildren = (id: string) => {
    const el = targetEl(id);
    return !!el && el.localName === 'g' && el.children.length > 1;
  };

  const add = () => {
    if (!layer) return;
    actions.withSvgAnim(() => {
      const id = session.addAnimStep(section, { target: layer, trigger: 'click', type: 'appear' });
      if (id) setOpen(id);
    });
  };

  return (
    <Group title="SVG animation">
      {error && (
        <p className="error small" role="alert">
          The slide’s animation data is invalid and is shown read-only: {error}
        </p>
      )}
      {svg && (
        <>
          <SelectField
            label="Layer"
            value={layer ?? ''}
            options={[
              { value: '', label: '(choose a group)' },
              ...flatLayers(svg).map((t) => ({ value: t.id, label: t.label })),
            ]}
            onChange={(v) => props.onLayer(v || null)}
          />
          <button
            type="button"
            className="small"
            disabled={readOnly || !layer || !!error}
            onClick={add}
            title={layer ? 'Add an animation step for this layer' : 'Choose a layer first'}
          >
            + Add animation
          </button>
        </>
      )}
      {items.length > 0 ? (
        <ol className="anim-steps" aria-label="Animation steps">
          {items.map((item, i) => {
            const step = item.step;
            const label = animStepLabel(section, step);
            const runId = item.native ? null : runIdOf(data.steps, step.id);
            const isOpen = open === step.id;
            return (
              <li key={step.id} className={`anim-step${isOpen ? ' open' : ''}`}>
                <div className="anim-step-row">
                  <span className="trigger-icon" title={TRIGGER_LABELS[step.trigger]} aria-hidden>
                    {TRIGGER_ICONS[step.trigger]}
                  </span>
                  <button
                    type="button"
                    className="layer-name"
                    aria-expanded={isOpen}
                    aria-label={`${label}, ${TRIGGER_LABELS[step.trigger]}`}
                    onClick={() => {
                      setOpen(isOpen ? null : step.id);
                      props.onLayer(step.target);
                    }}
                  >
                    {label}
                    {step.each && <span className="muted"> · one by one</span>}
                  </button>
                  <span className="layer-actions">
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Preview: ${label}`}
                      title={runId ? 'Preview' : 'Native fragment: shown in Play slide'}
                      disabled={!runId || actions.playing}
                      onClick={() => runId && actions.previewRun(runId)}
                    >
                      ▶
                    </button>
                    {!readOnly && !error && (
                      <>
                        <button
                          type="button"
                          className="icon"
                          aria-label={`Earlier: ${label}`}
                          disabled={i === 0}
                          onClick={() => session.moveAnimStep(section, step.id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="icon"
                          aria-label={`Later: ${label}`}
                          disabled={i === items.length - 1}
                          onClick={() => session.moveAnimStep(section, step.id, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="icon"
                          aria-label={`Delete: ${label}`}
                          onClick={() => session.removeAnimStep(section, step.id)}
                        >
                          ✕
                        </button>
                      </>
                    )}
                  </span>
                </div>
                {isOpen && !readOnly && !error && (
                  <StepEditor
                    item={item}
                    section={section}
                    targets={targets}
                    hasChildren={hasChildren(step.target)}
                    actions={actions}
                    editingMove={editingMove}
                    onEditMove={(on) => setMoveStep(on ? step.id : null)}
                    onDrawPath={drawPathFor}
                    drawing={drawing}
                    editingPoints={editingPoints}
                    onEditPoints={(on) => setPointsStep(on ? step.id : null)}
                    onChange={(next, mergeKey) => {
                      const run = () => {
                        const id = session.updateAnimStep(section, step.id, next, mergeKey);
                        if (id !== step.id) {
                          setOpen(id);
                          if (moveStep === step.id) setMoveStep(id);
                          if (pointsStep === step.id) setPointsStep(id);
                        }
                      };
                      // Runtime steps need the plugin; plain click fades stay native.
                      if (item.native && next.type === step.type && next.trigger === step.trigger) {
                        run();
                      } else actions.withSvgAnim(run);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="muted small">
          {svg
            ? 'Choose a layer and add an animation. Click steps join the build order below.'
            : 'Select an SVG on the slide to animate its groups.'}
        </p>
      )}
      {items.length > 0 && !readOnly && !error && (
        <button
          type="button"
          className="small"
          title="Add a copy of this slide after it that shows how the animations end, without steps, with Auto-animate on (SVG groups morph to their next state there)"
          disabled={actions.playing}
          onClick={() => actions.duplicateWithEndState(section)}
        >
          Duplicate with end state
        </button>
      )}
    </Group>
  );
}
