import {
  findEditableBlocks,
  IMAGE_PLACEHOLDER_ATTR,
  PLACEHOLDER_ATTR,
  placeholderPrompt,
} from '@slidesmith/deck-core';
import type { DeckSession } from '../../session/DeckSession';
import { CheckField, Group, TextField } from './fields';

interface Props {
  session: DeckSession;
  /** The selected element (one), or null. */
  el: Element | null;
  section: Element | null;
  readOnly: boolean;
}

/**
 * Template mode: make the selected text a placeholder (a prompt shown only in the editor, the
 * text emptied) or change an image placeholder's label.
 */
export function PlaceholderGroup({ session, el, section, readOnly }: Props) {
  if (!el || !section) {
    return (
      <Group title="Placeholder">
        <p className="muted small">
          Select a text element to make it a placeholder, or add an image placeholder from the
          toolbar.
        </p>
      </Group>
    );
  }
  if (el.hasAttribute(IMAGE_PLACEHOLDER_ATTR)) {
    const label = el.getAttribute(IMAGE_PLACEHOLDER_ATTR) ?? '';
    return (
      <Group title="Placeholder">
        <TextField
          key={label}
          label="Label"
          value={label}
          disabled={readOnly}
          onCommit={(v) => session.setAttribute(el, IMAGE_PLACEHOLDER_ATTR, v.trim() || 'Image')}
        />
        <p className="muted small">An empty picture box in slides made from this template.</p>
      </Group>
    );
  }
  // The text block: the element itself or the only one inside it.
  const blocks = findEditableBlocks(section).filter((b) => b === el || el.contains(b));
  const target = blocks.length === 1 ? blocks[0]! : null;
  if (!target) {
    return (
      <Group title="Placeholder">
        <p className="muted small">
          {blocks.length
            ? 'This element holds several text blocks: edit the HTML to mark one as a placeholder.'
            : 'Only text can be a placeholder.'}
        </p>
      </Group>
    );
  }
  const prompt = target.getAttribute(PLACEHOLDER_ATTR);
  return (
    <Group title="Placeholder">
      <CheckField
        label="Placeholder"
        checked={prompt !== null}
        disabled={readOnly}
        title="Slides made from this template start with this text empty; the prompt shows only in the editor"
        onChange={(on) => session.setPlaceholder(target, on ? placeholderPrompt(target) : null)}
      />
      {prompt !== null && (
        <TextField
          key={prompt}
          label="Prompt"
          value={prompt}
          disabled={readOnly}
          onCommit={(v) => v.trim() && session.setPlaceholder(target, v.trim())}
        />
      )}
    </Group>
  );
}
