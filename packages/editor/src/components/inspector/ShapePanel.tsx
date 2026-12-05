import {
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
import { Group, NumberField, PaintField, SelectField } from './fields';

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

const H_ALIGN: { value: HAlign; label: string; title: string }[] = [
  { value: 'left', label: '⇤', title: 'Text left' },
  { value: 'center', label: '↔', title: 'Text centre' },
  { value: 'right', label: '⇥', title: 'Text right' },
];
const V_ALIGN: { value: VAlign; label: string; title: string }[] = [
  { value: 'top', label: '⤒', title: 'Text top' },
  { value: 'middle', label: '↕', title: 'Text middle' },
  { value: 'bottom', label: '⤓', title: 'Text bottom' },
];

/** All values equal → that value, otherwise undefined (mixed). */
function common<T>(values: T[]): T | undefined {
  return values.every((v) => v === values[0]) ? values[0] : undefined;
}

/** Design tab → Shape: fill, stroke, dash, opacity, per-type parameters and text. */
export function ShapePanel({ session, shapes, revision, onEditPoints, editingPoints }: Props) {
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
  const key = `${revision}`;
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
          key={`sw${key}${strokeWidth}`}
          label="Width"
          value={strokeWidth ?? 0}
          onCommit={(w) => setStyle({ strokeWidth: Math.max(0, Math.min(200, w)) })}
        />
        <NumberField
          key={`op${key}${opacity}`}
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
      {p && <TypeFields p={p} setParams={setParams} key={`p${key}`} />}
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
      {single && p && p.type !== 'path' && p.type !== 'line' && (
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
      {single && closed && !textStyle && (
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
          <div className="icon-row" role="group" aria-label="Text alignment">
            {H_ALIGN.map((a) => (
              <button
                key={a.value}
                type="button"
                className="icon"
                title={a.title}
                aria-label={a.title}
                aria-pressed={textStyle.h === a.value}
                onClick={() => session.setShapeTextStyle([single], { h: a.value })}
              >
                {a.label}
              </button>
            ))}
            <span className="divider" />
            {V_ALIGN.map((a) => (
              <button
                key={a.value}
                type="button"
                className="icon"
                title={a.title}
                aria-label={a.title}
                aria-pressed={textStyle.v === a.value}
                onClick={() => session.setShapeTextStyle([single], { v: a.value })}
              >
                {a.label}
              </button>
            ))}
          </div>
        </>
      )}
    </Group>
  );
}

function TypeFields(props: { p: ShapeParams; setParams: (patch: Partial<ShapeParams>) => void }) {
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
    default:
      return null;
  }
}
