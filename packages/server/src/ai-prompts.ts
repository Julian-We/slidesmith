/**
 * Prompts for the AI features (Phase 6). Pure functions: the editor sends prepared content
 * (stubbed slide HTML, slide text, SVG summary); this module turns it into system + user prompts.
 */
import { AI_ANIM_SCHEMA, type AiSvgSummary } from '@slidesmith/deck-core';

const clip = (s: unknown, max: number) => String(s ?? '').slice(0, max);

export interface SlideAiInput {
  mode: 'edit' | 'new';
  instruction: string;
  /** The current slide, prepared by `prepareSlideForAi`. */
  slide: string;
  outline: string;
  theme: string;
  canvas: { width: number; height: number };
  /** Label of the selected element (marked `data-ai-focus` in the slide). */
  focus?: string;
  /** Refine: the previous suggestion and the instructions so far (oldest first). */
  refine?: { suggestion: string; instructions: string[] };
}

export function slideSystemPrompt(canvas: { width: number; height: number }): string {
  return `You edit slides of a reveal.js presentation made with slidesmith.

Answer with exactly one <section>…</section> element and nothing else: no explanation, no Markdown, no code fences.

Layout:
- The slide canvas is ${canvas.width}×${canvas.height} px. Every top-level element of the slide is absolutely positioned: style="position: absolute; left: …px; top: …px; width: …px" in whole pixels. Give height only to images and media; text grows with its content. Keep a margin of at least 60 px from the edges and avoid overlaps.
- Use the theme's typography: <h1>/<h2> for titles, <h3> for subtitles, <p>, <ul>/<ol> with <li>, <blockquote>, <strong>, <em>. Do not set fonts or colours unless asked; a font-size in px is fine when text must fit.
- Keep the slide's language unless the instruction asks for another one.

Special elements:
- <ss-keep data-k="…" …></ss-keep> stands for a figure, shape or image you cannot see (data-kind and data-label say what it is). Keep it unless asked to remove it. You may change only its style (left, top, width, height, z-index, transform) and its class (e.g. add "fragment"). Never change data-k, never invent new <ss-keep> elements, always write it with a closing tag.
- An element with data-ai-focus is what the user selected: apply the instruction mainly to it, change the rest only where needed.
- Step-by-step reveal: class="fragment" (optionally with an effect class: fade-up, fade-in-then-semi-out, highlight-red, …) and data-fragment-index for the order.
- Math: LaTeX between $…$ (inline) or $$…$$ (display).
- Code: <pre><code class="language-…" data-trim>…</code></pre> with <, > and & escaped.
- Section attributes you may set: class, data-background-color, data-background-image (existing asset paths only), data-transition, data-auto-animate.

Never use <script>, <style>, <iframe>, event-handler attributes (onclick, …) or external URLs. Images only with src values that already appear in the slide.`;
}

export function slidePrompt(input: SlideAiInput): string {
  const parts = [
    `Theme: ${clip(input.theme, 100) || 'white'}. Slide size: ${input.canvas.width}×${input.canvas.height} px.`,
    `Deck outline (→ marks the current slide):\n${clip(input.outline, 8000)}`,
  ];
  if (input.mode === 'new') {
    parts.push(
      `The current slide, for reference (style, layout, figures; you may reuse its <ss-keep> elements, e.g. to show the same figure again):\n${clip(input.slide, 60000)}`,
      `Write a NEW slide that follows the current slide. Instruction:\n${clip(input.instruction, 4000)}`,
    );
  } else {
    parts.push(`The current slide:\n${clip(input.slide, 60000)}`);
    if (input.focus)
      parts.push(`The user selected: ${clip(input.focus, 200)} (marked with data-ai-focus).`);
    parts.push(`Instruction:\n${clip(input.instruction, 4000)}`);
  }
  if (input.refine) {
    const history = input.refine.instructions
      .map((s, i) => `${i + 1}. ${clip(s, 2000)}`)
      .join('\n');
    parts.push(
      `Your previous suggestion:\n${clip(input.refine.suggestion, 60000)}`,
      `Instructions so far:\n${history}`,
      `Change your previous suggestion according to the latest instruction (the last one above) and answer with the complete new <section>.`,
    );
  }
  return parts.join('\n\n');
}

export type NotesAction = 'draft' | 'improve' | 'shorten' | 'custom';

export interface NotesAiInput {
  action: NotesAction;
  instruction?: string;
  slideText: string;
  notes: string;
  outline: string;
  /** Refine: the previous proposal and the instructions so far. */
  refine?: { proposal: string; instructions: string[] };
}

export const NOTES_SYSTEM_PROMPT = `You write speaker notes for slides of a talk. The notes are what the speaker says or must remember while the slide is shown.

Answer only with the notes as HTML, using only <p>, <ul>, <ol>, <li>, <strong> and <em>: no headings, no explanation, no Markdown, no code fences.
Write in a natural spoken style, concise and concrete. Use the language of the slide and existing notes unless asked otherwise. Do not invent facts that are not supported by the slide or the notes; leave such points out.`;

const NOTES_TASK: Record<NotesAction, string> = {
  draft:
    'Draft speaker notes for this slide: what to say, in about 60–120 words, covering every point on the slide in order.',
  improve:
    'Improve the existing notes: clearer, better flow, correct grammar and spelling. Keep their content and length.',
  shorten: 'Shorten the existing notes to about half, keeping the key points.',
  custom: 'Change the notes according to this instruction:',
};

export function notesPrompt(input: NotesAiInput): string {
  const parts = [
    `Deck outline (→ marks the current slide):\n${clip(input.outline, 8000)}`,
    `Slide text:\n${clip(input.slideText, 20000) || '(no text)'}`,
    `Current notes:\n${clip(input.notes, 20000) || '(none)'}`,
    input.action === 'custom'
      ? `${NOTES_TASK.custom}\n${clip(input.instruction, 4000)}`
      : NOTES_TASK[input.action],
  ];
  if (input.refine) {
    const history = input.refine.instructions
      .map((s, i) => `${i + 1}. ${clip(s, 2000)}`)
      .join('\n');
    parts.push(
      `Your previous proposal:\n${clip(input.refine.proposal, 20000)}`,
      `Follow-up instructions:\n${history}`,
      'Change your previous proposal according to the latest follow-up instruction and answer with the complete notes.',
    );
  }
  return parts.join('\n\n');
}

export interface AnimAiInput {
  instruction: string;
  summary: AiSvgSummary;
  refine?: { proposal: unknown; instructions: string[] };
}

export const ANIM_SYSTEM_PROMPT = `You design step-by-step animations for groups of an SVG figure on a reveal.js slide (slidesmith's svg-anim format).

You get the SVG's groups (ids, parent, number of child elements, bounding box [x, y, width, height] in the SVG's own units = viewBox units), its paths (sampled points) and the current animation steps. Answer with the complete new list of steps for this SVG (it replaces the current list) plus any new motion paths, as JSON matching the schema.

A step: { target, trigger, type, … }
- target: a group id from the list.
- trigger: "click" (next presenter click; steps with "with-previous"/"after-previous" join the click before them), "with-previous" (starts with the previous step), "after-previous" (starts when the previous step ends), "entry" (plays when the slide appears).
- type and its fields:
  - "appear" / "disappear": effect "fade" (default) or "zoom".
  - "highlight": style "glow" (color, e.g. "#e69f00") or "dim-others".
  - "move": by [dx, dy] in viewBox units (relative to where the element is).
  - "scale": to = factor (1 = original size); "rotate": to = degrees; "opacity": to = 0…1.
  - "color": fill and/or stroke (CSS colours).
  - "path": path = id of a path (an existing one or a new one from "paths"); the element follows the path's shape from where it is (relative); snap: true puts its centre onto the path; orient: true turns it with the path.
  - "loop": loop = "pulse" | "wiggle" | "blink" | "float" | "spin", optional period (ms per cycle), strength, repeat (cycles; omitted = until the slide is left).
- Optional on every step: duration (ms, default 600), delay (ms), easing ("ease", "ease-in", "ease-out", "ease-in-out", "linear"), each: true to animate the group's child elements one after another ("one by one") with stagger (ms between them).
- An element that first "appear"s starts hidden.

New motion paths: "paths": [{ "name": "gut", "d": "M x y C … L … Z" }] with absolute viewBox coordinates (commands M, L, C, Q, Z only), referenced by name in a step's "path". Use them when the figure has no suitable path (e.g. "along the gut": estimate the route from the bounding boxes).
"note": one short sentence for the user about what you did, in the language of the instruction.`;

export function animPrompt(input: AnimAiInput): string {
  const parts = [
    `SVG summary:\n${clip(JSON.stringify(input.summary), 60000)}`,
    `Instruction:\n${clip(input.instruction, 4000)}`,
  ];
  if (input.refine) {
    const history = input.refine.instructions
      .map((s, i) => `${i + 1}. ${clip(s, 2000)}`)
      .join('\n');
    parts.push(
      `Your previous proposal:\n${clip(JSON.stringify(input.refine.proposal), 30000)}`,
      `Follow-up instructions:\n${history}`,
      'Change your previous proposal according to the latest follow-up instruction and answer with the complete new proposal.',
    );
  }
  return parts.join('\n\n');
}

export { AI_ANIM_SCHEMA };
