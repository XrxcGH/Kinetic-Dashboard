// window.* channels and the custom title bar's main-process side: the caption
// overlay colors and height, the window state events, the keys main handles for the app page and for robot web pages
// in <webview>s, and "Fit beside the Driver Station".  Every handler returns quietly when
// there is no window; registerIpc refuses calls from <webview> senders.
import { app, dialog, nativeTheme, screen, systemPreferences, type BrowserWindow, type Event, type Input, type InputEvent, type WebContents } from 'electron';
import type { WindowState } from '../../shared/ipc';
import { altTracker, ALT_IDLE, type AltEvent, type AltState } from '../../shared/altKey';
import { isPlainEscPress } from '../../shared/escKey';
import { guestKeyAction, sanitizeTitleBarRequest, titleBarColors } from '../../shared/titlebar';
import { macKeyInput, trafficLightPosition } from '../../shared/macos';
import { PRODUCT } from '../../shared/names';
import { fitBesideDsBounds, sanitizeDsFit } from '../../shared/windowFit';
import { guestDialogs } from '../lib/guestDialogs';
import { unloadAsk } from '../lib/unloadAsk';
import { unloadQuestion } from '../lib/unloadQuestion';
import { getFrame, getMainWindow, getOverlayHeight, getOverlayPalette, getTitleBarTheme, setOverlayHeight, setOverlayPalette, setTitleBarTheme } from '../windowRef';
import { dropAnsweredDrafts } from './drafts';
import { broadcast } from './events';
import { runningJobs } from './proc';
import { getSettings } from './settings';
import { hasUnsavedRecording } from './storage';
import type { Handler } from './util';

// ---------------------------------------------------------------------------------------------- relaunch

/** The will-quit listener of a Restart now ('window.relaunch'), while that quit has not finished or been cancelled. */
let pendingRelaunch: (() => void) | null = null;

/** The unsaved-changes question cancelled the quit: a pending Restart now must not fire on a later close. */
function cancelPendingRelaunch() {
  if (pendingRelaunch) app.removeListener('will-quit', pendingRelaunch);
  pendingRelaunch = null;
}

// ---------------------------------------------------------------------------------------------- unsaved work

/** Test Day results are only in the page's memory. */
let unsavedResults = false;
const question = () => unloadQuestion(hasUnsavedRecording(), unsavedResults, process.platform === 'darwin');

/** The question before the window closes or reloads while something is not saved (main.ts feeds it the events). */
export const unload = unloadAsk({
  askPage: () => {
    const win = getMainWindow();
    if (!win) return;
    // The question is in the page, so the window must be in view (closed from the taskbar while minimized).
    if (win.isMinimized()) win.restore();
    win.show();
    win.webContents.send('window.unloadAsk', question());
  },
  askSystem: async (signal) => {
    const win = getMainWindow();
    if (!win) return false;
    const { message, detail } = question();
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Leave without saving', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: PRODUCT,
      message,
      detail: `${detail}\n\nThis Kinetic window does not respond. If the robot is running, press STOP on the Driver Station.`,
      signal,
    });
    return response === 0;
  },
  leave: (what) => {
    if (what === 'quit') app.quit();
    else if (what === 'close') getMainWindow()?.close();
    else void dropAnsweredDrafts().catch(() => undefined).then(() => getMainWindow()?.webContents.reload());
  },
  canceled: cancelPendingRelaunch,
});

// ---------------------------------------------------------------------------------------------- robot page messages

/** The messages of the robot web pages, shown in the app page (main.ts hands each page over). */
export const pageMessages = guestDialogs(
  (d) => broadcast('window.pageMessage', d),
  (id) => broadcast('window.pageMessageGone', id),
);

// ---------------------------------------------------------------------------------------------- state and overlay

/** The window's frame and state ('window.state' events carry the same object). */
function windowState(): WindowState {
  const win = getMainWindow();
  if (!win) return { frame: getFrame(), maximized: false, fullScreen: false, focused: false };
  return { frame: getFrame(), maximized: win.isMaximized(), fullScreen: win.isFullScreen(), focused: win.isFocused() };
}

/**
 * Sends 'window.state'.  `known` is what the event that triggered it already says (Windows can still report the old
 * isFullScreen() or isMaximized() inside the enter / leave and maximize / unmaximize events), so it wins.
 */
export function broadcastWindowState(known: Partial<Pick<WindowState, 'maximized' | 'fullScreen' | 'focused'>> = {}) {
  if (getMainWindow()) broadcast('window.state', { ...windowState(), ...known });
}

/** A Windows system color as opaque #rrggbb (getColor returns #rrggbbaa), or null when it cannot be read. */
function systemColor(name: 'window' | 'window-text'): string | null {
  try {
    const c = systemPreferences.getColor(name);
    return /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7) : null;
  } catch {
    return null;
  }
}

/** The caption overlay colors: the title bar palette (the theme's derived bar the renderer sent, else TITLEBAR_COLORS;
 *  symbols dimmed while not focused), or the system colors while a Windows high-contrast theme is on (the renderer's
 *  forced-colors rules then draw the bar in Canvas / CanvasText). */
function overlayColors(focused: boolean): { color: string; symbolColor: string } {
  const themed = titleBarColors(getTitleBarTheme(), focused, getOverlayPalette());
  if (!nativeTheme.shouldUseHighContrastColors) return themed;
  const color = systemColor('window');
  const symbolColor = systemColor('window-text');
  return color && symbolColor ? { color, symbolColor } : themed;
}

const isMac = process.platform === 'darwin';

/**
 * Applies the overlay colors and height (overlay frame only; the native frame has no overlay).  `focused` comes from
 * the focus or blur event when there is one (isFocused() can still hold the old value inside it).  macOS draws its own
 * traffic lights in the system colors, so there only their position follows the bar's height (the UI scale).
 */
export function applyOverlay(win: BrowserWindow | null = getMainWindow(), focused?: boolean) {
  if (!win || win.isDestroyed() || getFrame() !== 'overlay') return;
  try {
    if (isMac) win.setWindowButtonPosition(trafficLightPosition(getOverlayHeight()));
    else win.setTitleBarOverlay({ ...overlayColors(focused ?? win.isFocused()), height: getOverlayHeight() });
  } catch {
    /* an overlay update is cosmetic: never fail the caller over it */
  }
}

// ---------------------------------------------------------------------------------------------- keys

/** Alt-alone tracking per robot web page, fed from its key and mouse input. */
const guestAlt = new WeakMap<WebContents, AltState>();

function feedGuestAlt(guest: WebContents, ev: AltEvent): boolean {
  const r = altTracker(guestAlt.get(guest) ?? ALT_IDLE, ev);
  guestAlt.set(guest, r.state);
  return r.toggle;
}

/** The mouse buttons still held, from an input event's modifiers (the `buttons` bit mask of a pointer event). */
function heldButtons(e: InputEvent): number {
  const m = e.modifiers ?? [];
  return (m.includes('leftbuttondown') ? 1 : 0) | (m.includes('rightbuttondown') ? 2 : 0) | (m.includes('middlebuttondown') ? 4 : 0);
}

/**
 * A robot web page's mouse input, for its Alt tracking: a press, release, or wheel disarms Alt (Alt-click and Alt-wheel
 * never open the menus), and the held buttons are kept so Alt pressed while dragging does not arm.
 */
export function guestMouseInput(guest: WebContents, e: InputEvent) {
  switch (e.type) {
    case 'mouseDown':
      feedGuestAlt(guest, { type: 'pointerdown', buttons: heldButtons(e) || 1 });
      break;
    case 'mouseUp':
      feedGuestAlt(guest, { type: 'pointerup', buttons: heldButtons(e) });
      break;
    case 'mouseMove':
      feedGuestAlt(guest, { type: 'pointermove', buttons: heldButtons(e) });
      break;
    case 'mouseWheel':
      feedGuestAlt(guest, { type: 'wheel' });
      break;
    default:
  }
}

/** A robot web page lost focus: forget a half-pressed Alt. */
export function guestBlur(guest: WebContents) {
  feedGuestAlt(guest, { type: 'blur' });
}

/**
 * One key handler for the app page (isGuest false) and for robot web pages (isGuest true), from before-input-event.
 * preventDefault only for the keys in the key table (guestKeyAction not null); Alt
 * keydown, Space, Alt+Space, and Alt+F4 stay native.  macOS: Command takes Ctrl's place in the table (macKeyInput),
 * and Option alone never moves to the menus (Option types accented letters there; the native menu bar has the menus).
 */
export function handleInput(target: WebContents, event: Event, input: Input, isGuest: boolean) {
  const win = getMainWindow();
  if (!win) return;
  if (isGuest && !isMac && (input.type === 'keyDown' || input.type === 'keyUp')) {
    const toggle = feedGuestAlt(target, {
      type: input.type === 'keyDown' ? 'keydown' : 'keyup',
      key: input.key,
      repeat: input.isAutoRepeat,
      ctrlKey: input.control,
      shiftKey: input.shift,
      metaKey: input.meta,
    });
    if (toggle) broadcast('window.key', { action: 'menus' });
  }
  // Esc stops the OpMode on every page (src/robot/autoStop.ts): the app page hears of it, and the robot page keeps the key.
  if (isGuest && isPlainEscPress(input)) {
    broadcast('window.key', { action: 'esc' });
    return;
  }
  const action = guestKeyAction(isMac ? macKeyInput(input) : input, { isGuest, isPackaged: app.isPackaged });
  if (!action) return;
  event.preventDefault();
  switch (action.kind) {
    case 'fullScreen':
      win.setFullScreen(!win.isFullScreen());
      break;
    case 'reload':
      win.webContents.reload(); // the app page, never the robot page
      break;
    case 'devTools':
      win.webContents.toggleDevTools();
      break;
    case 'send':
      broadcast('window.key', { action: action.action });
      break;
  }
}

// ---------------------------------------------------------------------------------------------- fit beside the DS

/** Leaves full screen and waits for it (at most 600 ms), so the next setBounds is not lost in the transition. */
function leaveFullScreen(win: BrowserWindow): Promise<void> {
  if (!win.isFullScreen()) return Promise.resolve();
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | null = null;
    const done = () => {
      if (timer) clearTimeout(timer);
      win.removeListener('leave-full-screen', done);
      resolve();
    };
    win.once('leave-full-screen', done);
    timer = setTimeout(done, 600);
    win.setFullScreen(false);
  });
}

/** The renderer's { side, size } on top of the settings (an omitted or undefined field keeps the setting). */
function dsFitRequest(opts: unknown): { side: unknown; size: unknown } {
  const s = getSettings();
  const o = opts && typeof opts === 'object' ? (opts as { side?: unknown; size?: unknown }) : {};
  return { side: o.side !== undefined ? o.side : s.dsDockSide, size: o.size !== undefined ? o.size : s.dsDockSize };
}

async function fitBesideDs(opts?: unknown) {
  const none = { ok: false, reserve: 0, clamped: false, tooSmall: false };
  const win = getMainWindow();
  if (!win) return none;
  const { side, size } = sanitizeDsFit(dsFitRequest(opts));
  await leaveFullScreen(win);
  if (win.isDestroyed()) return none;
  if (win.isMaximized()) win.unmaximize();
  const display = screen.getDisplayMatching(win.getBounds());
  const fit = fitBesideDsBounds(display.workArea, side, size);
  win.setBounds(fit.bounds);
  return { ok: true, reserve: fit.reserve, clamped: fit.clamped, tooSmall: fit.tooSmall };
}

/** The window bounds for "Fit beside the Driver Station" at start (setting fitBesideDs), on the display of `near`. */
export function startupFitBounds(near: { x: number; y: number; width: number; height: number } | null) {
  const display = near ? screen.getDisplayMatching(near) : screen.getPrimaryDisplay();
  const { side, size } = sanitizeDsFit(dsFitRequest(undefined));
  return fitBesideDsBounds(display.workArea, side, size).bounds;
}

// ---------------------------------------------------------------------------------------------- handlers

const EDIT_COMMANDS = ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'] as const;
type EditCommand = (typeof EDIT_COMMANDS)[number];

export const windowHandlers = {
  'window.state': () => windowState(),
  'window.setTitleBar': (opts) => {
    const r = sanitizeTitleBarRequest(opts);
    if (!r) throw new Error("setTitleBar needs a theme of 'dark' or 'light'");
    setTitleBarTheme(r.theme);
    setOverlayHeight(r.height);
    setOverlayPalette(r.colors);
    applyOverlay();
  },
  'window.close': () => {
    getMainWindow()?.close();
  },
  'window.setFullScreen': (on) => {
    if (typeof on !== 'boolean') throw new Error('on must be a boolean');
    getMainWindow()?.setFullScreen(on);
  },
  'window.edit': (cmd) => {
    if (!EDIT_COMMANDS.includes(cmd as EditCommand)) throw new Error(`Unknown edit command: ${String(cmd)}`);
    const win = getMainWindow();
    if (win) win.webContents[cmd as EditCommand]();
  },
  'window.toggleDevTools': () => {
    getMainWindow()?.webContents.toggleDevTools();
  },
  'window.reload': () => {
    if (app.isPackaged) throw new Error('Reload is only available in a development build');
    getMainWindow()?.webContents.reload();
  },
  'window.setUnsavedResults': (on) => {
    unsavedResults = on === true;
  },
  'window.unloadShown': () => unload.shown(),
  'window.unloadAnswer': (leave) => unload.answer(leave === true),
  'window.pageMessageAnswer': (id, ok, stop) => pageMessages.answer(Number(id), ok === true, stop === true),
  'window.pageMessagesAgain': (guest) => pageMessages.again(Number(guest)),
  'window.busy': () => ({ jobs: runningJobs() }),
  'window.relaunch': () => {
    // Relaunch only once the quit is final (will-quit, after every window closed): the Code Editor's unsaved-changes
    // question can still cancel this quit, and an app.relaunch() made before it would stay armed for the next normal
    // close (or start a second instance on the next Restart now).
    if (!pendingRelaunch) {
      pendingRelaunch = () => app.relaunch();
      app.once('will-quit', pendingRelaunch);
    }
    app.quit();
  },
  'window.wait': (ms) => {
    if (typeof ms !== 'number' || !(ms >= 50 && ms <= 1000)) throw new Error('ms must be from 50 to 1000');
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
  },
  'window.fitBesideDs': (opts) => fitBesideDs(opts),
} satisfies Record<string, Handler>;
