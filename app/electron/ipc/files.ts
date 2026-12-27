// dialog.*, fs.*, clipboard.*, and shell.* channels, and the file search used by source.*.
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, nativeImage, session, shell } from 'electron';
import type fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FileFilter } from '../../shared/ipc';
import { broadcast } from './events';
import { fileWindows } from '../lib/fileWindow';
import { binaryData, pngData, replaceFile, writeAtomic, writeBinaryFile } from '../lib/atomicWrite';
import { dialogStart, rememberDialogDir } from '../lib/dialogDir';
import { isAllowedPdfUrl, isLocalDrivePath, resolveLocalPath } from '../lib/localUrl';
import { decodeSource, encodeSource } from '../lib/sourceText';
import { tempFilePath } from '../lib/tempFiles';
import { LIB_BACKUP_DIR } from '../../shared/names';
import { absPath, optStr, str, type Handler } from './util';

const SKIP_DIRS = new Set(['build', '.git', 'node_modules', '.gradle', '.idea', 'release', 'dist', 'dist-electron', 'out', LIB_BACKUP_DIR]);

function globToRegex(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

export async function findFiles(dir: string, pattern: string, max = 2000): Promise<string[]> {
  const re = globToRegex(pattern.replace(/\\/g, '/'));
  const matchPath = pattern.includes('/');
  const out: string[] = [];
  async function walk(d: string, rel: string, depth: number) {
    if (depth > 12 || out.length >= max) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= max) return;
      // Links and junctions are skipped: one in a cloned repo can point at \\host\share, and reading what it names
      // sends the user's NTLM credentials (the editor reads every listed .java file as soon as it opens the project).
      if (e.isSymbolicLink()) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(path.join(d, e.name), r, depth + 1);
      } else if (re.test(matchPath ? r : e.name)) out.push(path.join(d, e.name));
    }
  }
  await walk(dir, '', 0);
  return out.sort();
}

/** The window a dialog belongs to: the focused one, else the first. */
function parentWindow() {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}

const withFileWindow = fileWindows(process.platform, (state) => broadcast('window.fileWindow', state));

/** The Open window; its STOP and Esc rules are in lib/fileWindow.ts.  Null when canceled. */
export async function askOpen(opts: Electron.OpenDialogOptions): Promise<string | null> {
  const win = parentWindow();
  const r = await withFileWindow(win, () => dialog.showOpenDialog(win, opts));
  return r ? chosenPath(r.canceled, r.filePaths[0]) : null;
}

async function askSave(opts: Electron.SaveDialogOptions): Promise<string | null> {
  const win = parentWindow();
  const r = await withFileWindow(win, () => dialog.showSaveDialog(win, opts));
  return r ? chosenPath(r.canceled, r.filePath) : null;
}

function filters(v: unknown): FileFilter[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .filter((f) => f && typeof f.name === 'string' && Array.isArray(f.extensions))
    .map((f) => ({ name: f.name as string, extensions: (f.extensions as unknown[]).filter((e) => typeof e === 'string') as string[] }));
}

const MAX_READ_BYTES = 32 * 1024 * 1024;

/**
 * The path to read for `p`: a local path with every symbolic link and junction on the way resolved, or an error when
 * it is missing or one of them points at a share (a file in a cloned repo can be a link to \\host\share\x, and even a
 * stat of it sends the user's NTLM credentials).  A path the user opened on a share themselves is used as it is.
 */
async function localOrRefuse(p: unknown, name = 'path'): Promise<string> {
  const asked = absPath(p, name);
  if (!isLocalDrivePath(asked)) return asked;
  const real = await resolveLocalPath(asked);
  if (!real) throw new Error(`${path.basename(asked)} cannot be read (missing, or a link to a network share)`);
  return real;
}

/** The PDF window's own session, whose requests are filtered once (isAllowedPdfUrl). */
const PDF_PARTITION = 'kinetic-pdf';
let pdfSessionReady = false;
function pdfSession() {
  const s = session.fromPartition(PDF_PARTITION);
  if (!pdfSessionReady) {
    // Subresources (images) are not covered by will-navigate: a UNC file URL from an untrusted README
    // (file:////host/share/x.png) would send the user's NTLM credentials to that host.  Only local drives load.
    // A local file is also refused when a symbolic link or junction on its path points at a share (resolveLocalPath).
    s.webRequest.onBeforeRequest((details, cb) => {
      if (!isAllowedPdfUrl(details.url)) return cb({ cancel: true });
      if (!details.url.startsWith('file:')) return cb({});
      let p: string;
      try {
        p = fileURLToPath(details.url);
      } catch {
        return cb({ cancel: true });
      }
      void resolveLocalPath(p).then(
        (real) => cb({ cancel: real == null }),
        () => cb({ cancel: true }),
      );
    });
    pdfSessionReady = true;
  }
  return s;
}

/** How long the PDF page may take to load (remote images included) before it is printed as far as it got. */
const PDF_LOAD_TIMEOUT_MS = 20_000;

/**
 * Executable, script, installer, disk-image, and macro types that shell.openPath would RUN, install, or mount; Kinetic
 * never opens them (a README link could name one).  A backstop only: the renderer asks only for canOpenWithSystem types.
 */
const RUNNABLE_EXT =
  /\.(exe|com|bat|cmd|ps1|psm1|psd1|ps1xml|vbs|vbe|js|jse|wsf|wsh|wsc|sct|hta|chm|lnk|url|msi|msp|msix|msixbundle|appx|appxbundle|appinstaller|scr|pif|reg|jar|jnlp|xbap|cpl|msc|appref-ms|application|gadget|scf|settingcontent-ms|library-ms|search-ms|searchconnector-ms|diagcab|xll|inf|sh|py|pyw|pyz|iso|img|vhd|vhdx|docm|dotm|xlsm|xltm|xlam|pptm|potm|ppam|sldm)$/i;
/** The same on a Mac.  Many of these are folders there (an .app), so being a folder makes none of them safe. */
const RUNNABLE_MAC_EXT = /\.(app|command|tool|terminal|pkg|mpkg|dmg|workflow|action|scpt|scptd|applescript|prefpane|inetloc|fileloc|webloc)$/i;

/**
 * Renders HTML in a hidden window with scripts off and prints it to PDF.  The page is written to a temporary file with
 * a <base> at baseDir so a Markdown file's relative images load; the window cannot navigate or open others, and its
 * session loads only local-drive files, data:, and http(s) (never a UNC path).
 */
async function htmlToPdf(html: string, outPath: string, baseDir?: string): Promise<void> {
  const base = baseDir ? `<base href="${pathToFileURL(baseDir + path.sep).href}">` : '';
  const page = html.replace(/<head([^>]*)>/i, `<head$1>${base}`);
  const tmp = path.join(os.tmpdir(), `kinetic-pdf-${process.pid}-${Date.now()}.html`);
  await fsp.writeFile(tmp, page, 'utf8');
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, session: pdfSession() } });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    // Never wait forever: a remote image on a server that stalls (or drip-feeds) would keep the export, its hidden
    // window, and the temp file alive until Kinetic quits.  On the timeout the load stops and what loaded is printed.
    let timer: NodeJS.Timeout | undefined;
    const loaded = win.loadFile(tmp).then(
      () => 'loaded' as const,
      (e: unknown) => e,
    );
    const timedOut = new Promise<'timeout'>((res) => {
      timer = setTimeout(() => res('timeout'), PDF_LOAD_TIMEOUT_MS);
    });
    const r = await Promise.race([loaded, timedOut]);
    clearTimeout(timer);
    if (r === 'timeout') win.webContents.stop();
    else if (r !== 'loaded') throw r;
    const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'Letter' });
    await fsp.mkdir(path.dirname(outPath), { recursive: true });
    await fsp.writeFile(outPath, pdf);
  } finally {
    win.destroy();
    await fsp.rm(tmp, { force: true });
  }
}

/** What a dialog returned, or null when the user canceled it. */
function chosenPath(canceled: boolean, chosen: string | undefined): string | null {
  if (canceled || !chosen) return null;
  rememberDialogDir(chosen);
  return chosen;
}

/** Ends the note about a file window that the page opened with a file input. */
let inputClosed = () => {};

export const fileHandlers = {
  'dialog.fileInput': (open) => {
    inputClosed();
    if (open === true) void withFileWindow(parentWindow(), () => new Promise<void>((resolve) => (inputClosed = resolve)));
  },
  'dialog.openFolder': (title, defaultPath) =>
    askOpen({
      title: optStr(title, 'title'),
      defaultPath: dialogStart(optStr(defaultPath, 'defaultPath')),
      properties: ['openDirectory', 'createDirectory'],
    }),
  'dialog.openFile': (title, f) =>
    askOpen({ title: optStr(title, 'title'), defaultPath: dialogStart(), filters: filters(f), properties: ['openFile'] }),
  'dialog.saveFile': (title, defaultName, f) =>
    askSave({ title: optStr(title, 'title'), defaultPath: optStr(defaultName, 'defaultName'), filters: filters(f) }),

  // readText, exists, stat, listDir, findFiles, and readBinary go through localOrRefuse: none of them follows a link
  // to a share (indexing, search, and the editor's stat run before any read the user asked for).
  'fs.readText': async (p) => decodeSource(await fsp.readFile(await localOrRefuse(p))),
  'fs.writeText': async (p, text, keepEncoding) => {
    const asked = absPath(p, 'path');
    const data = str(text, 'text');
    // Through a symbolic link to the file it names, so the save never replaces the link itself.
    const link = await fsp.lstat(asked).then((st) => st.isSymbolicLink(), () => false);
    const file = !link ? asked : isLocalDrivePath(asked) ? await localOrRefuse(asked) : await fsp.realpath(asked);
    const old = keepEncoding === true ? await fsp.readFile(file).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : Promise.reject(e))) : null;
    await replaceFile(file, old ? encodeSource(data, old, file) : data);
  },
  'fs.exists': async (p) => {
    const file = absPath(p, 'path');
    try {
      await fsp.access(await localOrRefuse(file));
      return true;
    } catch {
      return false;
    }
  },
  'fs.listDir': async (p) => {
    const entries = await fsp.readdir(await localOrRefuse(p), { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, dir: e.isDirectory() })).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  },
  'fs.findFiles': async (dir, pattern) => {
    const pat = str(pattern, 'pattern');
    const asked = absPath(dir, 'dir');
    try {
      await localOrRefuse(asked, 'dir');
    } catch {
      return [];
    }
    // Walked from the folder as asked (results keep the caller's spelling of it); links under it are skipped.
    return findFiles(asked, pat);
  },
  'fs.stat': async (p) => {
    const file = absPath(p, 'path');
    try {
      const st = await fsp.stat(await localOrRefuse(file));
      return { size: st.size, modified: st.mtimeMs, dir: st.isDirectory() };
    } catch {
      return null;
    }
  },
  'fs.writeBinary': (p, data) => writeBinaryFile(p, data),
  'fs.readBinary': async (p) => {
    // A local path is read through every symbolic link and junction on the way, never one that points at a share (a
    // picture in a cloned repo can be a link to \\host\share\x.png, and opening it sends the user's NTLM credentials).
    // A project the user opened on a share themselves is read as it is.
    const file = await localOrRefuse(p);
    const st = await fsp.stat(file);
    if (st.size > MAX_READ_BYTES) throw new Error(`${path.basename(file)} is larger than 32 MB`);
    return new Uint8Array(await fsp.readFile(file));
  },
  'fs.rename': async (from, to) => {
    const a = absPath(from, 'from');
    const b = absPath(to, 'to');
    // The "already exists" check is skipped only when both names are the same file (a case-only rename on NTFS).  A
    // case-insensitive string match is not enough: on Linux drive.java and Drive.java can both exist, and rename
    // would replace the other one with no warning.  bigint stats, so large NTFS file ids compare exactly.
    let same = false;
    try {
      const [sa, sb] = await Promise.all([fsp.stat(a, { bigint: true }), fsp.stat(b, { bigint: true })]);
      same = sa.dev === sb.dev && sa.ino === sb.ino;
    } catch {
      /* b does not exist (or a is missing, and rename reports that) */
    }
    if (!same) {
      try {
        await fsp.access(b);
        throw new Error(`${path.basename(b)} already exists`);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    await fsp.mkdir(path.dirname(b), { recursive: true });
    await fsp.rename(a, b);
  },
  'fs.trash': (p) => shell.trashItem(absPath(p, 'path')),
  'fs.mkdir': async (p) => {
    await fsp.mkdir(absPath(p, 'path'), { recursive: true });
  },
  // A plain file name in this copy's folder under os.tmpdir()/kinetic (lib/tempFiles.ts), removed when Kinetic quits (main.ts will-quit).
  'fs.writeTemp': async (name, bytes) => {
    const file = tempFilePath(name, app.getPath('userData'));
    await writeAtomic(file, binaryData(bytes, 'bytes'));
    return file;
  },

  'doc.htmlToPdf': (html, outPath, baseDir) => htmlToPdf(str(html, 'html'), absPath(outPath, 'outPath'), baseDir == null ? undefined : absPath(baseDir, 'baseDir')),

  'clipboard.writePng': async (data) => {
    const bytes = pngData(data);
    const image = nativeImage.createFromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    if (image.isEmpty()) throw new Error('The PNG image could not be read');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) })]);
  },

  'shell.openExternal': async (url) => {
    const u = str(url, 'url');
    if (!/^(https?|mailto):/i.test(u)) throw new Error(`Only http(s) and mailto links can be opened: ${u}`);
    await shell.openExternal(u);
  },
  'shell.openPath': async (p) => {
    const windows = process.platform === 'win32';
    // Windows drops dots and spaces at the end of a name: "a.exe." opens a.exe.
    const file = windows ? absPath(p, 'path').replace(/[. ]+[\\/]*$/, '') : absPath(p, 'path');
    // openPath launches a program or script with its Windows handler; the renderer never asks for one, so a request
    // for one (a doc link from a cloned repo) is refused here as a backstop.  Its error string is the return value.  A
    // folder only opens in the file manager, so one named like a script (a cloned repo called ftc-scout.js) is fine.
    // A link is followed only on a local drive: a stat of \\host\share connects to that host and sends the user's NTLM
    // credentials.
    const real = isLocalDrivePath(file) ? ((await resolveLocalPath(file)) ?? (await fsp.readlink(file).catch(() => null))) : null;
    const stream = windows && path.basename(file).includes(':'); // "a.txt:b.exe" is a second file inside a.txt
    const named = (re: RegExp) => [file, real ?? ''].some((f) => re.test(path.basename(f)));
    const macProgram = process.platform === 'darwin' && named(RUNNABLE_MAC_EXT);
    if (stream || macProgram || named(RUNNABLE_EXT)) {
      const st = real && isLocalDrivePath(real) ? await fsp.stat(real).catch(() => null) : null;
      if (macProgram || !st?.isDirectory()) return `Kinetic does not run programs or scripts (${path.basename(file)}). Open its folder instead.`;
    }
    return shell.openPath(file);
  },
  'shell.showItemInFolder': (p) => shell.showItemInFolder(absPath(p, 'path')),
} satisfies Record<string, Handler>;
