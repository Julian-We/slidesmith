import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  FIXED_COLOURS,
  REVEAL_THEMES,
  SYSTEM_FONTS,
  fontStack,
  isValidColor,
  readThemeDesign,
  themeBlockCss,
  type BundledFont,
  type FontChoice,
  type ThemeBackground,
  type ThemeDesign,
} from '@slidesmith/deck-core';
import { api } from '../api';
import type { DeckSession, SessionSnapshot } from '../session/DeckSession';
import type { PreviewController } from '../preview/PreviewController';
import { Group, NumberField, SelectField } from './inspector/fields';

/** Saved this long after the last change (the preview shows changes at once). */
export const THEME_SAVE_DELAY_MS = 400;

const FONT_FILE_ACCEPT = '.woff2,.woff,.ttf,.otf';
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/avif';

type ColorKey = 'backgroundColor' | 'mainColor' | 'headingColor' | 'linkColor' | 'selectionColor';
type FontKey = 'mainFont' | 'headingFont' | 'codeFont';
type SizeKey = 'mainSize' | 'h1Size' | 'h2Size' | 'h3Size';

const COLOR_ROWS: { key: ColorKey; label: string; cssVar: string }[] = [
  { key: 'backgroundColor', label: 'Background', cssVar: '--r-background-color' },
  { key: 'mainColor', label: 'Text', cssVar: '--r-main-color' },
  { key: 'headingColor', label: 'Headings', cssVar: '--r-heading-color' },
  { key: 'linkColor', label: 'Links / accent', cssVar: '--r-link-color' },
  { key: 'selectionColor', label: 'Selection', cssVar: '--r-selection-background-color' },
];
const FONT_ROWS: { key: FontKey; label: string; cssVar: string }[] = [
  { key: 'mainFont', label: 'Body', cssVar: '--r-main-font' },
  { key: 'headingFont', label: 'Headings', cssVar: '--r-heading-font' },
  { key: 'codeFont', label: 'Code', cssVar: '--r-code-font' },
];
const SIZE_ROWS: { key: SizeKey; label: string; cssVar: string }[] = [
  { key: 'mainSize', label: 'Body (px)', cssVar: '--r-main-font-size' },
  { key: 'h1Size', label: 'Heading 1 (px)', cssVar: '--r-heading1-size' },
  { key: 'h2Size', label: 'Heading 2 (px)', cssVar: '--r-heading2-size' },
  { key: 'h3Size', label: 'Heading 3 (px)', cssVar: '--r-heading3-size' },
];
const OTHER_VARS = [
  '--r-heading-font-weight',
  '--r-heading-text-transform',
  '--r-heading-letter-spacing',
  '--r-heading-line-height',
];
const ALL_VARS = [...COLOR_ROWS, ...FONT_ROWS, ...SIZE_ROWS]
  .map((r) => r.cssVar)
  .concat(OTHER_VARS);
const NEUTRALS = ['#ffffff', '#f5f5f5', '#222222', '#000000'];

/** The block CSS for the live preview: URLs absolute (bundled fonts from /vendor/). */
function previewCss(design: ThemeDesign, fonts: readonly BundledFont[]): string {
  return themeBlockCss(design, fonts)
    .replaceAll('url("../lib/fonts/', 'url("/vendor/fonts/')
    .replaceAll('url("../', 'url("/deck/');
}

/** A family name from a font file name: `Open-Sans_Bold.woff2` → `Open Sans Bold`. */
export function familyFromFileName(name: string): string {
  const stem = name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
  return stem.replace(/\s+(Regular|Normal|Book|Roman)$/i, '').trim() || 'My font';
}

function fontKey(f: FontChoice | undefined): string {
  if (!f) return '';
  switch (f.kind) {
    case 'system':
      return `system:${f.id}`;
    case 'bundled':
      return `bundled:${f.id}`;
    case 'file':
      return `file:${f.src}`;
    case 'css':
      return 'css';
  }
}

const px = (v: string | undefined) => {
  const m = /^(-?[\d.]+)px$/.exec(v ?? '');
  return m ? parseFloat(m[1]!) : undefined;
};

interface Props {
  session: DeckSession;
  snap: SessionSnapshot;
  controller: PreviewController | null;
  onClose: () => void;
}

export default function ThemePanel({ session, snap, controller, onClose }: Props) {
  const readOnly = snap.readOnly;
  const [fonts, setFonts] = useState<BundledFont[]>([]);
  const [design, setDesign] = useState<ThemeDesign | null>(null);
  const [broken, setBroken] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [effective, setEffective] = useState<Record<string, string>>({});
  const [uploads, setUploads] = useState<FontChoice[]>([]);
  const designRef = useRef<ThemeDesign | null>(null);
  const fontsRef = useRef<BundledFont[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingKey = useRef<string | undefined>(undefined);
  /** Local changes not saved yet (outside changes must not replace them). */
  const dirty = useRef(false);
  /** The same for rendering. */
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let live = true;
    api.fonts().then(
      (list) => {
        if (!live) return;
        fontsRef.current = list;
        setFonts(list);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  // Read the saved design (again after undo/redo or any other write of custom.css).
  useEffect(() => {
    let live = true;
    session.readCssBlock('theme').then(
      ({ css }) => {
        if (!live || dirty.current) return;
        const read = readThemeDesign(css);
        designRef.current = read.design;
        setDesign(read.design);
        setBroken(read.broken);
      },
      (err: unknown) => live && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [session, snap.cssRevision]);

  // Effective values from the preview (theme defaults shown as placeholders).
  useEffect(() => {
    if (!controller) return;
    const read = () => {
      const values = controller.themeValues(ALL_VARS);
      if (values) setEffective(values);
    };
    read();
    return controller.onStylesChanged(read);
  }, [controller]);

  const save = useCallback(async () => {
    timer.current = null;
    const next = designRef.current;
    if (!next) return;
    const key = pendingKey.current;
    try {
      await session.setThemeDesign(next, fontsRef.current, key);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      controller?.previewThemeCss(null);
    } finally {
      if (!timer.current) {
        dirty.current = false;
        setPending(false);
      }
    }
  }, [session, controller]);

  // Save a pending change when the panel closes.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        void save();
      }
    },
    [save],
  );

  const change = (patch: Partial<ThemeDesign>, key: string, now = false) => {
    if (!designRef.current || readOnly || broken) return;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      // Another control: save the previous run as its own undo step first.
      if (pendingKey.current !== key) void save();
    }
    const next: ThemeDesign = { ...designRef.current, ...patch };
    for (const k of Object.keys(patch) as (keyof ThemeDesign)[]) {
      if (next[k] === undefined) delete next[k];
    }
    designRef.current = next;
    setDesign(next);
    dirty.current = true;
    setPending(true);
    controller?.previewThemeCss(previewCss(next, fontsRef.current));
    pendingKey.current = key;
    timer.current = setTimeout(() => void save(), now ? 0 : THEME_SAVE_DELAY_MS);
  };

  const uploadFont = async (file: File, slot: FontKey) => {
    try {
      const { path } = await api.uploadAsset(file, file.name);
      const font: FontChoice = { kind: 'file', family: familyFromFileName(file.name), src: path };
      setUploads((u) => [...u.filter((f) => fontKey(f) !== fontKey(font)), font]);
      change({ [slot]: font }, `theme:${slot}`, true);
    } catch (err) {
      setError(`Could not add the font: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const uploadBackground = async (file: File) => {
    try {
      const { path } = await api.uploadAsset(file, file.name);
      change({ background: { kind: 'image', src: path } }, 'theme:background', true);
    } catch (err) {
      setError(`Could not add the picture: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /** File fonts of the design and this session's uploads (one entry per file). */
  const fileFonts: FontChoice[] = [];
  for (const f of [...FONT_ROWS.map((r) => design?.[r.key]), ...uploads] as (
    FontChoice | undefined
  )[]) {
    if (f?.kind === 'file' && !fileFonts.some((g) => fontKey(g) === fontKey(f))) fileFonts.push(f);
  }

  const renameFamily = (src: string, family: string) => {
    const patch: Partial<ThemeDesign> = {};
    for (const r of FONT_ROWS) {
      const f = designRef.current?.[r.key];
      if (f?.kind === 'file' && f.src === src) patch[r.key] = { ...f, family };
    }
    setUploads((u) => u.map((f) => (f.kind === 'file' && f.src === src ? { ...f, family } : f)));
    change(patch, `theme:family:${src}`);
  };

  const disabled = readOnly || broken || design === null;
  const shown = design ?? {};

  // Values the panel set that something later in custom.css overrides (read from the preview
  // once the saved file is shown; while a change is pending the preview shows the panel's CSS).
  const overridden: string[] = [];
  if (!pending) {
    const check = (label: string, cssVar: string, written: string | undefined) => {
      const actual = effective[cssVar];
      if (written !== undefined && actual && actual !== written) overridden.push(label);
    };
    for (const r of COLOR_ROWS) check(r.label, r.cssVar, shown[r.key]);
    for (const r of FONT_ROWS) {
      const f = shown[r.key];
      check(`${r.label} font`, r.cssVar, f && fontStack(f));
    }
    for (const r of SIZE_ROWS) {
      const v = shown[r.key];
      check(r.label, r.cssVar, v === undefined ? undefined : `${Math.round(v * 1000) / 1000}px`);
    }
  }

  return (
    <aside className="html-panel theme-panel" aria-label="Theme">
      <div className="html-panel-head">
        <strong>Theme</strong>
        <div className="spacer" />
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <BundledFontFaces fonts={fonts} />
      <div className="theme-body">
        <p className="muted small">
          Stored in <code>theme/custom.css</code> on top of the base theme; blank fields keep the
          theme’s value. Undo works as for slides.
        </p>
        {broken && (
          <p className="warning small" role="alert">
            The theme block in <code>theme/custom.css</code> was edited by hand (its end marker is
            missing). Fix it in Custom CSS to design the theme here.
          </p>
        )}
        {overridden.length > 0 && (
          <p className="warning small" data-testid="theme-overridden">
            Set in your own CSS later in <code>theme/custom.css</code> (wins over the panel):{' '}
            {overridden.join(', ')}.
          </p>
        )}
        {(error ?? snap.cssError) && (
          <p className="error small" role="alert">
            {error ?? snap.cssError}
          </p>
        )}

        <Group title="Base theme">
          <SelectField
            label="Theme"
            value={snap.theme ?? ''}
            options={[
              ...(snap.theme === null ? [{ value: '', label: '(other)' }] : []),
              ...REVEAL_THEMES.map((t) => ({ value: t as string, label: t })),
            ]}
            disabled={readOnly}
            onChange={(v) => v && session.setTheme(v)}
          />
        </Group>

        <Group title="Colours">
          {COLOR_ROWS.map((r) => (
            <ThemeColorField
              key={r.key}
              label={r.label}
              value={shown[r.key]}
              effective={effective[r.cssVar]}
              disabled={disabled}
              onChange={(v) => change({ [r.key]: v }, `theme:${r.key}`)}
            />
          ))}
        </Group>

        <Group title="Fonts">
          {FONT_ROWS.map((r) => (
            <FontField
              key={r.key}
              label={r.label}
              value={shown[r.key]}
              effective={effective[r.cssVar]}
              fonts={fonts}
              fileFonts={fileFonts}
              disabled={disabled}
              onChange={(f) => change({ [r.key]: f }, `theme:${r.key}`)}
              onUpload={(file) => void uploadFont(file, r.key)}
              onRename={renameFamily}
            />
          ))}
          <p className="muted small">
            System fonts look different on computers without them. Bundled fonts are copied into the
            deck’s <code>lib/fonts/</code>.
          </p>
        </Group>

        <Group title="Text sizes">
          {SIZE_ROWS.map((r) => (
            <Resettable
              key={r.key}
              label={r.label}
              set={shown[r.key] !== undefined}
              disabled={disabled}
              onReset={() => change({ [r.key]: undefined }, `theme:${r.key}`, true)}
            >
              <NumberField
                label={r.label}
                value={shown[r.key] ?? px(effective[r.cssVar]) ?? 0}
                disabled={disabled}
                onCommit={(n) => n > 0 && change({ [r.key]: n }, `theme:${r.key}`)}
              />
            </Resettable>
          ))}
        </Group>

        <Group title="Headings">
          <SelectField
            label="Weight"
            value={shown.headingWeight === undefined ? '' : String(shown.headingWeight)}
            options={[
              {
                value: '',
                label: `Theme default${effectiveNote(effective['--r-heading-font-weight'])}`,
              },
              { value: '400', label: 'Regular (400)' },
              { value: '500', label: 'Medium (500)' },
              { value: '700', label: 'Bold (700)' },
              { value: '900', label: 'Black (900)' },
            ]}
            disabled={disabled}
            onChange={(v) =>
              change({ headingWeight: v ? Number(v) : undefined }, 'theme:headingWeight', true)
            }
          />
          <SelectField
            label="Capitals"
            value={
              shown.headingUppercase === undefined ? '' : shown.headingUppercase ? 'upper' : 'none'
            }
            options={[
              {
                value: '',
                label: `Theme default${effectiveNote(effective['--r-heading-text-transform'])}`,
              },
              { value: 'upper', label: 'UPPERCASE' },
              { value: 'none', label: 'As typed' },
            ]}
            disabled={disabled}
            onChange={(v) =>
              change(
                { headingUppercase: v === '' ? undefined : v === 'upper' },
                'theme:headingUppercase',
                true,
              )
            }
          />
          <Resettable
            label="Letter spacing"
            set={shown.headingLetterSpacing !== undefined}
            disabled={disabled}
            onReset={() =>
              change({ headingLetterSpacing: undefined }, 'theme:headingLetterSpacing', true)
            }
          >
            <NumberField
              label="Letter spacing (% of size)"
              value={Math.round((shown.headingLetterSpacing ?? 0) * 1000) / 10}
              disabled={disabled}
              onCommit={(n) =>
                change({ headingLetterSpacing: n / 100 }, 'theme:headingLetterSpacing')
              }
            />
          </Resettable>
          <Resettable
            label="Line height"
            set={shown.headingLineHeight !== undefined}
            disabled={disabled}
            onReset={() =>
              change({ headingLineHeight: undefined }, 'theme:headingLineHeight', true)
            }
          >
            <NumberField
              label="Line height (%)"
              value={Math.round(
                (shown.headingLineHeight ?? (Number(effective['--r-heading-line-height']) || 1.2)) *
                  100,
              )}
              disabled={disabled}
              onCommit={(n) =>
                n > 0 && change({ headingLineHeight: n / 100 }, 'theme:headingLineHeight')
              }
            />
          </Resettable>
        </Group>

        <Group title="Background">
          <BackgroundField
            value={shown.background}
            disabled={disabled}
            onChange={(bg, now) => change({ background: bg }, 'theme:background', now)}
            onUpload={(file) => void uploadBackground(file)}
          />
          <p className="muted small">
            The background colour (Colours) shows under gradients and pictures. Slides with their
            own background keep it.
          </p>
        </Group>

        <div className="button-row">
          <button
            type="button"
            disabled={disabled || Object.keys(shown).length === 0}
            onClick={() =>
              change(
                Object.fromEntries(Object.keys(shown).map((k) => [k, undefined])),
                'theme:reset',
                true,
              )
            }
          >
            Reset to base theme
          </button>
        </div>
      </div>
    </aside>
  );
}

const effectiveNote = (v: string | undefined) => (v ? ` (${v})` : '');

/** A field with a "default" button when a value is set. */
function Resettable(props: {
  label: string;
  set: boolean;
  disabled: boolean;
  onReset: () => void;
  children: ReactNode;
}) {
  return (
    <div className={`theme-row${props.set ? ' is-set' : ''}`}>
      {props.children}
      <button
        type="button"
        className="theme-reset"
        disabled={props.disabled || !props.set}
        title="Use the theme’s value"
        aria-label={`${props.label}: theme default`}
        onClick={props.onReset}
      >
        ↺
      </button>
    </div>
  );
}

function ThemeColorField(props: {
  label: string;
  value: string | undefined;
  effective: string | undefined;
  disabled: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const { value } = props;
  const shown = value ?? props.effective ?? '';
  const hex = /^#[0-9a-f]{6}$/i.test(shown) ? shown : '#000000';
  const swatch = (c: string) => (
    <button
      key={c}
      type="button"
      className="swatch"
      style={{ background: c }}
      title={c}
      aria-label={`${props.label}: ${c}`}
      aria-pressed={value === c}
      disabled={props.disabled}
      onClick={() => props.onChange(c)}
    />
  );
  return (
    <div className="field theme-color" role="group" aria-label={props.label}>
      <span>{props.label}</span>
      <div className="theme-color-body">
        <div className="swatches">
          {NEUTRALS.map(swatch)}
          <span className="swatch-gap" />
          {FIXED_COLOURS.map(swatch)}
        </div>
        <div className="theme-row">
          <span className="swatch current" style={{ background: shown || 'transparent' }} />
          <input
            type="color"
            className="swatch-picker"
            aria-label={`${props.label} custom colour`}
            value={hex}
            disabled={props.disabled}
            onChange={(e) => props.onChange(e.target.value)}
          />
          <ColorInput
            key={value ?? ''}
            label={props.label}
            value={value ?? ''}
            placeholder={props.effective ? `theme: ${props.effective}` : 'theme default'}
            disabled={props.disabled}
            onChange={props.onChange}
          />
          <button
            type="button"
            className="theme-reset"
            disabled={props.disabled || value === undefined}
            title="Use the theme’s colour"
            aria-label={`${props.label}: theme default`}
            onClick={() => props.onChange(undefined)}
          >
            ↺
          </button>
        </div>
      </div>
    </div>
  );
}

function ColorInput(props: {
  label: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const [text, setText] = useState(props.value);
  return (
    <input
      className="paint-text"
      aria-label={`${props.label} value`}
      value={text}
      placeholder={props.placeholder}
      disabled={props.disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const v = text.trim();
        if (v === props.value) return;
        if (!v) props.onChange(undefined);
        else if (isValidColor(v) || /^var\(--[\w-]+(,\s*[^()]+)?\)$/i.test(v)) props.onChange(v);
        else setText(props.value);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function FontField(props: {
  label: string;
  value: FontChoice | undefined;
  effective: string | undefined;
  fonts: BundledFont[];
  fileFonts: FontChoice[];
  disabled: boolean;
  onChange: (f: FontChoice | undefined) => void;
  onUpload: (file: File) => void;
  onRename: (src: string, family: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const { value } = props;
  const pick = (key: string) => {
    if (key === '') return props.onChange(undefined);
    if (key === 'upload') return fileInput.current?.click();
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    if (kind === 'system') props.onChange({ kind: 'system', id: id as 'sans' });
    else if (kind === 'bundled') {
      const f = props.fonts.find((b) => b.id === id);
      if (f) props.onChange({ kind: 'bundled', id, family: f.family, category: f.category });
    } else if (kind === 'file') {
      const f = props.fileFonts.find((g) => fontKey(g) === key);
      if (f) props.onChange(f);
    }
  };
  const sample = value ? fontStack(value) : props.effective;
  return (
    <div className="theme-font">
      <label className="field">
        <span>{props.label}</span>
        <select
          aria-label={`${props.label} font`}
          value={fontKey(value)}
          disabled={props.disabled}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">Theme default</option>
          {value?.kind === 'css' && <option value="css">{value.value}</option>}
          <optgroup label="Bundled (works offline)">
            {props.fonts.map((f) => (
              <option key={f.id} value={`bundled:${f.id}`}>
                {f.family}
              </option>
            ))}
          </optgroup>
          <optgroup label="System">
            {SYSTEM_FONTS.map((f) => (
              <option key={f.id} value={`system:${f.id}`}>
                {f.label}
              </option>
            ))}
          </optgroup>
          {props.fileFonts.length > 0 && (
            <optgroup label="Your fonts">
              {props.fileFonts.map((f) => (
                <option key={fontKey(f)} value={fontKey(f)}>
                  {f.kind === 'file' ? f.family : ''}
                </option>
              ))}
            </optgroup>
          )}
          <option value="upload">Add font file…</option>
        </select>
      </label>
      <input
        ref={fileInput}
        type="file"
        hidden
        accept={FONT_FILE_ACCEPT}
        aria-label={`${props.label} font file`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) props.onUpload(file);
        }}
      />
      <div className="font-sample" style={{ fontFamily: sample }} aria-hidden="true">
        Aa Bb 123 – The quick brown fox
      </div>
      {value?.kind === 'file' && (
        <FamilyName
          key={value.src}
          value={value.family}
          disabled={props.disabled}
          onCommit={(family) => props.onRename(value.src, family)}
        />
      )}
    </div>
  );
}

function FamilyName(props: { value: string; disabled: boolean; onCommit: (v: string) => void }) {
  const [text, setText] = useState(props.value);
  const commit = () => {
    const v = text.trim().replace(/["\\]/g, '');
    if (v && v !== props.value) props.onCommit(v);
    else setText(props.value);
  };
  return (
    <label className="field">
      <span>Family name</span>
      <input
        value={text}
        disabled={props.disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

/** @font-face rules for the bundled fonts in the editor page (font samples). */
function BundledFontFaces({ fonts }: { fonts: BundledFont[] }) {
  const css = fonts
    .map((f) => {
      const file = f.files.find((x) => x.weight === 400 && x.style === 'normal') ?? f.files[0];
      return file
        ? `@font-face{font-family:"${f.family}";src:url("/vendor/fonts/${f.id}/${file.file}") format("woff2");` +
            (file.unicodeRange ? `unicode-range:${file.unicodeRange};` : '') +
            'font-display:swap}'
        : '';
    })
    .join('\n');
  return <style>{css}</style>;
}

function BackgroundField(props: {
  value: ThemeBackground | undefined;
  disabled: boolean;
  onChange: (bg: ThemeBackground | undefined, now?: boolean) => void;
  onUpload: (file: File) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const bg = props.value;
  const kind = bg?.kind ?? '';
  const grad = bg && bg.kind !== 'image' ? bg : null;
  return (
    <>
      <SelectField
        label="Fill"
        value={kind}
        options={[
          { value: '', label: 'Colour only' },
          { value: 'linear', label: 'Linear gradient' },
          { value: 'radial', label: 'Radial gradient' },
          { value: 'image', label: 'Picture' },
        ]}
        disabled={props.disabled}
        onChange={(v) => {
          if (v === '') props.onChange(undefined, true);
          else if (v === 'image') fileInput.current?.click();
          else
            props.onChange(
              {
                kind: v,
                from: grad?.from ?? '#ffffff',
                to: grad?.to ?? '#d0d8e8',
                ...(v === 'linear' ? { angle: grad?.angle ?? 180 } : {}),
              },
              true,
            );
        }}
      />
      <input
        ref={fileInput}
        type="file"
        hidden
        accept={IMAGE_ACCEPT}
        aria-label="Background picture file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) props.onUpload(file);
        }}
      />
      {grad && (
        <>
          <GradientColor
            label="From"
            value={grad.from}
            disabled={props.disabled}
            onChange={(from) => props.onChange({ ...grad, from })}
          />
          <GradientColor
            label="To"
            value={grad.to}
            disabled={props.disabled}
            onChange={(to) => props.onChange({ ...grad, to })}
          />
          {grad.kind === 'linear' && (
            <NumberField
              label="Angle (°)"
              value={grad.angle ?? 180}
              disabled={props.disabled}
              onCommit={(angle) => props.onChange({ ...grad, angle })}
            />
          )}
        </>
      )}
      {bg?.kind === 'image' && (
        <div className="theme-row">
          <code className="theme-file" title={bg.src}>
            {bg.src.replace(/^assets\//, '')}
          </code>
          <button
            type="button"
            disabled={props.disabled}
            onClick={() => fileInput.current?.click()}
          >
            Choose…
          </button>
        </div>
      )}
    </>
  );
}

function GradientColor(props: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const hex = /^#[0-9a-f]{6}$/i.test(props.value) ? props.value : '#000000';
  return (
    <label className="field color-field">
      <span>{props.label}</span>
      <input
        type="color"
        aria-label={`Gradient ${props.label.toLowerCase()} colour`}
        value={hex}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <ColorInput
        key={props.value}
        label={`Gradient ${props.label.toLowerCase()}`}
        value={props.value}
        placeholder=""
        disabled={props.disabled}
        onChange={(v) => v && props.onChange(v)}
      />
    </label>
  );
}
