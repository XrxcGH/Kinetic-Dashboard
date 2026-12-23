/**
 * Shot heat map (item 11 S27, PRACTICE-MATCH-SPEC T25): shots binned by where the robot stood, and the field ops that
 * draw them on the Autos & Field view. Makes and misses are distinct shapes (a filled circle and a cross) and every cell
 * carries its count as text, so the map never relies on color alone.
 *
 * Positions come from the shot's `pose` in its `frame` and are binned in the pedro (drawing) frame, so shots stored in
 * either frame land in the same cells. `heatOps` returns `FieldOp`s in the pedro frame: draw them through `drawOp` with
 * frame 'pedro' (or undefined). Results resolve like `makeRates` (the pack's vocabulary, then the generic one).
 *
 * Pure and node-importable (node --test): type-only imports from @shared, runtime imports with the .ts extension.
 */
import type { FieldOp } from '@shared/protocol';
import type { SeasonPack } from '@shared/season';
import { resultsFor } from '../../shared/season.ts';
import { framePointToPedro, type FieldFrame } from '../field/routePlan.ts';
import { resolveResult, type StatShot } from './shotStats.ts';

/** The fields a shot needs for the heat map (a subset of the shot log's record). */
export interface HeatShot extends StatShot {
  /** [x, y, headingDeg] in `frame`, from the main pose topic when the shot was recorded. */
  pose?: readonly number[] | null;
  /** The pose's frame; absent = pedro. */
  frame?: FieldFrame;
}

export interface HeatCell {
  /** Column (along pedro x) and row (along pedro y), from 0. */
  col: number;
  row: number;
  /** The cell's min corner and center (in, pedro frame). */
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  /** Shots with a known result. */
  n: number;
  makes: number;
  misses: number;
  /** makes ÷ n. */
  rate: number;
  /** Makes from outside the launch area (`legal === false`); still counted as makes. */
  penalized: number;
  /** "3 of 5". */
  label: string;
}

export interface HeatMap {
  /** Cell side (in). */
  cellIn: number;
  /** Field side (in). */
  fieldIn: number;
  /** Cells that have shots, by row then column. */
  cells: HeatCell[];
  /** Shots with a known result placed on the map. */
  placed: number;
  /** Shots with a known result and no pose. */
  noPose: number;
  /** Shots with a known result whose pose is off the field. */
  offField: number;
  /** Shots with no result yet. */
  unrated: number;
  /** Shots whose result id is in neither vocabulary. */
  unknown: number;
}

export interface HeatOptions {
  /** Cell side (in). Default 12 (half a tile). */
  cellIn?: number;
  /** Field side (in). Default 144. */
  fieldIn?: number;
  /** The active pack (its `results`), or null for the generic vocabulary. */
  pack?: SeasonPack | null;
}

export const DEFAULT_HEAT_CELL_IN = 12;
export const DEFAULT_HEAT_FIELD_IN = 144;
/** Theme tokens for the make and miss shapes (graphics with at least 3:1 on the field tile in both themes). */
export const HEAT_MAKE_COLOR = '--go';
export const HEAT_MISS_COLOR = '--stop';

const trim = (n: number) => Number(n.toFixed(6));

export function heatBins(shots: readonly HeatShot[], opts: HeatOptions = {}): HeatMap {
  const fieldIn = opts.fieldIn && opts.fieldIn > 0 ? opts.fieldIn : DEFAULT_HEAT_FIELD_IN;
  const asked = opts.cellIn && opts.cellIn > 0 ? opts.cellIn : DEFAULT_HEAT_CELL_IN;
  const cellIn = Math.min(asked, fieldIn);
  const per = Math.ceil(fieldIn / cellIn - 1e-9);
  const results = resultsFor(opts.pack ?? null);
  const cells = new Map<number, HeatCell>();
  let placed = 0;
  let noPose = 0;
  let offField = 0;
  let unrated = 0;
  let unknown = 0;

  for (const s of shots) {
    if (!s.result) {
      unrated++;
      continue;
    }
    const res = resolveResult(s.result, results);
    if (!res) {
      unknown++;
      continue;
    }
    const p = s.pose;
    if (!p || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      noPose++;
      continue;
    }
    const [x, y] = framePointToPedro(s.frame, fieldIn, p[0], p[1]);
    const eps = 1e-6;
    if (x < -eps || y < -eps || x > fieldIn + eps || y > fieldIn + eps) {
      offField++;
      continue;
    }
    // a pose on the far wall belongs to the last cell
    const col = Math.min(per - 1, Math.max(0, Math.floor(x / cellIn + 1e-9)));
    const row = Math.min(per - 1, Math.max(0, Math.floor(y / cellIn + 1e-9)));
    const key = row * per + col;
    let c = cells.get(key);
    if (!c) {
      const x0 = trim(col * cellIn);
      const y0 = trim(row * cellIn);
      const x1 = Math.min(fieldIn, x0 + cellIn);
      const y1 = Math.min(fieldIn, y0 + cellIn);
      c = { col, row, x0, y0, cx: trim((x0 + x1) / 2), cy: trim((y0 + y1) / 2), n: 0, makes: 0, misses: 0, rate: 0, penalized: 0, label: '' };
      cells.set(key, c);
    }
    c.n++;
    if (res.vocab.hit) {
      c.makes++;
      if (s.legal === false) c.penalized++;
    } else c.misses++;
    placed++;
  }

  const out = [...cells.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => ({ ...c, rate: c.makes / c.n, label: `${c.makes} of ${c.n}` }));
  return { cellIn, fieldIn, cells: out, placed, noPose, offField, unrated, unknown };
}

/**
 * The field ops of a heat map, in the pedro frame. Each cell with shots gets a filled circle (makes) and a cross
 * (misses), side by side, each drawn only when its count is above zero, and a text op with "makes/shots" ("3/5") at the
 * cell center, which the field view's label placer moves clear of the shapes.
 */
export function heatOps(map: HeatMap): FieldOp[] {
  const ops: FieldOp[] = [];
  const r = trim(map.cellIn * 0.16);
  const dx = trim(map.cellIn * 0.22);
  for (const c of map.cells) {
    if (c.makes > 0) ops.push({ op: 'circle', x: trim(c.cx - dx), y: c.cy, r, color: HEAT_MAKE_COLOR, fill: HEAT_MAKE_COLOR, width: 1.5 });
    if (c.misses > 0) {
      const x = trim(c.cx + dx);
      ops.push(
        { op: 'line', pts: [trim(x - r), trim(c.cy - r), trim(x + r), trim(c.cy + r)], color: HEAT_MISS_COLOR, width: 2.5 },
        { op: 'line', pts: [trim(x - r), trim(c.cy + r), trim(x + r), trim(c.cy - r)], color: HEAT_MISS_COLOR, width: 2.5 },
      );
    }
    ops.push({ op: 'text', x: c.cx, y: c.cy, text: `${c.makes}/${c.n}`, size: 11 });
  }
  return ops;
}
