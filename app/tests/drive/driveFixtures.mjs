// Readers for the simulator's known-truth Drive Tuning fixtures (tests/fixtures/drive/drive-*.json, plan item 7 S9) and
// the synthetic project folders next to them. Shared by fixtures.test.mjs and projects-parity.test.mjs; not a test file.
// Each fixture holds the plant's true values (`truth`), the sample table as the robot sent it (`columns`, `rows`, null for
// a missing reading), and the `testResult` (`result`). Columns: t, phase, the test's own (trial, pass, seg, ...), p0..p3
// (powers, port order fl, fr, bl, br; tank: left, left, right, right), vbatt, x, y, h (localizer pose), vx, vy, w
// (robot-frame velocity), pos0..3 and vel0..3 (wheel ticks and ticks/s), gx, gy, gz (IMU rad/s), pod0.. and podv0..
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DRIVE_FIXTURES = fileURLToPath(new URL('../fixtures/drive/', import.meta.url));
export const DRIVE_PROJECTS = join(DRIVE_FIXTURES, 'projects');
export const SIM_FAKES = fileURLToPath(new URL('../../../robot/sim/test/com/kinetic/sim/fakes/', import.meta.url));

/** The fixture index (drive-index.json). */
export function driveIndex() {
  return JSON.parse(readFileSync(join(DRIVE_FIXTURES, 'drive-index.json'), 'utf8'));
}

/** One fixture by file name (with or without `.json`), with column helpers. */
export function loadDriveFixture(name) {
  const file = name.endsWith('.json') ? name : `${name}.json`;
  const f = JSON.parse(readFileSync(join(DRIVE_FIXTURES, file), 'utf8'));
  const at = new Map(f.columns.map((c, i) => [c, i]));
  /** True when the table has this column. */
  const has = (c) => at.has(c);
  /** One column over the given rows (default all), null as NaN. */
  const col = (c, rows = f.rows) => {
    const i = at.get(c);
    if (i === undefined) throw new Error(`${file} has no column ${c}`);
    return rows.map((r) => (r[i] === null ? NaN : r[i]));
  };
  /** The rows where `pred(row value of column c)` holds. */
  const where = (c, pred) => {
    const i = at.get(c);
    if (i === undefined) throw new Error(`${file} has no column ${c}`);
    return f.rows.filter((r) => pred(r[i]));
  };
  /** Columns named prefix0, prefix1, ... that exist. */
  const indexed = (prefix) => f.columns.filter((c) => new RegExp(`^${prefix}\\d+$`).test(c));
  return { ...f, file, has, col, where, indexed };
}

/** Every file under a folder, recursively. */
export function walkFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

/** Forward-slash path of `p` relative to `root`. */
export function relPath(root, p) {
  return relative(root, p).split('\\').join('/');
}

/** abs(actual − expected) / abs(expected). */
export function relErr(actual, expected) {
  return Math.abs(actual - expected) / Math.abs(expected);
}
