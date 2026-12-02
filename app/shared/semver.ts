/**
 * Small, dependency-free version helpers shared by the main process (updater) and the renderer (update prompt,
 * robot-library compatibility notice).  Versions are "MAJOR.MINOR.PATCH" with an optional "-prerelease" part, the
 * form app/package.json and the robot library's KineticCore.VERSION use.
 */

/** "kinetic-robot/1.2.0" (HelloMsg.server) or "v1.2.0" or "1.2.0" -> "1.2.0"; null when no version is found. */
export function extractVersion(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?/.exec(text);
  return m ? m[0] : null;
}

/** True for "1.2.3" and "1.2.3-beta.1" (what `npm run version:set` accepts). */
export function isVersion(text: string): boolean {
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(text);
}

/**
 * Compares two versions: negative when a < b, 0 when equal, positive when a > b.  A release is newer than any of its
 * prereleases (1.2.0 > 1.2.0-beta.1); prerelease identifiers compare numerically when both are numbers.  Text that
 * holds no version compares as 0.0.0.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  if (!pa.pre.length && !pb.pre.length) return 0;
  if (!pa.pre.length) return 1;
  if (!pb.pre.length) return -1;
  const n = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < n; i++) {
    const x = pa.pre[i];
    const y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx - ny;
    } else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function parse(v: string): { nums: number[]; pre: string[] } {
  const s = extractVersion(v) ?? '0.0.0';
  const [core, ...rest] = s.split('-');
  const nums = core.split('.').map((n) => Number(n) || 0);
  const pre = rest.length ? rest.join('-').split('.') : [];
  return { nums, pre };
}
