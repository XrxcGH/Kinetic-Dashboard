// Pure parsers for git / adb output (unit-tested in tests/mainHelpers.test.mjs; parseLsLong in tests/diag/adbLs.test.mjs).
import type { AdbDevice, JdkInfo } from '../../shared/ipc';
import { adbModelName } from './usbForwards.ts';

/** Parses `git status --porcelain=v1 -b -z`. */
export function parseStatus(z: string): { branch: string; ahead: number; behind: number; upstream: string | null; files: string[] } {
  const parts = z.split('\0').filter((p) => p.length);
  let branch = '';
  let ahead = 0;
  let behind = 0;
  let upstream: string | null = null;
  const files: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.startsWith('## ')) {
      const head = p.slice(3);
      const m = /^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(head);
      if (m) {
        branch = m[1] === 'HEAD (no branch)' ? '(detached)' : m[1];
        upstream = m[2] ?? null;
        const a = /ahead (\d+)/.exec(m[3] ?? '');
        const b = /behind (\d+)/.exec(m[3] ?? '');
        ahead = a ? +a[1] : 0;
        behind = b ? +b[1] : 0;
      }
      continue;
    }
    const xy = p.slice(0, 2);
    files.push(p.slice(3));
    if (xy[0] === 'R' || xy[0] === 'C') i++; // the original path follows a rename / copy
  }
  return { branch, ahead, behind, upstream, files };
}

/** Parses `adb devices -l`. */
export function parseDevices(text: string): AdbDevice[] {
  const out: AdbDevice[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('List of devices') || line.startsWith('*')) continue;
    const m = /^(\S+)\s+(\S+)(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, serial, state, rest] = m;
    // adb spells the version with underscores too: Control_Hub_v1_0 is 'Control Hub v1.0', not 'Control Hub v1 0'.
    const raw = /model:(\S+)/.exec(rest)?.[1];
    const model = raw ? adbModelName(raw) : undefined;
    const wifi = /:\d+$/.test(serial) || serial.includes('._adb-tls-connect.');
    out.push({ serial, state, model, transport: wifi ? 'wifi' : 'usb' });
  }
  return out;
}

/** One regular file from `ls -l` on a device (see {@link parseLsLong}). */
export interface LsEntry {
  /** Full device path: the listed folder joined with the name (or the name itself when it is already absolute). */
  path: string;
  /** The file name as `ls` printed it (may contain spaces). */
  name: string;
  /** Size in bytes. */
  size: number;
  /** Modification time, epoch milliseconds (device clock, read as laptop local time unless `ls` printed an offset). */
  modified: number;
}

const LS_MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

// Size, then one of three date forms, then one space and the name:
//   toybox/toolbox   2024-01-15 10:30   (optionally :ss, .fraction, and a +hhmm offset from --full-time)
//   recent, no year  Jan 15 10:30
//   older, no time   Jan 15  2023
// The lazy prefix makes the first size-and-date in the line win, so a date inside a file name is never mistaken for it.
const LS_LINE = new RegExp(
  '^([-dlcbpsD?])\\S*\\s+(?:.*?\\s)?(\\d+)\\s+' +
    '(?:(\\d{4})-(\\d{1,2})-(\\d{1,2})\\s+(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?(?:\\s+([+-])(\\d{2}):?(\\d{2}))?' +
    '|([A-Za-z]{3})\\s+(\\d{1,2})\\s+(?:(\\d{1,2}):(\\d{2})|(\\d{4})))' +
    ' (.+)$',
);

/**
 * Parses `ls -l` output from an Android device (toybox, older toolbox, or busybox-style dates) into the regular files
 * it lists.  Tolerant: `total` lines, error lines, directories, symlinks, and device files are skipped, and so is a
 * line whose date does not parse.  `dir` is the folder that was listed (used to build `path`); a folder header in the
 * text (`/sdcard/FIRST:`, printed when several folders are listed) replaces it for the lines that follow.  `now` resolves dates printed without a year: the
 * current year, or the previous one when that would put the file more than a day in the future.
 */
export function parseLsLong(text: string, opts: { dir?: string; now?: Date | number } = {}): LsEntry[] {
  const now = opts.now instanceof Date ? opts.now : new Date(opts.now ?? Date.now());
  let dir = opts.dir ?? '';
  const out: LsEntry[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r+$/, '');
    if (!line.trim()) continue;
    const header = /^(\/.*):$/.exec(line);
    if (header) {
      dir = header[1];
      continue;
    }
    const m = LS_LINE.exec(line);
    if (!m || m[1] !== '-') continue; // only regular files
    const size = Number(m[2]);
    const name = m[17];
    if (!Number.isSafeInteger(size) || !name.trim()) continue;
    let modified: number;
    if (m[3] !== undefined) {
      const [y, mo, d, h, mi, s] = [m[3], m[4], m[5], m[6], m[7], m[8] ?? '0'].map(Number);
      if (!validDate(y, mo - 1, d, h, mi, s)) continue;
      if (m[9] !== undefined) {
        const offsetMin = (m[9] === '-' ? -1 : 1) * (Number(m[10]) * 60 + Number(m[11]));
        modified = Date.UTC(y, mo - 1, d, h, mi, s) - offsetMin * 60_000;
      } else {
        modified = new Date(y, mo - 1, d, h, mi, s).getTime();
      }
    } else {
      const mo = LS_MONTHS[m[12].toLowerCase()];
      const d = Number(m[13]);
      if (mo === undefined) continue;
      if (m[16] !== undefined) {
        const y = Number(m[16]);
        if (!validDate(y, mo, d, 0, 0, 0)) continue;
        modified = new Date(y, mo, d).getTime();
      } else {
        const h = Number(m[14]);
        const mi = Number(m[15]);
        let y = now.getFullYear();
        // Feb 29 without a year: fall back to the most recent leap year at or before now.
        while (!validDate(y, mo, d, h, mi, 0) && y > now.getFullYear() - 8) y--;
        if (!validDate(y, mo, d, h, mi, 0)) continue;
        modified = new Date(y, mo, d, h, mi).getTime();
        if (modified > now.getTime() + 86_400_000) {
          let py = y - 1;
          while (!validDate(py, mo, d, h, mi, 0) && py > y - 9) py--;
          if (validDate(py, mo, d, h, mi, 0)) modified = new Date(py, mo, d, h, mi).getTime();
        }
      }
    }
    const path = name.startsWith('/') ? name : dir ? `${dir.replace(/\/+$/, '')}/${name}` : name;
    out.push({ path, name, size, modified });
  }
  return out;
}

function validDate(y: number, mo: number, d: number, h: number, mi: number, s: number): boolean {
  if (mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return false;
  const t = new Date(y, mo, d, h, mi, s);
  return t.getFullYear() === y && t.getMonth() === mo && t.getDate() === d;
}

/** Lower = better.  Vendor JDKs before the IDE's bundled runtime (Android Studio's JBR is broken on some machines). */
const SOURCE_RANK: Record<string, number> = {
  Adoptium: 0, Microsoft: 0, Zulu: 1, Oracle: 1, Corretto: 1, System: 1, Homebrew: 1, JAVA_HOME: 2, PATH: 2, 'Gradle toolchain': 3, 'Android Studio': 4,
};
const majorRank = (m: number) => (m === 17 ? 0 : m === 21 ? 1 : m > 21 ? 2 + (m - 21) : 50 - m);

export function sortJdks(list: JdkInfo[]): JdkInfo[] {
  return [...list].sort(
    (a, b) => majorRank(a.major) - majorRank(b.major) || (SOURCE_RANK[a.source] ?? 3) - (SOURCE_RANK[b.source] ?? 3) || b.version.localeCompare(a.version, undefined, { numeric: true }),
  );
}

