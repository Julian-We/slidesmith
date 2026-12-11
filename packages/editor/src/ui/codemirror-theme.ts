import { Compartment, type Extension } from '@codemirror/state';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { isDark, onAppearanceChange } from './appearance';

/** Editor chrome from the app's colour tokens (light and dark). */
const chrome = (dark: boolean) =>
  EditorView.theme(
    {
      '&': { backgroundColor: 'var(--panel)', color: 'var(--fg)' },
      '.cm-content': { caretColor: 'var(--fg)' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)' },
      '.cm-gutters': {
        backgroundColor: 'var(--field)',
        color: 'var(--muted)',
        borderRight: '1px solid var(--border)',
      },
      '.cm-activeLine': { backgroundColor: 'var(--hover)' },
      '.cm-activeLineGutter': { backgroundColor: 'var(--hover)' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
        backgroundColor: 'var(--selection)',
      },
      '.cm-matchingBracket': { backgroundColor: 'var(--info-bg)', outline: 'none' },
      '.cm-panels': { backgroundColor: 'var(--field)', color: 'var(--fg)' },
      '.cm-tooltip': { backgroundColor: 'var(--panel)', border: '1px solid var(--border)' },
    },
    { dark },
  );

/** Syntax colours for dark backgrounds (light uses CodeMirror's default style). */
const darkHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: '#c792ea' },
  { tag: [t.tagName, t.typeName], color: '#7fb4ff' },
  { tag: [t.attributeName, t.propertyName], color: '#9cdcfe' },
  { tag: [t.string, t.attributeValue, t.special(t.string)], color: '#c3e88d' },
  { tag: [t.number, t.bool, t.atom, t.unit], color: '#f78c6c' },
  { tag: [t.comment, t.meta], color: '#7f8796', fontStyle: 'italic' },
  { tag: [t.className, t.labelName], color: '#ffcb6b' },
  { tag: [t.variableName, t.definition(t.variableName)], color: '#eeffff' },
  { tag: [t.angleBracket, t.bracket, t.punctuation, t.separator], color: '#a6accd' },
  { tag: t.invalid, color: '#ff6b6b' },
]);

const themeFor = (dark: boolean): Extension =>
  dark ? [chrome(true), syntaxHighlighting(darkHighlight)] : chrome(false);

/** Theme that follows the editor's appearance (System / Light / Dark), switching live. */
export function appearanceTheme(): Extension {
  const slot = new Compartment();
  const follow = ViewPlugin.define((view) => {
    let dark = isDark();
    const off = onAppearanceChange(() => {
      if (isDark() === dark) return;
      dark = isDark();
      view.dispatch({ effects: slot.reconfigure(themeFor(dark)) });
    });
    return { destroy: off };
  });
  return [slot.of(themeFor(isDark())), follow];
}
