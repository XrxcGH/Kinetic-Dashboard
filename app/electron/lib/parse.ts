// Pure parsers for git / adb output (unit-tested in tests/mainHelpers.test.mjs).
import type { AdbDevice, JdkInfo } from '../../shared/ipc';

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
    const model = /model:(\S+)/.exec(rest)?.[1]?.replace(/_/g, ' ');
    const wifi = /:\d+$/.test(serial) || serial.includes('._adb-tls-connect.');
    out.push({ serial, state, model, transport: wifi ? 'wifi' : 'usb' });
  }
  return out;
}


/** Lower = better.  Vendor JDKs before the IDE's bundled runtime (Android Studio's JBR is broken on some machines). */
const SOURCE_RANK: Record<string, number> = {
  Adoptium: 0, Microsoft: 0, Zulu: 1, Oracle: 1, Corretto: 1, System: 1, JAVA_HOME: 2, PATH: 2, 'Gradle toolchain': 3, 'Android Studio': 4,
};
const majorRank = (m: number) => (m === 17 ? 0 : m === 21 ? 1 : m > 21 ? 2 + (m - 21) : 50 - m);

export function sortJdks(list: JdkInfo[]): JdkInfo[] {
  return [...list].sort(
    (a, b) => majorRank(a.major) - majorRank(b.major) || (SOURCE_RANK[a.source] ?? 3) - (SOURCE_RANK[b.source] ?? 3) || b.version.localeCompare(a.version, undefined, { numeric: true }),
  );
}

