// Export actions and every export toast.  lib/pngExport.ts only returns results (a save result, null when canceled,
// a boolean, or counts); this file turns them into messages through notify (components/toast.tsx).  Canceling a save
// dialog shows nothing.
import { ipcErrorText, native } from '../../lib/ipc';
import { fitScale, MAX_EXPORT_PIXELS, type ExportScale } from '../../lib/pngBytes';
import { canvasToPng, canvasToPngBlob, copyPng, saveManyPng, savePng, type SaveResult } from '../../lib/pngExport';
import { plural } from '../../lib/text';
import { notify } from '../toast';
import type { SheetAdapter, StoredExportOptions } from './types';

const MEGAPIXELS = Math.round(MAX_EXPORT_PIXELS / 1_000_000);

/** The scale to export at: the chosen one, lowered when the sheet would pass MAX_EXPORT_PIXELS. */
export function exportScaleFor<O>(adapter: SheetAdapter<O>, opts: O, scale: ExportScale): ExportScale {
  const size = adapter.size?.(opts);
  return size ? fitScale(size.w, size.h, scale) : scale;
}

/** The note shown after an export that used a lower scale than the chosen one (nothing otherwise). */
function noteScale(chosen: ExportScale, used: ExportScale): void {
  if (used < chosen) notify(`Exported at ${used}× to stay under ${MEGAPIXELS} megapixels.`, 'info');
}

/** PNG metadata of a sheet: its title is the file name without the extension. */
function pngMeta(fileName: string): Record<string, string> {
  return { Title: fileName.replace(/\.png$/i, '') };
}

/** "Saved <file>" with "Show in folder" (desktop app) or "Downloaded <file>" (browser); nothing when canceled. */
export function reportSave(result: SaveResult | null): void {
  if (!result) return;
  if (result.kind === 'saved') {
    const path = result.path;
    notify(`Saved ${result.name}`, 'ok', {
      action: {
        label: 'Show in folder',
        onClick: () => void native.shell.showItemInFolder(path).catch(() => {}),
      },
    });
  } else {
    notify(`Downloaded ${result.name}`, 'ok');
  }
}

/**
 * Draws the sheet with the saved options and saves it (Save dialog or download).  Resolves true when the image was
 * saved or downloaded, false when the Save dialog was canceled (nothing is said) or saving failed (an error toast).
 */
export async function exportSave<O>(adapter: SheetAdapter<O>, stored: StoredExportOptions<O>): Promise<boolean> {
  const name = adapter.fileName(stored.opts);
  try {
    const scale = exportScaleFor(adapter, stored.opts, stored.scale);
    const canvas = await adapter.render(stored.opts, stored.theme, scale);
    const bytes = await canvasToPng(canvas, pngMeta(name));
    const result = await savePng(bytes, name);
    if (!result) return false;
    reportSave(result);
    noteScale(stored.scale, scale);
    return true;
  } catch (e) {
    notify(`Could not save ${name}: ${ipcErrorText(e)}`, 'err');
    return false;
  }
}

const COPY_UNAVAILABLE = 'Copy is not available here. Use Save PNG.';

/**
 * Copies the sheet to the clipboard.  Call it straight from the click handler: the browser's ClipboardItem must be
 * built before anything is awaited, so the drawing runs inside the promise it is given.
 */
export function exportCopy<O>(adapter: SheetAdapter<O>, stored: StoredExportOptions<O>): Promise<void> {
  const scale = exportScaleFor(adapter, stored.opts, stored.scale);
  const make = async () => canvasToPngBlob(await adapter.render(stored.opts, stored.theme, scale));
  return copyPng(make).then((ok) => {
    if (ok) {
      notify('Copied the image to the clipboard.', 'ok');
      noteScale(stored.scale, scale);
    } else notify(COPY_UNAVAILABLE, 'warn');
  });
}

/**
 * Saves several sheets at once (Export all): one subfolder in the desktop app, up to 30 downloads in a browser.
 * Nothing is said when the folder dialog was canceled.  With `chosenScale`, one note follows when any file (from
 * renderPng) was drawn at a lower scale.
 */
export async function exportSaveMany(files: { name: string; bytes: Uint8Array; scale?: ExportScale }[], folderLabel: string, chosenScale?: ExportScale): Promise<void> {
  try {
    const r = await saveManyPng(files, folderLabel);
    if (r.canceled) return;
    if (chosenScale) noteScale(chosenScale, Math.min(chosenScale, ...files.map((f) => f.scale ?? chosenScale)) as ExportScale);
    const n = (k: number) => plural(k, 'image');
    if (r.where) {
      const where = r.where;
      notify(`Saved ${n(r.saved)}`, 'ok', { action: { label: 'Open folder', onClick: () => void native.shell.openPath(where).catch(() => {}) } });
    } else if (r.skipped > 0) {
      notify(`Downloaded ${r.saved} of ${n(r.saved + r.skipped)}. Use the desktop app to save them all.`, 'warn');
    } else {
      notify(`Downloaded ${n(r.saved)}`, 'ok');
    }
  } catch (e) {
    notify(`Could not save the images: ${ipcErrorText(e)}`, 'err');
  }
}

/**
 * PNG bytes of one sheet with its metadata (for exportSaveMany).  `scale` is the scale used, which may be lower than
 * the chosen one (fitScale); the caller says so once for the whole batch.
 */
export async function renderPng<O>(adapter: SheetAdapter<O>, stored: StoredExportOptions<O>): Promise<{ name: string; bytes: Uint8Array; scale: ExportScale }> {
  const name = adapter.fileName(stored.opts);
  const scale = exportScaleFor(adapter, stored.opts, stored.scale);
  const canvas = await adapter.render(stored.opts, stored.theme, scale);
  return { name, bytes: await canvasToPng(canvas, pngMeta(name)), scale };
}
