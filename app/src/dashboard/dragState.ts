// What is being dragged right now (HTML5 drag data cannot be read during dragover, so it is kept here).
//   topic  = a robot topic from the Topics panel (becomes a new widget, or joins a widget that accepts it),
//   widget = a widget type from the Widgets panel (becomes a new widget at its default size),
//   child  = a widget being dragged out of a list layout.
export type DragPayload =
  | { kind: 'topic'; name: string }
  | { kind: 'widget'; type: string }
  | { kind: 'child'; widgetId: string; parentId: string };

let payload: DragPayload | null = null;
const listeners = new Set<(p: DragPayload | null) => void>();

export function setDragPayload(p: DragPayload | null) {
  if (payload === p) return;
  payload = p;
  for (const fn of listeners) fn(p);
}

export function getDragPayload(): DragPayload | null {
  return payload;
}

/** Calls fn whenever a drag from a panel or a list starts or ends.  Returns the unsubscribe function. */
export function onDragPayloadChange(fn: (p: DragPayload | null) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const TOPIC_MIME = 'application/x-kinetic-topic';
export const WIDGET_MIME = 'application/x-kinetic-widget';
