import { app, BrowserWindow, dialog, Menu, nativeTheme, net, protocol, screen, session, shell, type MenuItemConstructorOptions } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerIpc } from './ipc';
import { dropAnsweredDrafts } from './ipc/drafts';
import { isAppPageUrl, isLocalFileUrl, localFileUrlPath, resolveLocalPath } from './lib/localUrl';
import { initUpdater } from './updater';
import { killAll } from './ipc/proc';
import { killSimulator } from './ipc/simulator';
import { logLine, recoverPage } from './lib/pageRecovery';
import { holdQuitFor } from './lib/quitCleanup';
import { openCopyAnswer, openCopyIsSilent } from './lib/openCopy';
import { claimSingleInstance } from './lib/singleInstance';
import { copyGate, isRobotPageUrl, mayAttachWebview, newWindows, restrictPermissions } from './lib/webPermissions';
import { removeTempRoot } from './lib/tempFiles';
import { flushSettingsAtQuit, getSettings, setSettings } from './ipc/settings';
import { beginStart, flushPageStorage, startDone } from './ipc/pageStorage';
import { shutdownRecorder } from './ipc/storage';
import { broadcast } from './ipc/events';
import { applyOverlay, broadcastWindowState, guestBlur, guestMouseInput, handleInput, pageMessages, startupFitBounds, unload } from './ipc/window';
import { getMainWindow, setMainWindow, setOverlayHeight, setOverlayPalette, setTitleBarTheme } from './windowRef';
import { GROUNDWORK_LINE, INK_BG, LOCAL_FILE_SCHEME, PAPER_BG, PRODUCT, startupLogLine } from '../shared/names';
import { overlayHeightFor, sanitizeThemePaint, titleBarColors, TITLEBAR_COLORS, type TitleBarTheme } from '../shared/titlebar';
import { trafficLightPosition, windowFrame } from '../shared/macos';
import { WINDOW_MIN } from '../shared/windowFit';
import { isSmokeRun, startSmokeWatch } from './smoke';

const isDev = !!process.env.KINETIC_DEV_URL;
/** Kinetic's own page: the only one the main window loads. */
const appPage = isDev ? (process.env.KINETIC_DEV_URL as string) : pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).href;

// Before anything opens the user data folder.  Not in the smoke check, and not in a development build, which shares the
// installed app's data folder and must start beside it.
const manyCopies = isSmokeRun() || !app.isPackaged;
const answer = openCopyAnswer(app.getPath('userData'));
const mayRun = claimSingleInstance(app, {
  skip: manyCopies,
  window: getMainWindow,
  log: (line) => logLine(app.getPath('userData'), line),
  silent: () => openCopyIsSilent(app.getPath('userData')),
  frozen: () =>
    dialog.showErrorBox(
      'Kinetic is open but not responding',
      `If the robot is running, press STOP on the Driver Station.\n\nIf the Kinetic window does not come back, end Kinetic in ${process.platform === 'darwin' ? 'Force Quit (⌥⌘Esc)' : 'Task Manager (Ctrl+Shift+Esc)'}, then start it again.`,
    ),
});
if (mayRun && !manyCopies) answer.stop(); // a promise that a crash left
if (mayRun) beginStart();

/*
 * <LOCAL_FILE_SCHEME>://local/<absolute path>: serves local IMAGES (docs pictures) to the renderer in dev (http origin)
 * and packaged (file origin) alike.  Only image types are served.
 */
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp|bmp|ico|avif)$/i;
protocol.registerSchemesAsPrivileged([
  { scheme: LOCAL_FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function registerLocalFileProtocol() {
  protocol.handle(LOCAL_FILE_SCHEME, async (req) => {
    try {
      // The path the URL names: a drive path on Windows, a /Users/... path on macOS.  Local drives only, checked before
      // anything touches the path: a UNC path (//host/share from a README) would make Windows connect to that host and
      // send the user's NTLM credentials.
      const p = localFileUrlPath(req.url);
      if (!p || !IMAGE_EXT.test(p)) return new Response('Not found', { status: 404 });
      // A symbolic link or junction (a cloned repo can hold one) could still point at a UNC share: every link on the
      // way is checked before the file is opened, and the resolved path is what loads.
      const real = await resolveLocalPath(p);
      if (!real || !IMAGE_EXT.test(real)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(real).toString());
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });
}

function openExternalSafe(url: string) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}

interface SavedBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

/** The saved window placement (setting "rememberWindow", on by default), if it is still on a connected display. */
function savedBounds(): SavedBounds | null {
  try {
    const s = getSettings();
    if (s.rememberWindow === false) return null;
    const b = s.windowBounds as SavedBounds | undefined;
    if (!b || typeof b.width !== 'number' || typeof b.height !== 'number') return null;
    const width = Math.max(1000, Math.round(b.width));
    const height = Math.max(640, Math.round(b.height));
    if (typeof b.x !== 'number' || typeof b.y !== 'number') return { width, height, maximized: !!b.maximized };
    // Keep the position only if the title bar would be reachable on some display.
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x! + width > a.x + 80 && b.x! < a.x + a.width - 80 && b.y! >= a.y - 10 && b.y! < a.y + a.height - 80;
    });
    return visible ? { x: Math.round(b.x), y: Math.round(b.y), width, height, maximized: !!b.maximized } : { width, height, maximized: !!b.maximized };
  } catch {
    return null;
  }
}

function rememberBounds(win: BrowserWindow) {
  let timer: NodeJS.Timeout | null = null;
  const save = () => {
    timer = null;
    try {
      if (win.isDestroyed() || getSettings().rememberWindow === false) return;
      const maximized = win.isMaximized();
      const b = maximized || win.isMinimized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds();
      setSettings({ windowBounds: { x: b.x, y: b.y, width: b.width, height: b.height, maximized } }, true).catch(() => undefined);
    } catch {
      /* the settings file is a convenience: never block the window on it */
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 400);
  };
  win.on('resize', schedule);
  win.on('move', schedule);
  win.on('maximize', schedule);
  win.on('unmaximize', schedule);
  win.on('close', () => {
    if (timer) clearTimeout(timer);
    save();
  });
}

/** A settings value main reads at start, or undefined when the settings file cannot be read. */
function setting(key: string): unknown {
  try {
    return getSettings()[key];
  } catch {
    return undefined;
  }
}

/** The theme the renderer saved in the settings file ("light" = paper, else ink). */
function savedTheme(): TitleBarTheme {
  return setting('theme') === 'light' ? 'light' : 'dark';
}

/** The first-paint colors of the saved theme colors (`themePaint`, validated), or null for Iris. */
function savedThemePaint() {
  return sanitizeThemePaint(setting('themePaint'));
}

/** Window color before the first paint: --bg of the saved mode (and theme colors). */
function windowBackground(): string {
  const mode = savedTheme();
  const paint = savedThemePaint();
  if (paint) return paint[mode].bg;
  return mode === 'light' ? PAPER_BG : INK_BG;
}

/** The first caption overlay palette: the saved theme's bar with the default text colors, or null for Iris. */
function firstOverlayPalette(mode: TitleBarTheme) {
  const paint = savedThemePaint();
  return paint ? { ...TITLEBAR_COLORS[mode], bg: paint[mode].bar } : null;
}

/** The UI scale the renderer mirrored into the settings file (1 when missing), for the overlay height before load. */
function savedUiScale(): number {
  const z = setting('uiScale');
  return typeof z === 'number' && Number.isFinite(z) ? z : 1;
}

/**
 * The application menu.  Windows and Linux: none.  A menu bar would fight the title bar's HTML menus for Alt, and the
 * default menu's zoom roles would change page zoom behind the UI scale's back.
 *
 * macOS: the menu bar every Mac app has, built from Electron's roles: Kinetic (About, Settings with Cmd+comma, Services,
 * Hide, and Quit), Edit (the text commands, so Cmd+Z / X / C / V / A work in every text field), View (full screen, and
 * in development builds reload and the developer tools), Window, and Help.  No zoom roles: Cmd+= / - / 0 step Kinetic's
 * own UI scale in the renderer.  Kinetic's HTML menus stay in its title bar, because they carry each page's own
 * commands.  Settings and Help reach the renderer as 'window.key' events, the same path keys pressed in a robot web
 * page take.  The page sees a key first, so Cmd+comma, which the page handles itself, never runs twice.
 */
function setAppMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  app.setAboutPanelOptions({ applicationName: PRODUCT, applicationVersion: app.getVersion(), credits: GROUNDWORK_LINE });
  const send = (action: 'settings' | 'help') => () => broadcast('window.key', { action });
  const template: MenuItemConstructorOptions[] = [
    {
      label: PRODUCT,
      submenu: [
        { role: 'about', label: `About ${PRODUCT}` },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: send('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${PRODUCT}` },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: `Quit ${PRODUCT}` },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
      ],
    },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: `${PRODUCT} Help`, click: send('help') }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const icon = path.join(__dirname, '..', 'build', 'icon.png');
  const saved = savedBounds();
  // The custom title bar ('overlay') or the system frame.
  let highContrast = false;
  try {
    highContrast = nativeTheme.shouldUseHighContrastColors;
  } catch {
    /* treat as off */
  }
  const frame = windowFrame(process.platform, setting('titleBarStyle'), highContrast);
  const theme = savedTheme();
  const overlayHeight = overlayHeightFor(savedUiScale());
  const firstPalette = firstOverlayPalette(theme);
  setTitleBarTheme(theme);
  setOverlayHeight(overlayHeight);
  setOverlayPalette(firstPalette);
  // "Fit beside the Driver Station" at start: the work area of the saved position's display (else the primary one)
  // minus the reserved strip, never maximized.  Otherwise the remembered placement, as before.
  const fit = setting('fitBesideDs') === true;
  const savedPos = saved && saved.x != null && saved.y != null ? { x: saved.x, y: saved.y } : null;
  const place = fit
    ? startupFitBounds(saved && savedPos ? { ...savedPos, width: saved.width, height: saved.height } : null)
    : { width: saved?.width ?? 1600, height: saved?.height ?? 960, ...(savedPos ?? {}) };
  const win = new BrowserWindow({
    ...place,
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    // The --bg of the saved theme (INK_BG and PAPER_BG in shared/names.ts, styles/brand.css, and index.html; keep the
    // three in step).  The renderer mirrors its theme into the settings file (lib/theme.ts), so a paper user never
    // sees an ink window first, and the theme colors' first paint (`themePaint`, lib/themeColors.ts), so a custom
    // theme never flashes Iris.
    backgroundColor: windowBackground(),
    // Shown after the first paint (reveal() below) instead of right away.
    show: false,
    title: PRODUCT,
    icon: fs.existsSync(icon) ? icon : undefined,
    // Overlay: Kinetic draws the bar, and Windows draws the caption buttons over its right end in the bar's colors and
    // at its height (the renderer sends the theme and height again through window.setTitleBar once it loads).  macOS
    // draws the traffic lights over its left end instead, centered in the bar (the renderer leaves room for them).
    ...(frame === 'overlay'
      ? process.platform === 'darwin'
        ? { titleBarStyle: 'hidden' as const, trafficLightPosition: trafficLightPosition(overlayHeight) }
        : { titleBarStyle: 'hidden' as const, titleBarOverlay: { ...titleBarColors(theme, true, firstPalette), height: overlayHeight } }
      : // Native frame: no Alt menu bar on Windows and Linux.
        { autoHideMenuBar: process.platform !== 'darwin' }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true, // Robot Web Apps page embeds robot web pages (RC console, Pedro tuner, Limelight UI)
    },
  });
  startSmokeWatch(win, app); // KINETIC_SMOKE=1 only (electron/smoke.ts)

  // Not in the smoke check, which reports a lost page as its failure.
  if (!process.env.KINETIC_SMOKE)
    recoverPage(win.webContents, {
      log: (line) => logLine(app.getPath('userData'), line),
      ask: async () => {
        const { response } = await dialog.showMessageBox(win, {
          type: 'error',
          buttons: ['Reload', 'Close'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
          title: PRODUCT,
          message: 'Kinetic keeps stopping.',
          detail: 'If the robot is running, press STOP on the Driver Station. The reason is in app.log, in the logs folder of the Kinetic data folder.',
        });
        if (response !== 0) win.close();
        return response === 0;
      },
    });

  setMainWindow(win, frame);
  win.on('closed', () => setMainWindow(null));
  // Not before the page is up: a slow start keeps the main thread busy and must not look frozen.
  if (!manyCopies) win.webContents.once('did-finish-load', () => answer.start());
  // The page blocks the unload (beforeunload) while the Code Editor has unsaved changes or a recording is only in
  // memory: it asks before closing or reloading (lib/unloadAsk.ts).
  win.on('close', () => unload.starts('close'));
  // A Windows sign-out or shutdown asks nothing and does not wait (the page's own question never shows then): the page
  // keeps its unsaved code and the recording on disk as it goes, and writes the last of them now.
  win.on('query-session-end', () => broadcast('window.sessionEnding', null));
  win.on('session-end', () => {
    sessionEnded = true;
  });
  win.webContents.on('will-prevent-unload', (ev) => unload.prevented(ev));
  win.webContents.on('did-navigate', () => unload.pageGone());
  win.webContents.on('render-process-gone', () => unload.pageGone());

  // The app page never navigates away from itself.  A link in a rendered doc that slipped past the sanitizer would
  // otherwise load any site in this window, with the preload bridge (every IPC channel).  Reloads do not come here.
  const guardNavigation = (e: Electron.Event, url: string) => {
    // Fails closed: a check that throws counts as "not the app page" (preventDefault must never be skipped).
    let own = false;
    try {
      own = isAppPageUrl(url, appPage, isDev);
    } catch {
      own = false;
    }
    if (own) return;
    e.preventDefault();
    openExternalSafe(url);
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);

  // maximize() on a hidden window shows it at once on Windows, so it happens here, together with show().  With
  // show:false and the caption overlay, 'ready-to-show' can come late or never (Electron #42409), so 'did-finish-load'
  // reveals too.  The timer is a safety net for a page that never paints (dev server down, load error).  Fitting
  // beside the Driver Station ignores the remembered maximized state.
  let shown = false;
  const reveal = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    if (saved?.maximized && !fit) win.maximize();
    win.show();
  };
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', reveal);
  setTimeout(reveal, 3000);
  rememberBounds(win);

  // Window state for the title bar.  Electron does not dim the caption symbols on blur,
  // so focus and blur also recolor the overlay.
  win.on('maximize', () => broadcastWindowState({ maximized: true }));
  win.on('unmaximize', () => broadcastWindowState({ maximized: false }));
  win.on('enter-full-screen', () => broadcastWindowState({ fullScreen: true }));
  win.on('leave-full-screen', () => broadcastWindowState({ fullScreen: false }));
  const focusChanged = (focused: boolean) => {
    applyOverlay(win, focused);
    broadcastWindowState({ focused });
  };
  win.on('focus', () => focusChanged(true));
  win.on('blur', () => focusChanged(false));
  // A backup for closing open menus once the window moves (the bar's no-drag rule while a menu is open is the fix).
  win.on('will-move', () => broadcast('window.moved', null));
  // F11, and in development builds reload and the developer tools (the renderer handles the other keys itself).
  win.webContents.on('before-input-event', (e, input) => handleInput(win.webContents, e, input, false));

  // Links with target=_blank open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });

  if (isDev) {
    win.loadURL(process.env.KINETIC_DEV_URL as string);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  return win;
}

/** Windows is ending the session: nobody was asked about unsaved code, so its copies stay for the next start. */
let sessionEnded = false;

const robotPageCopy = copyGate<Electron.WebContents>();
/** Refuses every permission in a session, except what Kinetic's own page in the main window uses, and a copy after a click in a robot page. */
function restrictSession(s: Electron.Session) {
  restrictPermissions<Electron.WebContents>(s, (contents, url) => contents === getMainWindow()?.webContents && isAppPageUrl(url, appPage, isDev), robotPageCopy.mayCopy);
}
app.on('session-created', restrictSession);

// Embedded robot pages (<webview>): no preload, no Node, popups go to the system browser.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (ev, webPreferences, params) => {
    if (!mayAttachWebview(params)) return ev.preventDefault();
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    // As in a browser: the page gets the background of the color scheme it uses, so its text always shows on it.
    webPreferences.transparent = false;
    webPreferences.safeDialogs = true; // only for Electron's own box (lib/guestDialogs.ts): a second one can be stopped
  });
  if (contents.getType() === 'webview') {
    const windows = newWindows();
    contents.setWindowOpenHandler(({ url, postBody }) => {
      const { open, tell } = windows.ask({ url, page: contents.getURL(), hasData: !!postBody });
      if (open) openExternalSafe(open);
      if (tell) broadcast('window.pagePopup', tell);
      return { action: 'deny' };
    });
    const webOnly = (e: Electron.Event, url: string) => {
      if (!isRobotPageUrl(url)) e.preventDefault();
    };
    contents.on('will-navigate', webOnly);
    contents.on('will-redirect', webOnly);
    // Keys pressed in a robot web page never reach the app page, so main handles F11, Alt alone, F10, zoom,
    // Ctrl+comma, F1, and (development builds) reload and the developer tools for it, always on the app page (Command
    // instead of Ctrl, and no Option-alone menus, on macOS).
    contents.on('before-input-event', (e, input) => handleInput(contents, e, input, true));
    contents.on('input-event', (_e, input) => {
      robotPageCopy.input(contents, input.type);
      windows.input(input.type);
      guestMouseInput(contents, input);
    });
    contents.on('blur', () => guestBlur(contents));
    // A message of the page (alert, confirm) shows in the app page: Electron's box would keep Esc and STOP from working.
    if (!pageMessages.take(contents)) logLine(app.getPath('userData'), 'robot page messages use the system box');
  }
});

app.whenReady().then(() => {
  console.log(startupLogLine(app.getVersion()));
  if (!mayRun) return;
  registerLocalFileProtocol();
  restrictSession(session.defaultSession); // it may exist before session-created is listened to
  // The Help page and the Code Editor preview (default session) render untrusted Markdown.  Whatever a README finds
  // to make the page load (an SVG animation, a filter url(), a future trick), a file: URL with a host (UNC,
  // file://host/share) is an SMB connection that sends the user's NTLM credentials: it is cancelled here, as the PDF
  // window's session does (isAllowedPdfUrl).  The app's own files (file:///C:/...) load as before.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (d, cb) => cb({ cancel: !isLocalFileUrl(d.url) }));
  registerIpc();
  setAppMenu();
  // A Windows high-contrast theme turned on or off while Kinetic runs: the overlay takes the system colors (or its own
  // again).  The next start uses the native frame.
  nativeTheme.on('updated', () => applyOverlay());
  // Before the window, so the renderer's first update.status call finds it running.  A failure here must never keep
  // the window from opening: the renderer then simply shows no update UI.
  try {
    initUpdater();
  } catch (e) {
    console.error('[updater] could not start:', e);
  }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => unload.starts('quit'));

// will-quit, not before-quit: before-quit comes before the windows close, and the Code Editor's unsaved-changes
// question (lib/unloadAsk.ts) can still cancel the quit then, which would leave Kinetic open with its builds
// killed and its recording stopped.  will-quit comes only once every window has closed.  The quit waits (once) for the
// recording file to be closed and the last settings to be written, then goes on.
holdQuitFor(
  app,
  () => {
    if (mayRun && !manyCopies) answer.stop(); // closing is not frozen
    startDone();
    killAll(); // builds, installs, clones
    killSimulator();
    removeTempRoot(app.getPath('userData')); // fs.writeTemp files (a .wpilog sent to AdvantageScope)
  },
  async () => void (await Promise.allSettled([shutdownRecorder(), flushSettingsAtQuit(), flushPageStorage(), mayRun && !sessionEnded ? dropAnsweredDrafts() : null])),
);

// Kinetic is a single-window tool, so closing its window quits it on macOS too (as System Settings and Calculator do):
// builds, installs, and the recorder stop with it (before-quit) instead of running on with no window to show them.
// 'activate' above still opens a window if the Dock icon is clicked before the first one exists.
app.on('window-all-closed', () => {
  app.quit();
});
