import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  type LucideIcon,
} from 'lucide-react';
import { IconButton } from '../../ui/IconButton';
import {
  BLOCK_KINDS,
  BRACE_KINDS,
  canConvertToPath,
  isOutsideText,
  LABEL_FRAMES,
  LABEL_POSITIONS,
  readScale,
  shapeHasText,
  type Direction,
  type LabelFrame,
  HEAD_TYPES,
  isClosedShape,
  readShape,
  readShapeStyle,
  readShapeTextStyle,
  shapeText,
  type DashType,
  type HAlign,
  type HeadType,
  type ShapeParams,
  type ShapeStyle,
  type VAlign,
} from '@slidesmith/deck-core';
import type { DeckSession } from '../../session/DeckSession';
import { CheckField, Group, NumberField, PaintField, SelectField, TextField } from './fields';

interface Props {
  session: DeckSession;
  /** Selected shapes (deck elements, one slide). */
  shapes: Element[];
  revision: number;
  /** Point editing on the canvas (path shapes); null ends it. */
  onEditPoints: (el: Element | null) => void;
  editingPoints: boolean;
}

const DASHES: { value: DashType; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
];

const HEAD_LABELS: Record<HeadType, string> = {
  none: 'None',
  triangle: 'Triangle',
  open: 'Open',
  circle: 'Circle',
  bar: 'Bar',
};
const HEADS = HEAD_TYPES.map((h) => ({ value: h, label: HEAD_LABELS[h] }));

const H_ALIGN: { value: HAlign; icon: LucideIcon; title: string }[] = [
  { value: 'left', icon: AlignLeft, title: 'Text left' },
  { value: 'center', icon: AlignCenter, title: 'Text centre' },
  { value: 'right', icon: AlignRight, title: 'Text right' },
];
const V_ALIGN: { value: VAlign; icon: LucideIcon; title: string }[] = [
  { value: 'top', icon: AlignVerticalJustifyStart, title: 'Text top' },
  { value: 'middle', icon: AlignVerticalJustifyCenter, title: 'Text middle' },
  { value: 'bottom', icon: AlignVerticalJustifyEnd, title: 'Text bottom' },
];

/** All values equal → that value, otherwise undefined (mixed). */
function common<T>(values: T[]): T | undefined {
  return values.every((v) => v === values[0]) ? values[0] : undefined;
}

/** Design tab → Shape: fill, stroke, dash, opacity, per-type parameters and text. */
export function ShapePanel({ session, shapes, onEditPoints, editingPoints }: Props) {
  const params = shapes.map((el) => readShape(el)).filter((p): p is ShapeParams => !!p);
  if (!params.length) return null;
  const styles = shapes.map((el) => readShapeStyle(el));
  const style = (k: keyof ShapeStyle) => common(styles.map((s) => s[k]));
  const single = shapes.length === 1 ? shapes[0]! : null;
  const p = params.length === 1 ? params[0]! : null;
  const closed = params.every(isClosedShape);
  const setStyle = (patch: Partial<ShapeStyle>, merge?: string) =>
    session.setShapeStyle(shapes, patch, merge && `shape:${merge}`);
  const setParams = (patch: Partial<ShapeParams>, merge?: string) =>
    session.setShapeParams(shapes, patch, merge && `shape:${merge}`);
  const strokeWidth = style('strokeWidth') as number | undefined;
  const opacity = style('opacity') as number | undefined;
  const text = single ? shapeText(single) : null;
  const textStyle = single && text ? readShapeTextStyle(single) : null;

  return (
    <Group title={shapes.length > 1 ? `Shapes (${shapes.length})` : 'Shape'}>
      {closed && (
        <PaintField
          label="Fill"
          value={style('fill') as string | null | undefined}
          allowNone
          onChange={(v) => v !== undefined && setStyle({ fill: v })}
        />
      )}
      <PaintField
        label="Stroke"
        value={style('stroke') as string | null | undefined}
        allowNone
        onChange={(v) => v !== undefined && setStyle({ stroke: v })}
      />
      <div className="field-grid">
        <NumberField
          label="Width"
          value={strokeWidth ?? 0}
          onCommit={(w) => setStyle({ strokeWidth: Math.max(0, Math.min(200, w)) })}
        />
        <NumberField
          label="Opacity %"
          value={Math.round((opacity ?? 1) * 100)}
          onCommit={(o) => setStyle({ opacity: Math.max(0, Math.min(100, o)) / 100 })}
        />
      </div>
      <SelectField
        label="Dash"
        value={(style('dash') as DashType | undefined) ?? 'solid'}
        options={DASHES}
        onChange={(dash) => setStyle({ dash })}
      />
      {p && <TypeFields p={p} setParams={setParams} session={session} el={single} />}
      {single && p?.type === 'path' && (
        <div className="button-row">
          <button
            type="button"
            className="small"
            aria-pressed={editingPoints}
            onClick={() => onEditPoints(editingPoints ? null : single)}
            title="Drag points and handles; double-click a point to switch corner/smooth"
          >
            {editingPoints ? 'Done editing points' : 'Edit points…'}
          </button>
        </div>
      )}
      {single && p && canConvertToPath(p) && (
        <div className="button-row">
          <button
            type="button"
            className="small"
            title="Turn the shape into a path whose points can be edited (same look)"
            onClick={() => {
              if (session.convertToPath(single)) onEditPoints(single);
            }}
          >
            Convert to path
          </button>
        </div>
      )}
      {single && p && shapeHasText(p) && !textStyle && (
        <p className="muted small">Double-click the shape (or press Enter) to add text.</p>
      )}
      {single && textStyle && (
        <>
          <PaintField
            label="Text colour"
            value={textStyle.color ?? undefined}
            emptyLabel="theme text"
            onChange={(v) => session.setShapeTextStyle([single], { color: v ?? null })}
          />
          {p && !isOutsideText(p) && (
            <div className="icon-row" role="group" aria-label="Text alignment">
              {H_ALIGN.map((a) => (
                <IconButton
                  icon={a.icon}
                  key={a.value}
                  className="icon"
                  detail={a.title}
                  label={a.title}
                  aria-pressed={textStyle.h === a.value}
                  onClick={() => session.setShapeTextStyle([single], { h: a.value })}
                />
              ))}
              <span className="divider" />
              {V_ALIGN.map((a) => (
                <IconButton
                  icon={a.icon}
                  key={a.value}
                  className="icon"
                  detail={a.title}
                  label={a.title}
                  aria-pressed={textStyle.v === a.value}
                  onClick={() => session.setShapeTextStyle([single], { v: a.value })}
                />
              ))}
            </div>
          )}
        </>
      )}
    </Group>
  );
}

function TypeFields(props: {
  p: ShapeParams;
  setParams: (patch: Partial<ShapeParams>) => void;
  session: DeckSession;
  /** The shape when only one is selected. */
  el: Element | null;
}) {
  const { p, setParams } = props;
  switch (p.type) {
    case 'rect':
      return (
        <NumberField
          label="Radius"
          value={p.radius ?? 0}
          onCommit={(radius) => setParams({ radius: Math.max(0, radius) })}
        />
      );
    case 'squircle':
      return (
        <div className="field-grid">
          <NumberField
            label="Radius"
            value={p.radius ?? 0}
            onCommit={(radius) => setParams({ radius: Math.max(0, radius) })}
          />
          <NumberField
            label="Smoothing %"
            value={Math.round((p.smoothing ?? 0.6) * 100)}
            onCommit={(s) => setParams({ smoothing: Math.max(0, Math.min(100, s)) / 100 })}
          />
        </div>
      );
    case 'triangle':
      return (
        <NumberField
          label="Apex %"
          value={Math.round((p.apex ?? 0.5) * 100)}
          onCommit={(a) => setParams({ apex: Math.max(0, Math.min(100, a)) / 100 })}
        />
      );
    case 'polygon':
      return (
        <NumberField
          label="Sides"
          value={p.sides ?? 6}
          onCommit={(sides) => setParams({ sides: Math.max(3, Math.min(24, Math.round(sides))) })}
        />
      );
    case 'star':
      return (
        <div className="field-grid">
          <NumberField
            label="Points"
            value={p.points ?? 5}
            onCommit={(n) => setParams({ points: Math.max(3, Math.min(24, Math.round(n))) })}
          />
          <NumberField
            label="Inner %"
            value={Math.round((p.inner ?? 0.45) * 100)}
            onCommit={(i) => setParams({ inner: Math.max(5, Math.min(95, i)) / 100 })}
          />
        </div>
      );
    case 'line':
      return (
        <>
          <div className="field-grid">
            <SelectField
              label="Start"
              value={p.start ?? 'none'}
              options={HEADS}
              onChange={(start) => setParams({ start })}
            />
            <SelectField
              label="End"
              value={p.end ?? 'none'}
              options={HEADS}
              onChange={(end) => setParams({ end })}
            />
          </div>
          <div className="field-grid">
            <NumberField
              label="Head size"
              value={p.head ?? 4}
              onCommit={(head) => setParams({ head: Math.max(1, Math.min(20, head)) })}
            />
            <NumberField
              label="Bend"
              value={Math.round(p.bend ?? 0)}
              onCommit={(bend) => setParams({ bend })}
            />
          </div>
          <p className="muted small">Drag the end points and the middle handle on the slide.</p>
        </>
      );
    case 'brace':
      return (
        <>
          <SelectField
            label="Kind"
            value={(p.kind ?? 'curly') as (typeof BRACE_KINDS)[number]}
            options={BRACE_KINDS.map((k) => ({ value: k, label: BRACE_LABELS[k] }))}
            onChange={(kind) => setParams({ kind })}
          />
          <div className="icon-row" role="group" aria-label="Points to">
            {DIRS.map((d) => (
              <IconButton
                icon={d.icon}
                key={d.value}
                className="icon"
                detail={`Points ${d.value}`}
                label={`Points ${d.value}`}
                aria-pressed={(p.dir ?? 'left') === d.value}
                onClick={() => setParams({ dir: d.value })}
              />
            ))}
          </div>
          {(p.kind ?? 'curly') === 'curly' && (
            <p className="muted small">Drag the orange handle to move the tip.</p>
          )}
        </>
      );
    case 'label':
      return (
        <div className="field-grid">
          <SelectField
            label="Marker"
            value={(p.marker ?? 'circle') as 'none' | 'circle' | 'triangle'}
            options={[
              { value: 'circle', label: 'Dot' },
              { value: 'triangle', label: 'Arrow' },
              { value: 'none', label: 'None' },
            ]}
            onChange={(marker) => setParams({ marker })}
          />
          <SelectField
            label="Frame"
            value={p.frame ?? 'none'}
            options={LABEL_FRAMES.map((f) => ({ value: f, label: FRAME_LABELS[f] }))}
            onChange={(frame) => setParams({ frame })}
          />
        </div>
      );
    case 'bubble':
      return (
        <div className="field-grid">
          <NumberField
            label="Radius"
            value={p.radius ?? 24}
            onCommit={(radius) => setParams({ radius: Math.max(0, radius) })}
          />
          <NumberField
            label="Tail width"
            value={p.tail ?? 48}
            onCommit={(tail) => setParams({ tail: Math.max(4, Math.min(400, tail)) })}
          />
        </div>
      );
    case 'ring':
      return (
        <div className="button-row">
          <CheckField
            label="Hand-drawn"
            checked={!!p.sketch}
            onChange={(sketch) =>
              setParams(
                sketch
                  ? { sketch, seed: p.seed ?? newSeed() }
                  : { sketch: undefined, seed: undefined },
              )
            }
          />
          {p.sketch && (
            <button type="button" className="small" onClick={() => setParams({ seed: newSeed() })}>
              Redraw
            </button>
          )}
        </div>
      );
    case 'block-arrow':
      return (
        <>
          <SelectField
            label="Kind"
            value={(p.kind ?? 'single') as (typeof BLOCK_KINDS)[number]}
            options={BLOCK_KINDS.map((k) => ({ value: k, label: BLOCK_LABELS[k] }))}
            onChange={(kind) => setParams({ kind })}
          />
          <div className="field-grid">
            {p.kind !== 'chevron' && (
              <NumberField
                label="Shaft %"
                value={Math.round((p.shaft ?? 0.5) * 100)}
                onCommit={(v) => setParams({ shaft: Math.max(5, Math.min(100, v)) / 100 })}
              />
            )}
            <NumberField
              label="Head"
              value={Math.round(p.headLen ?? 0)}
              onCommit={(headLen) => setParams({ headLen: Math.max(1, headLen) })}
            />
          </div>
          <p className="muted small">Rotate the arrow to point it elsewhere (Shift: 15° steps).</p>
        </>
      );
    case 'scalebar':
      return <ScaleBarFields {...props} />;
    default:
      return null;
  }
}

const newSeed = () => 1 + Math.floor(Math.random() * 1e6);

const BRACE_LABELS: Record<(typeof BRACE_KINDS)[number], string> = {
  curly: 'Curly { }',
  square: 'Square [ ]',
  round: 'Round ( )',
};
const BLOCK_LABELS: Record<(typeof BLOCK_KINDS)[number], string> = {
  single: 'Arrow',
  double: 'Double arrow',
  chevron: 'Chevron',
};
const FRAME_LABELS: Record<LabelFrame, string> = {
  none: 'None',
  outline: 'Outline',
  filled: 'Filled',
};
const DIRS: { value: Direction; icon: LucideIcon }[] = [
  { value: 'left', icon: ArrowLeft },
  { value: 'right', icon: ArrowRight },
  { value: 'up', icon: ArrowUp },
  { value: 'down', icon: ArrowDown },
];

/** Scale bar: value, unit, label position and the calibrated image it is linked to. */
function ScaleBarFields(props: {
  p: ShapeParams;
  setParams: (patch: Partial<ShapeParams>) => void;
  session: DeckSession;
  el: Element | null;
}) {
  const { p, setParams, session, el } = props;
  const section = el?.closest('section');
  const calibrated = section
    ? Array.from(section.querySelectorAll('[data-ss-scale]')).filter(
        (c) => c.closest('section') === section && readScale(c),
      )
    : [];
  const name = (c: Element) => {
    const src = c.getAttribute('src') ?? c.getAttribute('data-ss-src') ?? '';
    return c.getAttribute('alt') || src.split('/').pop() || 'SVG';
  };
  const linked = p.ref ? calibrated.find((c) => readScale(c)!.key === p.ref) : undefined;
  return (
    <>
      <div className="field-grid">
        <NumberField
          label="Length"
          value={p.value ?? 50}
          onCommit={(value) => value > 0 && setParams({ value })}
        />
        <TextField
          label="Unit"
          value={p.unit ?? 'µm'}
          onCommit={(unit) => setParams({ unit: unit.trim().slice(0, 12) })}
        />
      </div>
      <SelectField
        label="Label"
        value={p.labelPos ?? 'below'}
        options={LABEL_POSITIONS.map((v) => ({
          value: v,
          label: v === 'none' ? 'Hidden' : `${v[0]!.toUpperCase()}${v.slice(1)}`,
        }))}
        onChange={(labelPos) => setParams({ labelPos })}
      />
      {el && (
        <SelectField
          label="Linked to"
          value={linked ? readScale(linked)!.key : ''}
          options={[
            {
              value: '',
              label: p.ref && !linked ? '(image not on this slide)' : 'Nothing (manual)',
            },
            ...calibrated.map((c) => ({
              value: readScale(c)!.key,
              label: `${name(c)} (${Number(readScale(c)!.width.toPrecision(4))} ${readScale(c)!.unit} wide)`,
            })),
          ]}
          onChange={(key) =>
            session.linkScaleBar(el, calibrated.find((c) => readScale(c)!.key === key) ?? null)
          }
        />
      )}
      <p className="muted small">
        {linked
          ? 'The length follows the image. Dragging an end picks a round value.'
          : 'Not linked: size the bar yourself; the length only sets the label. Calibrate an image (Design → Image scale) to link bars to it.'}{' '}
        Thickness = H.
      </p>
    </>
  );
}
