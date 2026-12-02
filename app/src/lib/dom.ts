// Small DOM helpers.

/** Plays a CSS animation class again from the start (remove it, force a layout, add it back). */
export function restartAnimation(el: Element | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

/** True when the event target takes typed text (a text field, a select, or editable content), so a key shortcut should
 *  leave the key alone.  Check boxes, radios, ranges, buttons, and color inputs do not count. */
export function isTextTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true;
  if (t instanceof HTMLInputElement) {
    const type = t.type;
    return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'reset'].includes(type);
  }
  return false;
}
