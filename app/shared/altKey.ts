// "Alt alone" detection for the title bar menus (TITLEBAR-SPEC section 10): a pure reducer, used by the renderer's
// window listener and by the main process for keys pressed inside robot web pages (<webview>).  No imports.
//
// Arm on an Alt keydown that is not a repeat, with Ctrl, Shift, and Meta up, not composing, not defaultPrevented, and no
// pointer button held (buttons of the last pointer event).  Disarm on any other keydown, pointerdown, pointerup, wheel,
// dragstart, drop, compositionstart, and window blur.  An Alt keyup while armed toggles the menus.

export interface AltState {
  armed: boolean;
  /** `buttons` of the last pointer event (0 = no button held). */
  buttons: number;
}

export type AltEvent =
  | {
      type: 'keydown' | 'keyup';
      key: string;
      repeat?: boolean;
      ctrlKey?: boolean;
      shiftKey?: boolean;
      metaKey?: boolean;
      isComposing?: boolean;
      defaultPrevented?: boolean;
    }
  | { type: 'pointerdown' | 'pointerup' | 'pointermove'; buttons?: number }
  | { type: 'wheel' | 'dragstart' | 'drop' | 'compositionstart' | 'blur' };

export const ALT_IDLE: AltState = { armed: false, buttons: 0 };

/** The next state, and whether this event toggles the menus (an Alt keyup while armed). */
export function altTracker(state: AltState | undefined, ev: AltEvent): { state: AltState; toggle: boolean } {
  const s = state ?? ALT_IDLE;
  switch (ev.type) {
    case 'keydown': {
      if (ev.key !== 'Alt') return { state: { ...s, armed: false }, toggle: false };
      if (ev.repeat) return { state: s, toggle: false };
      const clean = !ev.ctrlKey && !ev.shiftKey && !ev.metaKey && !ev.isComposing && !ev.defaultPrevented && s.buttons === 0;
      return { state: { ...s, armed: clean }, toggle: false };
    }
    case 'keyup': {
      if (ev.key === 'Alt' && s.armed) return { state: { ...s, armed: false }, toggle: !ev.defaultPrevented };
      return { state: s, toggle: false };
    }
    case 'pointerdown':
    case 'pointerup': {
      const buttons = typeof ev.buttons === 'number' && Number.isFinite(ev.buttons) ? ev.buttons : ev.type === 'pointerdown' ? 1 : 0;
      return { state: { armed: false, buttons }, toggle: false };
    }
    case 'pointermove': {
      const buttons = typeof ev.buttons === 'number' && Number.isFinite(ev.buttons) ? ev.buttons : s.buttons;
      return { state: { ...s, buttons }, toggle: false };
    }
    case 'blur':
      return { state: { armed: false, buttons: 0 }, toggle: false };
    default:
      return { state: { ...s, armed: false }, toggle: false };
  }
}
