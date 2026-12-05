import { useState, type ReactNode } from 'react';
import { isValidColor } from '@slidesmith/deck-core';

/** A number field that commits on Enter or blur (re-mount it with `key` when the value changes). */
export function NumberField(props: {
  label: string;
  value: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(String(Math.round(props.value * 10) / 10));
  const commit = () => {
    const n = Number(text);
    if (Number.isFinite(n) && n !== props.value) props.onCommit(n);
    else setText(String(Math.round(props.value * 10) / 10));
  };
  return (
    <label className="num-field">
      <span>{props.label}</span>
      <input
        type="number"
        value={text}
        disabled={props.disabled}
        aria-label={props.label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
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

export function Group(props: { title: string; children: ReactNode }) {
  return (
    <section className="inspector-group" aria-label={props.title}>
      <h3 className="inspector-heading">{props.title}</h3>
      {props.children}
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
