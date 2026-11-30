import { app, BrowserWindow, net, protocol, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerIpc } from './ipc';
import { shutdownRecorder } from './ipc/appHandlers';
import { killAll } from './ipc/proc';
import { LIB, PRODUCT } from './ipc/util';

const isDev = !!process.env.KINETIC_DEV_URL;

/**
 * <LIB>-file://local/<absolute path>: serves local IMAGES (docs pictures) to the renderer in dev (http origin) and
 * packaged (file origin) alike.  Only image types are served.
 */
export const LOCAL_FILE_SCHEME = `${LIB}-file`;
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

function createWindow() {
  const icon = path.join(__dirname, '..', 'build', 'icon.png');
  const win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#120e1c',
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
