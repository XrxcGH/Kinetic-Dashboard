// File path helpers for Windows and POSIX paths (the renderer has no node:path).  Pure functions with no imports, so
// node-tested modules (autobuilder/ioCore.ts) can use them too.

/** Joins a folder and a relative path with the folder's separator style. */
export function joinPath(dir: string, rel: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.replace(/[\\/]+$/, '') + sep + rel.split(/[\\/]+/).join(sep);
}

/** The folder part of a path ("C:\a\b.md" -> "C:\a").  A path with no separator after index 0 comes back unchanged. */
export function dirName(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i > 0 ? p.slice(0, i) : p;
}

/** The last part of a path ("C:\a\b.md" -> "b.md"). */
export function baseName(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return p.slice(i + 1);
}

/** The same file, ignoring separator style and letter case (Windows paths). */
export function sameFile(a: string, b: string): boolean {
  return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}
