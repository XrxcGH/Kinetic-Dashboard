// The title bar's app-wide menu items: File, Edit (the text commands), View, Robot (the FTC
// part that makes the row Kinetic's own; it only calls existing actions), and Help.  The active page adds its own items
// above these (mergeMenu.ts).  "Desktop" items are left out of the browser build.  Every Settings link navigates with
// { section }, which SettingsPage routes through SECTION_TAB (a `tab` param is ignored).  Shortcuts are written the
// Windows way; the menu shows the macOS form there (shortcutLabel in lib/platform.ts, applied by components/Menu.tsx).
import { sanitizeDsFit } from '@shared/windowFit';
import type { WindowState } from '@shared/ipc';
import type { MenuEntry } from '../../components/Menu';
import { notify } from '../../components/toast';
import { flushAppSettings, peekAppSetting } from '../../lib/appSettings';
import { ipcErrorText, native } from '../../lib/ipc';
import { navigate, openDoc } from '../../lib/nav';
import { IS_MAC, redoKeys, shortcutLabel } from '../../lib/platform';
import type { ThemeName } from '../../lib/theme';
import { UI_SCALES } from '../../lib/uiScaleMath';
import { turnOnCompetitionMode } from '../../robot/competition';
import { ROBOT_HOSTS } from '../../robot/selectors';
import { sendStop } from '../../robot/stopOpMode';
import { isConnecting, useRobot } from '../../robot/store';
import { MENU_ORDER, type MenuId } from './titlebarStore';

export type TextCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll';

/** The hook values the menus read (TitleBar fills it on every render; the menus are built when one opens). */
export interface AppMenuContext {
  /** In the Kinetic desktop app (not a plain browser). */
  desktop: boolean;
  /** A development build (npm run dev): Reload and Developer tools show. */
  devBuild: boolean;
  windowState: WindowState;
  theme: ThemeName;
  setTheme(t: ThemeName): void;
  uiScale: number;
  setUiScale(z: number): void;
  /** The side menu: the user's choice, and whether the window is too narrow for anything but the rail. */
  navCollapsed: boolean;
  narrowWindow: boolean;
  setNavCollapsed(on: boolean): void;
  robot: { status: string; source: string; host: string; opActive: boolean };
  /** Competition mode is on in Settings (the Robot menu only turns it on). */
  competition: boolean;
  recording: boolean;
  recordBusy: boolean;
  toggleRecording(): void;
  /** The text field the user came from (the return target), when it takes text; the Text group needs it. */
  textTarget: HTMLElement | null;
  runText(cmd: TextCommand): void;
}

/** The menus to show: Edit only while it has something to act on (the page's own Edit items, or a text field). */
export function shownMenus(edit: boolean): typeof MENU_ORDER {
  return edit ? MENU_ORDER : MENU_ORDER.filter((m) => m.id !== 'edit');
}

/** "90%" for 0.9. */
export function scaleLabel(z: number): string {
  return `${Math.round(z * 100)}%`;
}

const SIDE_WORDS = { right: 'on the right', left: 'on the left', bottom: 'at the bottom' } as const;

/** View > Fit beside the Driver Station: Fit now with the saved side and space, then a toast with the result. */
export async function fitBesideDsNow(): Promise<void> {
  const settingsAction = { label: 'Settings', onClick: () => navigate('settings', { section: 'window' }) };
  try {
    await flushAppSettings();
    const r = await native.window.fitBesideDs();
    const { side } = sanitizeDsFit({ side: peekAppSetting('dsDockSide'), size: peekAppSetting('dsDockSize') });
    const where = SIDE_WORDS[side];
    if (!r.ok) notify('Kinetic could not fit its window.', 'warn', { action: settingsAction });
    else if (r.tooSmall) notify('This screen is too small to leave room for the Driver Station, so Kinetic fills it.', 'warn', { action: settingsAction });
    else if (r.clamped) notify(`This screen leaves room for only ${r.reserve} px ${where} for the Driver Station.`, 'info', { action: settingsAction });
    else notify(`Kinetic now leaves ${r.reserve} px ${where} for the Driver Station.`, 'ok', { action: settingsAction });
  } catch (e) {
    notify(`Kinetic could not fit its window: ${ipcErrorText(e)}`, 'err', { action: settingsAction });
  }
}

function fileItems(c: AppMenuContext): MenuEntry[] {
  return [
    { label: 'Manage layouts…', onSelect: () => navigate('settings', { section: 'layouts' }) },
    { label: 'Settings…', shortcut: 'Ctrl+,', onSelect: () => navigate('settings') },
    ...(c.desktop
      ? ([
          { kind: 'sep' },
          // Closing the window quits Kinetic on both systems (electron/main.ts); macOS calls it Quit, with Command+Q.
          IS_MAC
            ? { label: 'Quit Kinetic', shortcut: 'Ctrl+Q', onSelect: () => void native.window.close().catch(() => {}) }
            : { label: 'Exit', shortcut: 'Alt+F4', onSelect: () => void native.window.close().catch(() => {}) },
        ] as MenuEntry[])
      : []),
  ];
}

function editItems(c: AppMenuContext): MenuEntry[] {
  // The text group only when the user came from a text field; otherwise it is left out (never two dead Ctrl+Z rows).
  if (!c.textTarget) return [];
  const run = (cmd: TextCommand) => () => c.runText(cmd);
  return [
    { kind: 'title', label: 'Text' },
    { label: 'Undo', shortcut: 'Ctrl+Z', onSelect: run('undo') },
    { label: 'Redo', shortcut: redoKeys(), onSelect: run('redo') },
    { kind: 'sep' },
    { label: 'Cut', shortcut: 'Ctrl+X', onSelect: run('cut') },
    { label: 'Copy', shortcut: 'Ctrl+C', onSelect: run('copy') },
    c.desktop
      ? { label: 'Paste', shortcut: 'Ctrl+V', onSelect: run('paste') }
      : { label: 'Paste', shortcut: 'Ctrl+V', disabled: true, desc: `Use ${shortcutLabel('Ctrl+V')}`, onSelect: () => {} },
    { label: 'Select all', shortcut: 'Ctrl+A', onSelect: run('selectAll') },
  ];
}

function viewItems(c: AppMenuContext): MenuEntry[] {
  const items: MenuEntry[] = [
    { kind: 'title', label: 'Mode' },
    { label: 'Dark mode', checked: c.theme === 'dark', onSelect: () => c.setTheme('dark') },
    { label: 'Light mode', checked: c.theme === 'light', onSelect: () => c.setTheme('light') },
    { label: 'Theme colors…', onSelect: () => navigate('settings', { section: 'theme' }) },
    { kind: 'title', label: 'UI scale' },
    ...UI_SCALES.map(
      (z): MenuEntry => ({ label: scaleLabel(z), checked: c.uiScale === z, shortcut: z === 1 ? 'Ctrl+0' : undefined, onSelect: () => c.setUiScale(z) }),
    ),
    { kind: 'sep' },
    {
      label: 'Collapse the side menu',
      checked: c.narrowWindow || c.navCollapsed,
      disabled: c.narrowWindow,
      desc: c.narrowWindow ? 'Collapses by itself in a narrow window' : undefined,
      onSelect: () => c.setNavCollapsed(!c.navCollapsed),
    },
  ];
  if (c.desktop) {
    items.push(
      { kind: 'sep' },
      // macOS: the View menu's Enter Full Screen key (Control+Command+F); F11 belongs to the system there.
      { label: 'Full screen', shortcut: IS_MAC ? '⌃⌘F' : 'F11', checked: c.windowState.fullScreen, onSelect: () => void native.window.setFullScreen(!c.windowState.fullScreen).catch(() => {}) },
      { label: 'Fit beside the Driver Station', onSelect: () => void fitBesideDsNow() },
    );
    if (c.devBuild) {
      items.push(
        { label: 'Reload', shortcut: 'Ctrl+R', onSelect: () => void native.window.reload().catch(() => {}) },
        { label: 'Developer tools', shortcut: 'F12', onSelect: () => void native.window.toggleDevTools().catch(() => {}) },
      );
    }
  }
  return items;
}

function robotItems(c: AppMenuContext): MenuEntry[] {
  const replay = c.robot.source === 'replay';
  const replayHint = replay ? 'Stop the replay first' : undefined;
  const linked = c.robot.status === 'connected' || isConnecting(c.robot.status);
  return [
    linked && !replay
      ? { label: c.robot.status === 'connected' ? 'Disconnect' : 'Stop trying', onSelect: () => useRobot.getState().disconnect() }
      : { label: 'Connect', disabled: replay, desc: replayHint, onSelect: () => useRobot.getState().connect() },
    { kind: 'title', label: 'Connect to' },
    ...ROBOT_HOSTS.map(
      (h): MenuEntry => ({
        label: h.label,
        desc: replayHint ?? `${h.hint} · ${h.addr}`,
        checked: !replay && c.robot.host === h.addr,
        disabled: replay,
        onSelect: () => useRobot.getState().connect(h.addr, null),
      }),
    ),
    { kind: 'sep' },
    { label: 'Stop the OpMode', shortcut: 'Esc', danger: true, disabled: replay || !c.robot.opActive, onSelect: () => void sendStop() },
    {
      label: c.recording ? 'Stop recording' : 'Start recording',
      disabled: c.recordBusy || (replay && !c.recording),
      desc: replay && !c.recording ? replayHint : undefined,
      onSelect: () => c.toggleRecording(),
    },
    {
      label: 'Competition mode',
      checked: c.competition,
      disabled: c.competition,
      desc: c.competition ? 'Turn it off in Settings > Network' : undefined,
      onSelect: () => void turnOnCompetitionMode(),
    },
    { kind: 'sep' },
    { label: 'Robot Web Apps', onSelect: () => navigate('integrations') },
    { label: 'Hardware', onSelect: () => navigate('hardware') },
  ];
}

function helpItems(c: AppMenuContext): MenuEntry[] {
  return [
    { label: 'Kinetic help', shortcut: 'F1', onSelect: () => navigate('docs', { home: true }) },
    { label: 'Getting started', onSelect: () => void openDoc('getting-started.md') },
    { label: 'Keyboard shortcuts', onSelect: () => navigate('settings', { section: 'shortcuts' }) },
    ...(c.desktop ? ([{ label: 'Check for updates', onSelect: () => void native.update.checkNow().catch(() => {}) }] as MenuEntry[]) : []),
    { kind: 'sep' },
    { label: 'About Kinetic', onSelect: () => navigate('settings', { section: 'about' }) },
  ];
}

/** The app-wide items of each menu, built from `ctx` when the menu opens. */
export function buildAppMenus(ctx: AppMenuContext): Record<MenuId, () => MenuEntry[]> {
  return {
    file: () => fileItems(ctx),
    edit: () => editItems(ctx),
    view: () => viewItems(ctx),
    robot: () => robotItems(ctx),
    help: () => helpItems(ctx),
  };
}
