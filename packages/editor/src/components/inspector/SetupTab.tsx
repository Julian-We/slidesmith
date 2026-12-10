import { useEffect, useRef, useState } from 'react';
import {
  getSlideNumberStyle,
  setSlideNumberStyle,
  REVEAL_OPTIONS,
  type SlideNumberStyle,
  type RevealOptionName,
  type RevealOptionValue,
  type RevealOptions,
  type SlideSizeInfo,
} from '@slidesmith/deck-core';
import { api, ApiError, type LibStatus } from '../../api';
import { LibSetup } from '../LibUpdate';
import { SlideSizeRow } from '../SlideSizeDialog';
import type { DeckSession } from '../../session/DeckSession';
import { CheckField, Group, SelectField, effectLabel } from './fields';

const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml';

interface Props {
  session: DeckSession;
  section: Element | null;
  options: RevealOptions;
  readOnly: boolean;
  /** Bumped on every deck change. */
  revision: number;
  /** The deck loads `theme/custom.css`. */
  hasCustomCssLink: boolean;
  onError: (message: string) => void;
  /** `theme/custom.css` was written: reload it in the preview. */
  onCustomCssSaved: () => void;
  libStatus: LibStatus | null;
  onOpenLibUpdate: () => void;
  slideSize: SlideSizeInfo;
  onOpenSlideSize: () => void;
}

const SLIDE_NUMBER_FORMATS = [
  { value: 'off', label: 'Off' },
  { value: 'c', label: '3 (flat count)' },
  { value: 'c/t', label: '3 / 12' },
  { value: 'h.v', label: '2.1 (horizontal.vertical)' },
  { value: 'h/v', label: '2/1' },
];

function slideNumberValue(v: RevealOptionValue): string {
  if (v === false || v === 'false') return 'off';
  if (v === true) return 'h.v';
  return String(v);
}

/**
 * Slide number look: "Plain" is a marked block in `theme/custom.css` (works without slidesmith,
 * editable in the Custom CSS editor); "Box" is reveal.js's default. Not on the undo stack (like
 * other custom.css edits): choosing the other style again reverts it.
 */
function NumberStyleField(props: Props & { disabled: boolean }) {
  const { session, readOnly, hasCustomCssLink, onError, onCustomCssSaved } = props;
  const [style, setStyle] = useState<SlideNumberStyle | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api.customCss().then(
      (res) => live && setStyle(getSlideNumberStyle(res.css)),
      () => live && setStyle('box'),
    );
    return () => {
      live = false;
    };
  }, []);

  const change = async (next: SlideNumberStyle) => {
    setBusy(true);
    try {
      // Read the file again right before writing (it may have changed in the CSS editor).
      const current = await api.customCss();
      const css = setSlideNumberStyle(current.css, next);
      if (css === null) {
        onError(
          'The slide number block in theme/custom.css was edited by hand. Change it in Custom CSS.',
        );
        return;
      }
      if (css !== (current.css ?? '')) await api.saveCustomCss(css, current.version);
      if (next === 'plain' && !hasCustomCssLink) session.addCustomCssLink();
      setStyle(next);
      onCustomCssSaved();
    } catch (err) {
      onError(
        err instanceof ApiError && err.status === 409
          ? 'theme/custom.css changed on disk meanwhile. Try again.'
          : `Could not change theme/custom.css: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <SelectField
      label="Number style"
      value={style ?? 'box'}
      options={[
        { value: 'plain', label: 'Plain (theme colours)' },
        { value: 'box', label: 'Box (reveal.js default)' },
      ]}
      disabled={readOnly || props.disabled || busy || style === null}
      title="Stored in theme/custom.css"
      onChange={(v) => void change(v)}
    />
  );
}

function DeckSettings(props: Props) {
  const { session, options, readOnly, onError } = props;
  if (!options.ok) {
    return (
      <p className="muted small">
        These settings live in the deck’s <code>Reveal.initialize(…)</code> script, which slidesmith
        can’t edit here: {options.reason}
      </p>
    );
  }
  const { values, unknown } = options;
  const isUnknown = (n: RevealOptionName) => unknown.includes(n);
  const set = (name: RevealOptionName, value: RevealOptionValue) => {
    const error = session.setRevealOption(name, value);
    if (error) onError(error);
  };
  const disabled = (n: RevealOptionName) => readOnly || isUnknown(n);
  const scriptNote = (n: RevealOptionName) =>
    isUnknown(n) ? 'Set to a variable in the init script' : undefined;
  const number = slideNumberValue(values.slideNumber);
  const numberOptions = SLIDE_NUMBER_FORMATS.some((f) => f.value === number)
    ? SLIDE_NUMBER_FORMATS
    : [...SLIDE_NUMBER_FORMATS, { value: number, label: number }];
  return (
    <>
      <SelectField
        label="Slide numbers"
        value={number}
        options={numberOptions}
        disabled={disabled('slideNumber')}
        title={scriptNote('slideNumber')}
        onChange={(v) => set('slideNumber', v === 'off' ? false : v)}
      />
      <SelectField
        label="Show numbers"
        value={String(values.showSlideNumber)}
        options={[
          { value: 'all', label: 'Everywhere' },
          { value: 'speaker', label: 'Speaker view only' },
          { value: 'print', label: 'Print / PDF only' },
        ]}
        disabled={disabled('showSlideNumber') || number === 'off'}
        title={scriptNote('showSlideNumber')}
        onChange={(v) => set('showSlideNumber', v)}
      />
      <NumberStyleField {...props} disabled={number === 'off'} />
      <CheckField
        label="Navigation arrows"
        checked={values.controls !== false}
        disabled={disabled('controls')}
        title={scriptNote('controls')}
        onChange={(on) => set('controls', on)}
      />
      <SelectField
        label="Arrows"
        value={String(values.controlsLayout)}
        options={[
          { value: 'bottom-right', label: 'Bottom right' },
          { value: 'edges', label: 'At the edges' },
        ]}
        disabled={disabled('controlsLayout') || values.controls === false}
        title={scriptNote('controlsLayout')}
        onChange={(v) => set('controlsLayout', v)}
      />
      <CheckField
        label="Progress bar"
        checked={values.progress !== false}
        disabled={disabled('progress')}
        title={scriptNote('progress')}
        onChange={(on) => set('progress', on)}
      />
      <SelectField
        label="Transition"
        value={String(values.transition)}
        options={(REVEAL_OPTIONS.transition.values as readonly string[]).map((t) => ({
          value: t,
          label: effectLabel(t),
        }))}
        disabled={disabled('transition')}
        title={scriptNote('transition')}
        onChange={(v) => set('transition', v)}
      />
      <SelectField
        label="Speed"
        value={String(values.transitionSpeed)}
        options={(REVEAL_OPTIONS.transitionSpeed.values as readonly string[]).map((t) => ({
          value: t,
          label: effectLabel(t),
        }))}
        disabled={disabled('transitionSpeed')}
        title={scriptNote('transitionSpeed')}
        onChange={(v) => set('transitionSpeed', v)}
      />
    </>
  );
}

const COLOR_DELAY_MS = 400;

/** `#rgb`/`#rrggbb` for the colour input (other CSS colours only in the text field). */
function hexOf(value: string): string {
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toLowerCase() : '#ffffff';
}

function SlideSettings({ session, section, readOnly, onError }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stored = section?.getAttribute('data-background-color') ?? '';
  const [color, setColor] = useState(stored);
  // Follow undo/redo and slide changes (derived state, no effect).
  const [syncedFrom, setSyncedFrom] = useState({ stored, section });
  if (syncedFrom.stored !== stored || syncedFrom.section !== section) {
    setSyncedFrom({ stored, section });
    setColor(stored);
  }
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  if (!section) return null;
  const image = section.getAttribute('data-background-image') ?? '';
  const size = section.getAttribute('data-background-size') ?? 'cover';
  const setAttrs = (attrs: Record<string, string | null>, label: string) =>
    session.setSlideAttributes(section, attrs, label);
  const commitColor = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (value.trim() !== stored) {
      setAttrs({ 'data-background-color': value.trim() || null }, 'Background colour');
    }
  };

  return (
    <>
      <div className="field">
        <span>Background colour</span>
        <span className="color-row">
          <input
            type="color"
            aria-label="Background colour picker"
            value={hexOf(color)}
            disabled={readOnly}
            onChange={(e) => {
              const v = e.target.value;
              setColor(v);
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => commitColor(v), COLOR_DELAY_MS);
            }}
          />
          <input
            aria-label="Background colour"
            value={color}
            placeholder="Theme default"
            disabled={readOnly}
            onChange={(e) => setColor(e.target.value)}
            onBlur={() => commitColor(color)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitColor(color);
            }}
          />
          {stored && (
            <button
              type="button"
              className="icon"
              aria-label="Remove background colour"
              title="Remove background colour"
              disabled={readOnly}
              onClick={() => {
                setColor('');
                commitColor('');
              }}
            >
              ×
            </button>
          )}
        </span>
      </div>
      <div className="field">
        <span>Background image</span>
        <span className="color-row">
          <button type="button" disabled={readOnly} onClick={() => fileInput.current?.click()}>
            {image ? 'Replace…' : 'Choose…'}
          </button>
          {image && (
            <>
              <span className="muted small ellipsis" title={image}>
                {decodeURIComponent(image.split('/').pop() ?? image)}
              </span>
              <button
                type="button"
                className="icon"
                aria-label="Remove background image"
                title="Remove background image"
                disabled={readOnly}
                onClick={() =>
                  setAttrs(
                    { 'data-background-image': null, 'data-background-size': null },
                    'Remove background image',
                  )
                }
              >
                ×
              </button>
            </>
          )}
        </span>
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_TYPES}
          hidden
          data-testid="background-image-input"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) {
              session.setSlideBackgroundImage(section, file).catch((err: unknown) => {
                onError(err instanceof Error ? err.message : String(err));
              });
            }
          }}
        />
      </div>
      {image && (
        <SelectField
          label="Image size"
          value={size}
          options={[
            { value: 'cover', label: 'Fill the slide (crop)' },
            { value: 'contain', label: 'Fit inside the slide' },
            ...(['cover', 'contain'].includes(size) ? [] : [{ value: size, label: size }]),
          ]}
          disabled={readOnly}
          onChange={(v) => setAttrs({ 'data-background-size': v }, 'Background size')}
        />
      )}
    </>
  );
}

/** Deck-wide reveal.js options and the current slide's background. */
export function SetupTab(props: Props) {
  return (
    <>
      <Group title="Deck">
        <SlideSizeRow
          info={props.slideSize}
          readOnly={props.readOnly}
          onChange={props.onOpenSlideSize}
        />
        <DeckSettings {...props} />
      </Group>
      <Group title="This slide">
        <SlideSettings {...props} />
      </Group>
      <Group title="Deck files (lib/)">
        <LibSetup
          status={props.libStatus}
          readOnly={props.readOnly}
          onOpen={props.onOpenLibUpdate}
        />
      </Group>
    </>
  );
}
