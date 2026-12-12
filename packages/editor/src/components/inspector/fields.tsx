import { useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ChevronRight, Info } from 'lucide-react';
import { foldsVersion, isFolded, subscribeFolds, toggleFold } from '../../ui/folds';
import { FIXED_COLOURS, THEME_COLOURS, isValidColor } from '@slidesmith/deck-core';
import { withMergeHint } from '../../session/merge-hint';

/** A number field that commits on Enter, blur, or each arrow-button/arrow-key step. */
export function NumberField(props: {
  label: string;
  /** The label sits inside the field (X/Y/W/H grid). */
  compact?: boolean;
  value: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const shown = (v: number) => String(Math.round(v * 10) / 10);
  const [text, setText] = useState(shown(props.value));
  // Show outside changes (another element selected, undo, a drag on the canvas).
  const [prev, setPrev] = useState(props.value);
  if (props.value !== prev) {
    setPrev(props.value);
    setText(shown(props.value));
  }
  const commit = (raw = text) => {
    const n = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(n) && n !== props.value) props.onCommit(n);
    else if (raw.trim() === '' || !Number.isFinite(n)) setText(shown(props.value));
  };
  return (
    <label className={props.compact ? 'num-field compact' : 'num-field'}>
      <span>{props.label}</span>
      <input
        type="number"
        value={text}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={(e) => {
          setText(e.target.value);
          // Arrow buttons and ArrowUp/Down step the value: no inputType (Chromium, WebKit) or
          // insertReplacementText (Firefox); typing has another one. Apply each step at once;
          // a run of steps on this field is one undo step.
          const ev = e.nativeEvent as Partial<InputEvent>;
          if (!ev.inputType || ev.inputType === 'insertReplacementText') {
            const raw = e.target.value;
            withMergeHint(`field:${props.label}`, () => commit(raw));
          }
        }}
        onBlur={() => commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}

/** A text field that commits on Enter or blur (re-mount it with `key` when the value changes). */
export function TextField(props: {
  label: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(props.value);
  const commit = () => {
    if (text !== props.value) props.onCommit(text);
  };
  return (
    <label className="field">
      <span>{props.label}</span>
      <input
        value={text}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    </label>
  );
}

export function SelectField<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  title?: string;
  onChange: (value: T) => void;
}) {
  return (
    <label className="field" title={props.title}>
      <span>{props.label}</span>
      <select
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.value as T)}
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CheckField(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  title?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="check" title={props.title}>
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  );
}

/**
 * An inspector section: the heading folds it (remembered per `id`, default the title); `help`
 * is a longer explanation shown behind the ⓘ button.
 */
export function Group(props: {
  title: string;
  id?: string;
  help?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = props.id ?? props.title;
  useSyncExternalStore(subscribeFolds, foldsVersion);
  const folded = isFolded(id);
  const [helpOpen, setHelpOpen] = useState(false);
  const bodyId = useId();
  return (
    <section
      className={`inspector-group${folded ? ' folded' : ''}${props.className ? ` ${props.className}` : ''}`}
      aria-label={props.title}
    >
      <div className="inspector-heading-row">
        <h3 className="inspector-heading">
          <button
            type="button"
            className="fold-button"
            aria-expanded={!folded}
            aria-controls={folded ? undefined : bodyId}
            onClick={() => toggleFold(id)}
          >
            <ChevronRight size={14} strokeWidth={2} className="chev" aria-hidden="true" />
            {props.title}
          </button>
        </h3>
        {props.help && !folded && (
          <button
            type="button"
            className="help-button"
            aria-label={`About ${props.title}`}
            aria-expanded={helpOpen}
            data-tip={helpOpen ? 'Hide explanation' : 'Explain'}
            onClick={() => setHelpOpen(!helpOpen)}
          >
            <Info size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
      {!folded && (
        <div className="inspector-group-body" id={bodyId}>
          {helpOpen && props.help && <div className="group-help muted small">{props.help}</div>}
          {props.children}
        </div>
      )}
    </section>
  );
}

export const effectLabel = (e: string) => e.charAt(0).toUpperCase() + e.slice(1).replace(/-/g, ' ');

/** Colour text input; re-mounted with `key` when the value changes from outside. */
function ColorText(props: {
  label: string;
  value: string;
  onChange: (v: string | undefined) => void;
}) {
  const [text, setText] = useState(props.value);
  return (
    <input
      aria-label={props.label}
      value={text}
      placeholder="unchanged"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const v = text.trim();
        if (!v) props.onChange(undefined);
        else if (isValidColor(v)) props.onChange(v);
        else setText(props.value);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function ColorField(props: {
  label: string;
  value: string;
  onChange: (v: string | undefined) => void;
}) {
  const hex = /^#[0-9a-f]{6}$/i.test(props.value) ? props.value : '#000000';
  return (
    <label className="field color-field">
      <span>{props.label}</span>
      <input
        type="color"
        aria-label={`${props.label} colour`}
        value={hex}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <ColorText key={props.value} {...props} />
    </label>
  );
}

/**
 * SVG paint: None (if allowed), theme colours (stored as `var(--r-…)`, follow the theme), a fixed
 * colour-blind-safe palette, or any colour. `value` null = none; undefined = mixed / unchanged.
 */
export function PaintField(props: {
  label: string;
  value: string | null | undefined;
  allowNone?: boolean;
  /** Text shown for undefined (e.g. "unchanged" for layer states). */
  emptyLabel?: string;
  onChange: (v: string | null | undefined) => void;
}) {
  const { value } = props;
  const swatch = (v: string | null, name: string) => {
    const pressed = v === value;
    return (
      <button
        key={name}
        type="button"
        className={`swatch${v === null ? ' none' : ''}`}
        style={v ? { background: v } : undefined}
        title={name}
        aria-label={`${props.label}: ${name}`}
        aria-pressed={pressed}
        onClick={() => props.onChange(v)}
      />
    );
  };
  const custom = typeof value === 'string' ? value : '';
  const hex = /^#[0-9a-f]{6}$/i.test(custom) ? custom : '#000000';
  return (
    <div className="field paint-field" role="group" aria-label={props.label}>
      <span>{props.label}</span>
      <div className="swatches">
        {props.allowNone && swatch(null, 'None')}
        {THEME_COLOURS.map((c) => swatch(c.value, `Theme ${c.name.toLowerCase()}`))}
        <span className="swatch-gap" />
        {FIXED_COLOURS.map((c) => swatch(c, c))}
        <input
          type="color"
          className="swatch-picker"
          aria-label={`${props.label} custom colour`}
          title="Custom colour"
          value={hex}
          onChange={(e) => props.onChange(e.target.value)}
        />
      </div>
      <PaintText
        key={custom}
        label={props.label}
        value={custom}
        placeholder={value === null ? 'none' : (props.emptyLabel ?? '')}
        onChange={(v) =>
          props.onChange(v === undefined ? (props.emptyLabel ? undefined : null) : v)
        }
      />
    </div>
  );
}

function PaintText(props: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (v: string | undefined) => void;
}) {
  const [text, setText] = useState(props.value);
  return (
    <input
      className="paint-text"
      aria-label={`${props.label} value`}
      value={text}
      placeholder={props.placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const v = text.trim();
        if (v === props.value) return;
        if (!v) props.onChange(undefined);
        else if (isValidColor(v) || /^var\(--[\w-]+(,\s*#[0-9a-f]{3,8})?\)$/i.test(v))
          props.onChange(v);
        else setText(props.value);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}
