// Saving / opening text files: Electron dialogs + fs when available, browser download / file picker otherwise.
import { isElectron, native } from './ipc';

export function browserDownload(filename: string, text: string, mime = 'text/plain') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Saves text to a file the user picks.  Desktop app: Save dialog; browser: download.
 * Returns the path written ('download' in a browser), or null when cancelled.
 */
export async function saveTextFile(
  defaultName: string,
  text: string,
  filters?: { name: string; extensions: string[] }[],
  mime = 'text/plain',
): Promise<string | null> {
  if (isElectron) {
    const path = await native.dialog.saveFile('Save file', defaultName, filters);
    if (!path) return null;
    await native.fs.writeText(path, text);
    return path;
  }
  browserDownload(defaultName, text, mime);
  return 'download';
}

/** Lets the user pick a text file and returns its contents (null when cancelled). */
export async function openTextFile(filters?: { name: string; extensions: string[] }[]): Promise<{ name: string; text: string } | null> {
  if (isElectron) {
    const path = await native.dialog.openFile('Open file', filters);
    if (!path) return null;
    return { name: path, text: await native.fs.readText(path) };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (filters?.length) input.accept = filters.flatMap((f) => f.extensions.map((e) => '.' + e)).join(',');
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      f.text().then((text) => resolve({ name: f.name, text }), () => resolve(null));
    };
    input.click();
  });
}

/** Downloads bytes as a file (browser). */
export function browserDownloadBytes(filename: string, bytes: Uint8Array, mime = 'application/octet-stream') {
  // a copy into a plain ArrayBuffer, so a view of a larger or shared buffer downloads only its own bytes
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Saves bytes to a file the user picks (a .wpilog export, for example).  Desktop app: Save dialog; browser: download.
 * Returns the path written ('download' in a browser), or null when cancelled.
 */
export async function saveBinaryFile(
  defaultName: string,
  bytes: Uint8Array,
  filters?: { name: string; extensions: string[] }[],
  mime = 'application/octet-stream',
): Promise<string | null> {
  if (isElectron) {
    const path = await native.dialog.saveFile('Save file', defaultName, filters);
    if (!path) return null;
    await native.fs.writeBinary(path, bytes);
    return path;
  }
  browserDownloadBytes(defaultName, bytes, mime);
  return 'download';
}

/**
 * Lets the user pick a file and returns its bytes (null when cancelled).  `name` is the path in the desktop app and the
 * file name in a browser.  The desktop app reads at most 32 MB this way (fs.readBinary).
 */
export async function openBinaryFile(filters?: { name: string; extensions: string[] }[]): Promise<{ name: string; bytes: Uint8Array } | null> {
  if (isElectron) {
    const path = await native.dialog.openFile('Open file', filters);
    if (!path) return null;
    return { name: path, bytes: await native.fs.readBinary(path) };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (filters?.length) input.accept = filters.flatMap((f) => f.extensions.map((e) => '.' + e)).join(',');
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      f.arrayBuffer().then((buf) => resolve({ name: f.name, bytes: new Uint8Array(buf) }), () => resolve(null));
    };
    input.click();
  });
}

/** "2026-11-30_14-03-22" for file names. */
export function fileStamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
