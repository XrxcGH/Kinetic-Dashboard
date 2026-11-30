// Pure helpers for "download the code that is on the robot": folder naming and zip layout normalization.
import type { BuildInfo } from '../../shared/protocol';

/** robot-code-<branch>-<shortcommit>-<yyyymmdd-hhmm> (build time, else now). */
export function robotCodeFolderName(build: BuildInfo | null | undefined, now = new Date()): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown';
  const branch = clean(build?.branch ?? 'unknown');
  const commit = clean((build?.commit ?? 'unknown').slice(0, 7));
  let d = now;
  if (build?.time) {
    const t = new Date(build.time);
    if (!Number.isNaN(t.getTime())) d = t;
  }
  const p = (n: number) => String(n).padStart(2, '0');
  const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  return `robot-code-${branch}-${commit}${build?.dirty ? '-dirty' : ''}-${ts}`;
}

/**
 * Maps a path inside the robot's source.zip to a path in a project folder.  The zip holds TeamCode/src/main
 * (+ build.json), stored either with the TeamCode/ prefix, from src/main/, or from inside main/ (java/, res/...).
 */
export function projectPathForZipEntry(entry: string, allEntries: string[]): string {
  const hasTeamCode = allEntries.some((e) => e.startsWith('TeamCode/'));
  if (hasTeamCode || entry.startsWith('TeamCode/')) return entry;
  const isRootMeta = !entry.includes('/') && !/\.(java|kt|xml)$/i.test(entry);
  if (isRootMeta) return entry; // build.json, README...
  if (entry.startsWith('src/main/')) return `TeamCode/${entry}`;
  if (/^(java|res|assets|AndroidManifest\.xml)(\/|$)/.test(entry)) return `TeamCode/src/main/${entry}`;
  if (entry.startsWith('main/')) return `TeamCode/src/${entry}`;
  return entry;
}
