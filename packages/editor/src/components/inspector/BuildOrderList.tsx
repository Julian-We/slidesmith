import { useEffect, useState } from 'react';
import { fragmentSteps, getFragmentEffect, stepLabel, type Step } from '@slidesmith/deck-core';
import type { DeckSession } from '../../session/DeckSession';

interface Props {
  session: DeckSession;
  /** The current slide (deck element). */
  section: Element | null;
  revision: number;
  readOnly: boolean;
  /** Show the slide as it looks after `step` steps (null = everything). */
  onShowStep: (section: Element | null, step: number | null) => void;
}

/**
 * Units of the list: one step each, except that the highlight steps of a code block stay
 * together with the step that shows the code block (they can't be reordered separately).
 */
interface Unit {
  steps: Step[];
  /** Index of the first step in the slide's step list. */
  first: number;
}

function unitsOf(steps: Step[]): Unit[] {
  const units: Unit[] = [];
  steps.forEach((step, i) => {
    const prev = units[units.length - 1];
    const code = step.items.find((it) => it.codeStep)?.element;
    if (prev && code && prev.steps.some((s) => s.items.some((it) => it.element === code))) {
      prev.steps.push(step);
    } else {
      units.push({ steps: [step], first: i });
    }
  });
  return units;
}

const effectName = (el: Element) => {
  const e = getFragmentEffect(el);
  return e ? e.replace(/-/g, ' ') : '';
};

/** The current slide's steps in order; reorder, group, and preview a step (Animate tab). */
export function BuildOrderList({ session, section, revision, readOnly, onShowStep }: Props) {
  // The previewed step belongs to one slide + deck revision; any change ends the preview.
  const [preview, setPreview] = useState<{
    section: Element | null;
    revision: number;
    step: number;
  } | null>(null);
  const shown =
    preview && preview.section === section && preview.revision === revision ? preview.step : null;
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const steps = section ? fragmentSteps(section) : [];
  const units = unitsOf(steps);

  // Stop the step preview when the slide changes, the deck changes, or the panel closes.
  useEffect(() => {
    onShowStep(section, null);
    return () => onShowStep(null, null);
  }, [section, revision, onShowStep]);

  const write = (next: Unit[]) => {
    if (!section) return;
    session.setFragmentOrder(
      section,
      next.flatMap((u) => u.steps),
    );
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= units.length || from === to) return;
    const next = [...units];
    const [u] = next.splice(from, 1);
    next.splice(to, 0, u!);
    write(next);
  };

  const canMerge = (i: number) =>
    i > 0 && units[i]!.steps.length === 1 && units[i - 1]!.steps.length === 1;

  const merge = (i: number) => {
    const next = units.map((u) => ({ ...u, steps: [...u.steps] }));
    const a = next[i - 1]!;
    const b = next.splice(i, 1)[0]!;
    a.steps = [{ items: [...a.steps[0]!.items, ...b.steps[0]!.items] }];
    write(next);
  };

  const split = (i: number) => {
    const next: Unit[] = [];
    units.forEach((u, k) => {
      if (k !== i) next.push(u);
      else
        for (const item of u.steps[0]!.items) next.push({ steps: [{ items: [item] }], first: 0 });
    });
    write(next);
  };

  const show = (step: number | null) => {
    setPreview(step === null ? null : { section, revision, step });
    onShowStep(section, step);
  };

  return (
    <section className="build-panel" aria-label="Build order">
      <h3 className="inspector-heading">Build order</h3>
      <p className="muted small">
        The order in which elements appear when you click through the slide. Click a step to preview
        the slide at that point.
      </p>
      {units.length === 0 ? (
        <p className="muted small">This slide has no steps yet.</p>
      ) : (
        <>
          <button
            type="button"
            className={`step-row start${shown === 0 ? ' shown' : ''}`}
            onClick={() => show(shown === 0 ? null : 0)}
          >
            <span className="step-num">0</span>
            <span className="muted">Slide appears</span>
          </button>
          <ol className="step-list" aria-label="Steps">
            {units.map((u, i) => (
              <li
                key={`${u.first}-${i}`}
                className={`step-unit${dragFrom === i ? ' dragging' : ''}`}
                draggable={!readOnly}
                onDragStart={(e) => {
                  setDragFrom(i);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(i));
                }}
                onDragEnd={() => setDragFrom(null)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragFrom !== null) move(dragFrom, i);
                  setDragFrom(null);
                }}
              >
                {u.steps.map((s, k) => {
                  const n = u.first + k + 1;
                  return (
                    <button
                      key={k}
                      type="button"
                      className={`step-row${shown === n ? ' shown' : ''}`}
                      onClick={() => show(shown === n ? null : n)}
                      title="Preview the slide at this step"
                    >
                      <span className="step-num">{n}</span>
                      <span className="step-items">
                        {s.items.map((it, j) => (
                          <span key={j} className="step-item">
                            {stepLabel(it)}
                            {!it.codeStep && (
                              <span className="muted small"> · {effectName(it.element)}</span>
                            )}
                          </span>
                        ))}
                      </span>
                    </button>
                  );
                })}
                {!readOnly && (
                  <span className="step-actions">
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move step ${u.first + 1} up`}
                      disabled={i === 0}
                      onClick={() => move(i, i - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={`Move step ${u.first + 1} down`}
                      disabled={i === units.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      ↓
                    </button>
                    {canMerge(i) && (
                      <button
                        type="button"
                        className="small"
                        title="Appear together with the step above"
                        onClick={() => merge(i)}
                      >
                        With previous
                      </button>
                    )}
                    {u.steps.length === 1 &&
                      u.steps[0]!.items.length > 1 &&
                      !u.steps[0]!.items.some((it) => it.codeStep) && (
                        <button
                          type="button"
                          className="small"
                          title="One step per element"
                          onClick={() => split(i)}
                        >
                          Separate
                        </button>
                      )}
                  </span>
                )}
              </li>
            ))}
          </ol>
          {shown !== null && (
            <button type="button" className="small" onClick={() => show(null)}>
              Show all
            </button>
          )}
        </>
      )}
    </section>
  );
}
