/**
 * A merge key for undo entries made while a function runs (e.g. clicking a number field's arrow
 * buttons: every click is applied at once, and a run of clicks on one field is one undo step).
 */
let hint: string | undefined;

export function withMergeHint<T>(key: string, fn: () => T): T {
  const prev = hint;
  hint = key;
  try {
    return fn();
  } finally {
    hint = prev;
  }
}

export function mergeHint(): string | undefined {
  return hint;
}
