/**
 * AI requests of the editor (Phase 6): one request at a time, only on explicit user action.
 *
 * Slide and animation suggestions are shown on the canvas (the deck is locked meanwhile) until the
 * user accepts or rejects them; notes proposals are shown in the notes pane. Accepting goes through
 * DeckSession as one undo step. Model choice and recent instructions live in localStorage only.
 */
import {
  applyAiAnimation as applyAiAnimationOnCopy,
  notesHtmlForAi,
  outlineOf,
  prepareSlideForAi,
  restoreFromAi,
  sanitizeNotesHtml,
  shapeText,
  slideTextForAi,
  svgSummaryForAi,
  validateAiAnimation,
  isShape,
  getSlideAt,
  SVG_PREFIX_ATTR,
  type AiAnimation,
  type PreparedSlide,
  type SvgMeasure,
} from '@slidesmith/deck-core';
import { ApiError, type Api } from '../api';
import type { DeckSession } from './DeckSession';

export const AI_MODEL_LABELS: Record<string, string> = {
  'claude-opus-5-5': 'Opus 5.5',
  'claude-sonnet-5-5': 'Sonnet 5.5',
  'claude-haiku-5-5': 'Haiku 5.5',
};
const DEFAULT_MODEL = 'claude-opus-5-5';
const MODEL_KEY = 'slidesmith.aiModel';
const RECENT_KEY = 'slidesmith.aiRecent';
const MAX_RECENT = 10;

export type NotesAction = 'draft' | 'improve' | 'shorten' | 'custom';
export type AiKind = 'slide' | 'anim' | 'notes';

/** What the canvas needs to do for the AI (PreviewController). */
export interface AiHost {
  showSuggestion(s: { section: Element; mode: 'edit' | 'new' } | null): void;
  canvasSize(): { width: number; height: number };
  svgMeasure(svg: Element): SvgMeasure | null;
}

export type AiPending =
  | {
      kind: 'slide';
      mode: 'edit' | 'new';
      section: Element;
      suggestion: Element;
      /** The AI's answer (with stubs), sent back when refining. */
      raw: string;
      prepared: PreparedSlide;
      focus: string | undefined;
      instructions: string[];
    }
  | {
      kind: 'anim';
      section: Element;
      svg: Element;
      suggestion: Element;
      proposal: AiAnimation;
      raw: unknown;
      instructions: string[];
    }
  | {
      kind: 'notes';
      section: Element;
      html: string;
      action: NotesAction;
      instructions: string[];
    };

export interface AiState {
  /** null until the status was checked. */
  available: boolean | null;
  models: string[];
  model: string;
  running: { kind: AiKind; label: string } | null;
  error: { kind: AiKind; message: string } | null;
  pending: AiPending | null;
  showingOriginal: boolean;
  recent: string[];
}

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // not remembered
  }
}

/** Short description of an element for the prompt and the focus chip. */
export function describeForAi(el: Element): string {
  if (isShape(el)) {
    const text = (shapeText(el)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return text ? `shape "${text.slice(0, 40)}"` : 'shape';
  }
  if (el.localName === 'svg') return 'SVG figure';
  if (el.localName === 'img')
    return el.getAttribute('alt') ? `image "${el.getAttribute('alt')}"` : 'image';
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text
    ? `${el.localName} "${text.slice(0, 40)}${text.length > 40 ? '…' : ''}"`
    : el.localName;
}

export class AiSession {
  private state: AiState = {
    available: null,
    models: Object.keys(AI_MODEL_LABELS),
    model: load(MODEL_KEY, DEFAULT_MODEL),
    running: null,
    error: null,
    pending: null,
    showingOriginal: false,
    recent: load<string[]>(RECENT_KEY, []).filter((s) => typeof s === 'string'),
  };
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;

  private hostRef: AiHost | null = null;

  constructor(
    private readonly api: Api,
    private readonly session: DeckSession,
  ) {}

  /** The canvas (PreviewController), attached once it exists. */
  attach(host: AiHost | null) {
    this.hostRef = host;
  }

  private host(): AiHost | null {
    return this.hostRef;
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getState = () => this.state;

  private set(patch: Partial<AiState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  async checkStatus(): Promise<void> {
    try {
      const s = await this.api.aiStatus();
      const models = s.models.filter((m) => m in AI_MODEL_LABELS);
      this.set({
        available: s.available,
        models: models.length ? models : this.state.models,
        model: models.includes(this.state.model) ? this.state.model : s.defaultModel,
      });
    } catch {
      this.set({ available: false });
    }
  }

  setModel(model: string) {
    if (!(model in AI_MODEL_LABELS)) return;
    store(MODEL_KEY, model);
    this.set({ model });
  }

  dismissError() {
    this.set({ error: null });
  }

  cancel() {
    this.abort?.abort();
  }

  private remember(instruction: string) {
    const recent = [instruction, ...this.state.recent.filter((s) => s !== instruction)].slice(
      0,
      MAX_RECENT,
    );
    store(RECENT_KEY, recent);
    this.set({ recent });
  }

  /** Run one request; errors end up in `state.error` (cancelling is silent). */
  private async run<T>(
    kind: AiKind,
    label: string,
    call: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | null> {
    if (this.state.running) return null;
    const abort = new AbortController();
    this.abort = abort;
    this.set({ running: { kind, label }, error: null });
    try {
      return await call(abort.signal);
    } catch (err) {
      if (abort.signal.aborted) return null;
      this.set({ error: { kind, message: this.messageOf(err) } });
      return null;
    } finally {
      this.abort = null;
      this.set({ running: null });
    }
  }

  private messageOf(err: unknown): string {
    if (err instanceof ApiError) {
      const code = err.body.error;
      if (code === 'ai-unavailable' || code === 'ai-auth')
        this.set({ available: code === 'ai-auth' });
      let message = err.body.message ?? err.message;
      if (code === 'ai-limit' && err.body.resetsAt) {
        const when = new Date(err.body.resetsAt * 1000);
        message += ` It resets ${when.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.`;
      }
      return message;
    }
    if (err instanceof TypeError) return 'Cannot reach the slidesmith server.';
    return err instanceof Error ? err.message : String(err);
  }

  private currentSlide(): Element | null {
    const doc = this.session.doc;
    return doc ? getSlideAt(doc, this.session.getSnapshot().currentPath) : null;
  }

  private busy(): boolean {
    return !!this.state.running || !!this.state.pending || this.session.getSnapshot().readOnly;
  }

  // ---- slides ----

  /** Ask for an edit of the current slide (`focus`: the selected element) or a new slide after it. */
  async slide(mode: 'edit' | 'new', instruction: string, focus?: Element | null): Promise<void> {
    const text = instruction.trim();
    const section = this.currentSlide();
    const host = this.host();
    if (!text || !section || !host || this.busy()) return;
    this.remember(text);
    const prepared = prepareSlideForAi(section, mode === 'edit' ? focus : null);
    const focusLabel = mode === 'edit' && focus ? describeForAi(focus) : undefined;
    await this.requestSlide({ mode, section, prepared, focus: focusLabel, instructions: [text] });
  }

  private async requestSlide(req: {
    mode: 'edit' | 'new';
    section: Element;
    prepared: PreparedSlide;
    focus: string | undefined;
    instructions: string[];
    previous?: string;
  }) {
    const doc = this.session.doc;
    const host = this.host();
    if (!doc || !host) return;
    const label = req.previous ? 'Refining…' : 'Asking Claude…';
    const res = await this.run('slide', label, (signal) =>
      this.api.aiSlide(
        {
          mode: req.mode,
          instruction: req.instructions[req.instructions.length - 1],
          slide: req.prepared.html,
          outline: outlineOf(doc, req.section),
          theme: this.session.getSnapshot().theme ?? 'custom',
          canvas: host.canvasSize(),
          focus: req.focus,
          model: this.state.model,
          ...(req.previous
            ? { refine: { suggestion: req.previous, instructions: req.instructions } }
            : {}),
        },
        signal,
      ),
    );
    if (!res) return;
    if (!req.section.isConnected) {
      this.set({ error: { kind: 'slide', message: 'The slide was removed meanwhile.' } });
      return;
    }
    const restored = restoreFromAi(
      doc,
      res.text,
      req.prepared.kept,
      req.mode === 'edit' ? req.section : null,
      { copy: req.mode === 'new' },
    );
    if (!restored.ok) {
      this.set({
        error: { kind: 'slide', message: `The suggestion could not be used: ${restored.reason}` },
      });
      return;
    }
    this.showPending({
      kind: 'slide',
      mode: req.mode,
      section: req.section,
      suggestion: restored.section,
      raw: res.text,
      prepared: req.prepared,
      focus: req.focus,
      instructions: req.instructions,
    });
  }

  private showPending(pending: AiPending) {
    this.set({ pending, showingOriginal: false, error: null });
    if (pending.kind === 'notes') return;
    this.session.setLocked(true);
    this.host()?.showSuggestion({
      section: pending.suggestion,
      mode: pending.kind === 'slide' ? pending.mode : 'edit',
    });
  }

  // ---- notes ----

  async notes(action: NotesAction, instruction = ''): Promise<void> {
    const section = this.currentSlide();
    if (!section || this.busy() || (action === 'custom' && !instruction.trim())) return;
    await this.requestNotes(section, action, action === 'custom' ? [instruction.trim()] : []);
  }

  private async requestNotes(
    section: Element,
    action: NotesAction,
    instructions: string[],
    previous?: string,
  ) {
    const doc = this.session.doc;
    if (!doc) return;
    const firstCustom = action === 'custom' ? instructions[0] : undefined;
    const res = await this.run('notes', previous ? 'Refining…' : 'Writing notes…', (signal) =>
      this.api.aiNotes(
        {
          action,
          instruction: firstCustom,
          slideText: slideTextForAi(section),
          notes: notesHtmlForAi(section),
          outline: outlineOf(doc, section),
          model: this.state.model,
          ...(previous
            ? {
                refine: {
                  proposal: previous,
                  instructions: action === 'custom' ? instructions.slice(1) : instructions,
                },
              }
            : {}),
        },
        signal,
      ),
    );
    if (!res) return;
    const html = sanitizeNotesHtml(doc, res.text);
    if (!html.replace(/<[^>]*>/g, '').trim()) {
      this.set({ error: { kind: 'notes', message: 'Claude returned no notes.' } });
      return;
    }
    this.showPending({ kind: 'notes', section, html, action, instructions });
  }

  // ---- animations ----

  async animation(svg: Element, instruction: string): Promise<void> {
    const text = instruction.trim();
    const section = svg.closest('section');
    if (!text || !section || this.busy()) return;
    this.remember(text);
    await this.requestAnimation(section, svg, [text]);
  }

  private async requestAnimation(
    section: Element,
    svg: Element,
    instructions: string[],
    previous?: unknown,
  ) {
    const measure = this.host()?.svgMeasure(svg);
    if (!measure) {
      this.set({
        error: {
          kind: 'anim',
          message: 'The SVG could not be measured. Show its slide and try again.',
        },
      });
      return;
    }
    const summary = svgSummaryForAi(section, svg, measure);
    const res = await this.run('anim', previous ? 'Refining…' : 'Designing animation…', (signal) =>
      this.api.aiAnimation(
        {
          instruction: instructions[instructions.length - 1],
          summary,
          model: this.state.model,
          ...(previous !== undefined ? { refine: { proposal: previous, instructions } } : {}),
        },
        signal,
      ),
    );
    if (!res) return;
    const checked = validateAiAnimation(res.result, svg);
    if (!checked.ok) {
      this.set({
        error: { kind: 'anim', message: `The proposal could not be used: ${checked.reason}` },
      });
      return;
    }
    // Preview on a copy of the slide (the deck stays untouched until Accept).
    const suggestion = section.cloneNode(true) as Element;
    const prefix = svg.getAttribute(SVG_PREFIX_ATTR);
    const svgCopy = Array.from(suggestion.querySelectorAll(`svg[${SVG_PREFIX_ATTR}]`)).find(
      (s) => s.getAttribute(SVG_PREFIX_ATTR) === prefix,
    );
    if (!svgCopy) return;
    applyAiAnimationOnCopy(suggestion, svgCopy, checked.value);
    this.showPending({
      kind: 'anim',
      section,
      svg,
      suggestion,
      proposal: checked.value,
      raw: res.result,
      instructions,
    });
  }

  // ---- pending suggestion ----

  /** A follow-up instruction applied to the pending suggestion. */
  async refine(instruction: string): Promise<void> {
    const p = this.state.pending;
    const text = instruction.trim();
    if (!p || !text || this.state.running) return;
    const instructions = [...p.instructions, text];
    if (p.kind === 'notes') {
      await this.requestNotes(p.section, p.action, instructions, p.html);
      return;
    }
    this.remember(text);
    if (p.kind === 'slide') {
      await this.requestSlide({
        mode: p.mode,
        section: p.section,
        prepared: p.prepared,
        focus: p.focus,
        instructions,
        previous: p.raw,
      });
    } else {
      await this.requestAnimation(p.section, p.svg, instructions, p.raw);
    }
  }

  /** Show the deck's slide instead of the suggestion (or the suggestion again). */
  toggleOriginal() {
    const p = this.state.pending;
    if (!p || p.kind === 'notes') return;
    const showingOriginal = !this.state.showingOriginal;
    this.set({ showingOriginal });
    this.host()?.showSuggestion(
      showingOriginal
        ? null
        : { section: p.suggestion, mode: p.kind === 'slide' ? p.mode : 'edit' },
    );
  }

  private clearPending() {
    const p = this.state.pending;
    if (p && p.kind !== 'notes') {
      this.host()?.showSuggestion(null);
      this.session.setLocked(false);
    }
    this.set({ pending: null, showingOriginal: false, error: null });
  }

  reject() {
    this.cancel();
    this.clearPending();
  }

  /** Apply the pending suggestion (one undo step). */
  accept(): boolean {
    const p = this.state.pending;
    if (!p || this.state.running) return false;
    this.clearPending();
    if (!p.section.isConnected) {
      this.set({ error: { kind: p.kind, message: 'The slide was removed meanwhile.' } });
      return false;
    }
    switch (p.kind) {
      case 'slide':
        return p.mode === 'edit'
          ? this.session.applyAiSlide(p.section, p.suggestion)
          : this.session.insertAiSlide(p.section, p.suggestion);
      case 'anim':
        return this.session.applyAiAnimation(p.section, p.svg, p.proposal);
      case 'notes':
        return this.session.applyAiNotes(p.section, p.html);
    }
  }
}
