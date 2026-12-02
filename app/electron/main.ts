import { app, BrowserWindow, net, protocol, screen, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerIpc } from './ipc';
import { initUpdater } from './updater';
import { killAll } from './ipc/proc';
import { getSettings, setSettings } from './ipc/settings';
import { shutdownRecorder } from './ipc/storage';
import { INK_BG, LOCAL_FILE_SCHEME, PAPER_BG, PRODUCT } from '../shared/names';

const isDev = !!process.env.KINETIC_DEV_URL;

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
      const u = new URL(req.url);
      let p = decodeURIComponent(u.pathname);
      if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1); // /C:/... -> C:/...
      p = path.normalize(p);
      if (!path.isAbsolute(p) || !IMAGE_EXT.test(p) || !fs.existsSync(p)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(p).toString());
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
      setSettings({ windowBounds: { x: b.x, y: b.y, width: b.width, height: b.height, maximized } });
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

/** Window color before the first paint: --bg of the theme the renderer saved ("light" = paper, else ink). */
function windowBackground(): string {
  try {
    return getSettings().theme === 'light' ? PAPER_BG : INK_BG;
  } catch {
    return INK_BG;
  }
}

function createWindow() {
  const icon = path.join(__dirname, '..', 'build', 'icon.png');
  const saved = savedBounds();
  const win = new BrowserWindow({
    width: saved?.width ?? 1600,
    height: saved?.height ?? 960,
    ...(saved && saved.x != null && saved.y != null ? { x: saved.x, y: saved.y } : {}),
    minWidth: 1000,
    minHeight: 640,
    // The --bg of the saved theme (INK_BG and PAPER_BG in shared/names.ts, styles/brand.css, and index.html; keep the
    // three in step).  The renderer mirrors its theme into the settings file (lib/theme.ts), so a paper user never
    // sees an ink window first.
    backgroundColor: windowBackground(),
    // Shown on 'ready-to-show' (after the first paint) instead of right away.
    show: false,
    title: PRODUCT,
    icon: fs.existsSync(icon) ? icon : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true, // Robot Web Apps page embeds robot web pages (RC console, Pedro tuner, Limelight UI)
    },
  });

  // maximize() on a hidden window shows it at once on Windows, so it happens here, together with show().  The timer
  // is a safety net for a page that never paints (dev server down, load error).
  let shown = false;
  const reveal = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    if (saved?.maximized) win.maximize();
    win.show();
  };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 3000);
  rememberBounds(win);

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

// Embedded robot pages (<webview>): no preload, no Node, popups go to the system browser.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (_ev, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
  });
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(({ url }) => {
      openExternalSafe(url);
      return { action: 'deny' };
    });
  }
});

app.whenReady().then(() => {
  registerLocalFileProtocol();
  registerIpc();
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

app.on('before-quit', () => {
  killAll(); // builds, installs, clones
  void shutdownRecorder();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
