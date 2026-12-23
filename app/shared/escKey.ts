// The Esc key, for the app-wide Esc STOP (robot/autoStop.ts) and for main, which reads the keys pressed inside robot web
// pages (<webview>).  Pure, no imports.

export interface EscKey {
  key: string;
  code?: string;
  repeat?: boolean;
  isComposing?: boolean;
}

/** The Esc key, also while an input method composes text (the key then reads "Process", and only the code says Esc). */
export function isEscPress(e: EscKey): boolean {
  return e.key === 'Escape' || (e.code === 'Escape' && (e.isComposing === true || e.key === 'Process'));
}

/** Electron's before-input-event Input, as far as isPlainEscPress reads it. */
export interface EscInput extends EscKey {
  type: string; // 'keyDown' | 'keyUp' | ...
  isAutoRepeat?: boolean;
  control?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
}

/** One press of Esc alone: no modifier, not the auto-repeat of a held key, not its release. */
export function isPlainEscPress(i: EscInput | null | undefined): boolean {
  return !!i && i.type === 'keyDown' && !i.isAutoRepeat && !i.control && !i.shift && !i.alt && !i.meta && isEscPress(i);
}
