// What is being dragged right now (HTML5 drag data cannot be read during dragover, so it is kept here).
export type DragPayload =
  | { kind: 'topic'; name: string }
  | { kind: 'child'; widgetId: string; parentId: string };

let payload: DragPayload | null = null;

export function setDragPayload(p: DragPayload | null) {
  payload = p;
}

export function getDragPayload(): DragPayload | null {
  return payload;
}

export const TOPIC_MIME = 'application/x-kinetic-topic';
