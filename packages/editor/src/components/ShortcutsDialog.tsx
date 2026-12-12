import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  HOTKEY_ACTIONS,
  actionForKey,
  eventKey,
  formatKey,
  getKeymap,
  resetHotkeys,
  setHotkey,
  subscribeHotkeys,
  type HotkeyGroup,
} from '../ui/hotkeys';

const GROUPS: { id: HotkeyGroup; title: string }[] = [
  { id: 'panels', title: 'Panels' },
  { id: 'insert', title: 'Insert' },
  { id: 'shapes', title: 'Shapes & annotations' },
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

/** The fixed shortcuts (not editable), as in the README. */
const FIXED: [string, string][] = [
  [`${mod}Z / ⇧${mod}Z`, 'Undo / redo'],
  [`${mod}S`, 'Save now'],
  ['Enter / double-click', 'Edit the selected text'],
  ['Esc', 'Stop editing; again: clear the selection'],
  ['Arrows (⇧: 10 px)', 'Move the selection'],
  ['Delete / Backspace', 'Delete the selection'],
  [`${mod}D`, 'Duplicate the selection'],
  [`${mod}] / ${mod}[`, 'Bring forward / send backward (⇧: to front / back)'],
];

const label = (id: string) => HOTKEY_ACTIONS.find((a) => a.id === id)?.label ?? id;

/** App menu → Keyboard shortcuts…: change the panel and tool hotkeys (stored in the browser). */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const keymap = useSyncExternalStore(subscribeHotkeys, getKeymap);
  const [recording, setRecording] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ id: string; key: string; other: string } | null>(null);

  // While a chip waits for a key, every key goes to it first (capture on the window: WebKit
  // doesn't focus clicked buttons, and the editor's own shortcuts must not see the key).
  useEffect(() => {
    if (!recording) return;
    const id = recording;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') return setRecording(null);
      if (e.key === 'Backspace' || e.key === 'Delete') {
        setHotkey(id, null);
        return setRecording(null);
      }
      const key = eventKey(e);
      if (!key) return; // with ⌘/Ctrl/Alt, or a key that can't be a hotkey
      const other = actionForKey(getKeymap(), key);
      setRecording(null);
      if (other && other !== id) setConflict({ id, key, other });
      else setHotkey(id, key);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording]);

  // Esc closes, wherever the focus is (WebKit doesn't focus clicked buttons). While recording,
  // the capture listener above takes Esc first.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="modal shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
      >
        <h2>Keyboard shortcuts</h2>
        <p className="muted small">
          Single keys for panels and tools. They don’t act while you type, and they’re remembered in
          this browser.
        </p>
        {conflict && (
          <div className="notice shortcut-conflict" role="alert">
            <span>
              {formatKey(conflict.key)} is used by {label(conflict.other)}: use it for{' '}
              {label(conflict.id)} instead?
            </span>
            <span className="row-actions">
              <button
                type="button"
                className="primary small"
                onClick={() => {
                  setHotkey(conflict.id, conflict.key);
                  setConflict(null);
                }}
              >
                Use here
              </button>
              <button type="button" className="small" onClick={() => setConflict(null)}>
                Cancel
              </button>
            </span>
          </div>
        )}
        <div className="shortcuts-body">
          {GROUPS.map((g) => (
            <section key={g.id} className="shortcuts-group" aria-label={g.title}>
              <h3>{g.title}</h3>
              <ul>
                {HOTKEY_ACTIONS.filter((a) => a.group === g.id).map((a) => {
                  const key = keymap[a.id];
                  const rec = recording === a.id;
                  return (
                    <li key={a.id}>
                      <span>{a.label}</span>
                      <button
                        type="button"
                        className={`key-chip${rec ? ' recording' : ''}${key ? '' : ' empty'}`}
                        aria-label={`${a.label}: ${rec ? 'press a key' : key ? formatKey(key) : 'no key'}`}
                        onClick={(e) => {
                          e.currentTarget.focus();
                          setConflict(null);
                          setRecording(rec ? null : a.id);
                        }}
                      >
                        {rec ? 'Press a key…' : key ? formatKey(key) : '—'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <section className="shortcuts-group" aria-label="Fixed shortcuts">
            <h3>Fixed</h3>
            <ul>
              {FIXED.map(([k, what]) => (
                <li key={k}>
                  <span>{what}</span>
                  <kbd>{k}</kbd>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <p className="muted small">
          Click a key to change it: press the new key (Shift allowed), Backspace removes it, Esc
          cancels.
        </p>
        <div className="modal-actions">
          <button type="button" onClick={() => resetHotkeys()}>
            Reset to defaults
          </button>
          <span className="spacer" />
          <button type="button" className="primary" autoFocus onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
