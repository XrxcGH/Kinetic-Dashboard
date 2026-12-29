// Undo/redo history for one document (a path, an auto, or the project).  Pure and test-importable.
// Edits that carry the same gesture id while that gesture is the newest entry collapse into one undo step
// (a drag, or typing in one numeric field).

export const HISTORY_LIMIT = 200;

export interface History<T> {
  past: T[]; // oldest first; the document before each undoable step
  future: T[]; // most recent undo first
  gesture: string | null; // the gesture of the newest step (null = none open)
}

export function emptyHistory<T>(): History<T> {
  return { past: [], future: [], gesture: null };
}

/**
 * Records that `before` was replaced by a new document.  With a gesture id equal to the open gesture, nothing is pushed
 * (the step that opened the gesture already holds the document from before the gesture).
 */
export function record<T>(h: History<T>, before: T, gesture?: string): History<T> {
  if (gesture && h.gesture === gesture && h.past.length) return { past: h.past, future: [], gesture };
  const past = h.past.length >= HISTORY_LIMIT ? h.past.slice(h.past.length - HISTORY_LIMIT + 1) : h.past.slice();
  past.push(before);
  return { past, future: [], gesture: gesture ?? null };
}

/** Undo: [previous document, new history], or null when there is nothing to undo. */
export function undo<T>(h: History<T>, current: T): [T, History<T>] | null {
  if (!h.past.length) return null;
  const past = h.past.slice(0, -1);
  return [h.past[h.past.length - 1], { past, future: [current, ...h.future], gesture: null }];
}

/** Redo: [next document, new history], or null when there is nothing to redo. */
export function redo<T>(h: History<T>, current: T): [T, History<T>] | null {
  if (!h.future.length) return null;
  const [next, ...future] = h.future;
  return [next, { past: [...h.past, current], future, gesture: null }];
}

/** The same steps with every document changed by `change` (a renamed file keeps its new name in all of them). */
export function mapHistory<T>(h: History<T>, change: (doc: T) => T): History<T> {
  return { ...h, past: h.past.map(change), future: h.future.map(change) };
}

/** Closes the open gesture so the next edit becomes its own undo step. */
export function closeGesture<T>(h: History<T>): History<T> {
  return h.gesture === null ? h : { ...h, gesture: null };
}
