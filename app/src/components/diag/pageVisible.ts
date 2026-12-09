// Whether the app's window is visible (document.visibilityState), for the views that ask the robot for readings only
// while they are on screen (useHubSampling.ts).  Pure: no imports, so node tests can load this file.

/** The parts of `document` this file reads. */
export interface VisibilitySource {
  readonly visibilityState?: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

/** true unless the document says it is hidden (no document: visible). */
export function isPageVisible(doc: Pick<VisibilitySource, 'visibilityState'> | null | undefined): boolean {
  return !doc || doc.visibilityState !== 'hidden';
}

/**
 * Calls `onChange` with the window's visibility now and on every change until the returned function is called.  The
 * first call comes right after subscribing: a view that read "hidden" when it first rendered and subscribed a moment
 * later (React runs effects after the render) would otherwise miss a change in between, and stay "hidden" while the
 * window is visible, so it never asked for its readings.
 */
export function watchPageVisible(doc: VisibilitySource, onChange: (visible: boolean) => void): () => void {
  const report = () => onChange(isPageVisible(doc));
  doc.addEventListener('visibilitychange', report);
  report();
  return () => doc.removeEventListener('visibilitychange', report);
}
