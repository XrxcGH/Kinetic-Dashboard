// Exported images in the browser and the desktop app: the export canvas, PNG encoding, Save, Copy, and Save many.
// Every function returns a result (a path, null when canceled, a boolean, or counts) and never shows a toast:
// components/export/exportActions.ts turns results into messages (lib/ may not import components/).
import { isElectron, native } from './ipc';
import { fileStamp } from './files';
import { addPngText, type ExportScale } from './pngBytes';

export type { ExportTheme } from './accent';
export type { ExportScale } from './pngBytes';

/**
 * A detached canvas of w x h logical units at `scale` device pixels per unit, with the context scaled to units.  It is
 * marked data-kinetic-export="1" so the UI audit's canvas checks skip it.
 */
export function createExportCanvas(w: number, h: number, scale: ExportScale | 0.5): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.dataset.kineticExport = '1';
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas drawing is not available.');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return { canvas, ctx };
}

/** The canvas as a PNG Blob. */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be encoded'))), 'image/png');
  });
}

/** The canvas as PNG bytes with text chunks (Software=Kinetic and Creation Time, plus `meta`, such as Title). */
export async function canvasToPng(canvas: HTMLCanvasElement, meta: Record<string, string> = {}): Promise<Uint8Array> {
  const bytes = new Uint8Array(await (await canvasToPngBlob(canvas)).arrayBuffer());
  return addPngText(bytes, { 'Creation Time': new Date().toUTCString(), ...meta });
}

/** A Blob of PNG bytes (copied into a plain ArrayBuffer, which Blob accepts on every TypeScript lib). */
export function pngBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'image/png' });
}

/** Downloads a Blob in the browser. */
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Where a save went. `download` = the browser downloaded it (no path known). */
export type SaveResult = { kind: 'saved'; path: string; name: string } | { kind: 'download'; name: string };

/**
 * Saves PNG bytes.  Desktop app: the Save dialog, then the file is written; browser: a download.  Returns null when the
 * dialog was canceled.  Write errors reject.
 */
export async function savePng(bytes: Uint8Array, defaultName: string): Promise<SaveResult | null> {
  if (isElectron) {
    const path = await native.dialog.saveFile('Save PNG', defaultName, [{ name: 'PNG image', extensions: ['png'] }]);
    if (!path) return null;
    await native.fs.writeBinary(path, bytes);
    return { kind: 'saved', path, name: baseName(path) };
  }
  download(pngBlob(bytes), defaultName);
  return { kind: 'download', name: defaultName };
}

/**
 * Copies a PNG to the clipboard.  Call it straight from the click handler: in the browser the ClipboardItem is built
 * synchronously from the `make()` promise, because awaiting anything first loses the user activation.  Resolves false
 * when copying images is not available here (the caller says "Use Save PNG").
 */
export function copyPng(make: () => Promise<Blob>): Promise<boolean> {
  if (isElectron) {
    return make()
      .then(async (blob) => {
        await native.clipboard.writePng(new Uint8Array(await blob.arrayBuffer()));
        return true;
      })
      .catch(() => false);
  }
  try {
    const ClipItem = (window as unknown as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
    if (!ClipItem || !navigator.clipboard?.write) return Promise.resolve(false);
    const item = new ClipItem({ 'image/png': make() });
    return navigator.clipboard.write([item]).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

/** Most files saved one after another by a browser (each is a separate download). */
export const MAX_WEB_DOWNLOADS = 30;
const WEB_DOWNLOAD_GAP_MS = 300;

/**
 * Saves several PNGs.  Desktop app: pick a folder, then every file goes into a new subfolder
 * "<folderLabel> <date_time>" (never overwriting); browser: up to 30 downloads, 300 ms apart.  `where` is the
 * subfolder (null in a browser or when the folder dialog was canceled, which saves nothing).
 */
export async function saveManyPng(files: { name: string; bytes: Uint8Array }[], folderLabel: string): Promise<{ saved: number; skipped: number; where: string | null; canceled?: boolean }> {
  if (isElectron) {
    const root = await native.dialog.openFolder('Choose a folder for the images');
    if (!root) return { saved: 0, skipped: files.length, where: null, canceled: true };
    const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
    const label = folderLabel.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim() || 'Kinetic export';
    let where = joinPath(root, `${label} ${fileStamp()}`, sep);
    // never write into a folder that already exists
    for (let i = 2; await native.fs.exists(where); i++) where = joinPath(root, `${label} ${fileStamp()} (${i})`, sep);
    let saved = 0;
    for (const f of files) {
      await native.fs.writeBinary(joinPath(where, f.name, sep), f.bytes);
      saved++;
    }
    return { saved, skipped: files.length - saved, where };
  }
  const some = files.slice(0, MAX_WEB_DOWNLOADS);
  for (let i = 0; i < some.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, WEB_DOWNLOAD_GAP_MS));
    download(pngBlob(some[i].bytes), some[i].name);
  }
  return { saved: some.length, skipped: files.length - some.length, where: null };
}

function joinPath(dir: string, name: string, sep: string): string {
  return dir.replace(/[\\/]+$/, '') + sep + name;
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}
