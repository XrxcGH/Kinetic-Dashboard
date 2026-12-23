// Atomic file writes and binary-data checks for the main process (fs.writeBinary, clipboard.writePng, autos.write,
// controls.write).  Node-only (no electron import), so `node --test` can load it.
import fsp from 'node:fs/promises';
import path from 'node:path';

/** Largest binary file or clipboard image the renderer may hand to the main process (64 MB). */
export const MAX_BINARY_BYTES = 64 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Writes `data` to `file` through a temporary file in the same folder, then renames it over `file`, so a reader never
 * sees half a file and a failed write leaves no partial file behind.  Creates the folder first.  The data is flushed
 * to the disk before the rename, so a power loss cannot leave the new name on an empty file.  `mode`: the file's
 * permissions (macOS and Linux).
 */
export async function writeAtomic(file: string, data: string | Uint8Array, mode?: number): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    if (typeof data === 'string') await fsp.writeFile(tmp, data, { encoding: 'utf8', flush: true });
    else await fsp.writeFile(tmp, data, { flush: true });
    if (mode != null) await fsp.chmod(tmp, mode).catch(() => undefined);
    await renameRetrying(tmp, file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/**
 * writeAtomic over a file the user may have set up themselves: its permissions stay, and a read-only file is refused
 * (a rename would replace it).  `file` must not be a symbolic link, which a rename would turn into a plain file.
 */
export async function replaceFile(file: string, data: string | Uint8Array): Promise<void> {
  const st = await fsp.stat(file).catch(() => null);
  if (st) {
    await fsp.access(file, fsp.constants.W_OK).catch(() => {
      throw new Error(`${path.basename(file)} is read-only, so it was not saved. Allow changes to the file, then save again.`);
    });
  }
  await writeAtomic(file, data, st?.mode);
}

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);

/**
 * On Windows a rename over a file fails while another program briefly holds it (an IDE indexing, antivirus, or a
 * OneDrive or Dropbox sync): try again 3 times, 100 ms apart, then say so in plain words.
 */
export async function renameRetrying(tmp: string, file: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      if (!LOCKED.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
      if (attempt >= 3) throw new Error(`${path.basename(file)} could not be replaced: another program has it open, or it is read-only. Close it and try again.`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/** An absolute path from the renderer (string, no NUL), normalized; the same rule as absPath in electron/ipc/util.ts. */
export function absolutePath(v: unknown, what = 'path'): string {
  if (typeof v !== 'string') throw new Error(`${what} must be a string`);
  if (!v || v.includes('\0')) throw new Error(`${what} is empty or invalid`);
  if (!path.isAbsolute(v)) throw new Error(`${what} must be an absolute path: ${v}`);
  return path.normalize(v);
}

/** fs.writeBinary: an absolute path and binaryData(), written atomically (the folder is created). */
export async function writeBinaryFile(pathArg: unknown, data: unknown): Promise<void> {
  const file = absolutePath(pathArg);
  await writeAtomic(file, binaryData(data));
}

/** Binary data from the renderer: a Uint8Array (a Buffer is one), at most MAX_BINARY_BYTES. */
export function binaryData(v: unknown, what = 'data'): Uint8Array {
  if (!(v instanceof Uint8Array)) throw new Error(`${what} must be a Uint8Array`);
  if (v.byteLength > MAX_BINARY_BYTES) throw new Error(`${what} is larger than 64 MB`);
  return v;
}

/** True when the bytes start with the PNG signature. */
export function isPng(bytes: Uint8Array): boolean {
  return bytes.byteLength > PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/** binaryData() that must also be a PNG image. */
export function pngData(v: unknown, what = 'data'): Uint8Array {
  const bytes = binaryData(v, what);
  if (!isPng(bytes)) throw new Error(`${what} is not a PNG image`);
  return bytes;
}
