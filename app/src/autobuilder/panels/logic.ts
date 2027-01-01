// Pure helpers behind the Auto Builder panels (inspector, command tree, project settings, keep-out list).  No React and
// no DOM, so node --test can import this file directly (type-only imports from @shared, runtime imports with the .ts
// extension).
//
// Implementation choices (documented here, used only by the editor):
//  - Number fields accept a value only when it parses and lies inside [min, max] (or above an exclusive minimum); until
//    then the field shows a message and the document keeps its last valid value.
//  - Keyboard reorder in the command tree: Alt+Up / Alt+Down move a step within its group and out of the group at its
//    ends; Alt+Right moves it into the group just above it (at the end); Alt+Left moves it out of its group (after it).
//  - Changing a keep-out's shape type keeps its center and size: rect <-> circle use the larger half side as the radius,
//    and a circle becomes an octagon when it turns into a polygon.
//  - Mirrored keep-outs (mirrorOf) follow their original's shape (flipped), margin, AUTO-only flag, and enabled flag;
//    their name, id, and alliance scope stay their own.
import type {
  AllianceFlip, AllianceScope, AutoFrame, KCommandNode, KConstraints, KKeepOut, KKeepOutShape, KPoint, KProject, KRobotConfig,
} from '@shared/protocol';
import { define } from '../modelParse.ts';
import { convertPoint, convertRotation, fromPedro } from '../math/frames.ts';
import { wrapDeg } from '../math/trajectory.ts';
import { flipShape } from '../canvas/geometry.ts';
import { CONSTRAINT_PRESET_TABLE, motorWheelSpeedIn, round3, type ConstraintPresetId } from '../model.ts';
import { isGroupNode, nodeAtPath, resolveMove, type GroupNode, type NodePath } from '../commandTree.ts';
import { decimalPoint, fixed } from '../../lib/num.ts';

// ------------------------------------------------------------------------------------------------ numbers

export interface NumberRule {
  min?: number;
  max?: number;
  /** min is exclusive (the value must be greater than min). */
  minExclusive?: boolean;
  /** Empty text means "none" (null). */
  optional?: boolean;
  /** Whole numbers only. */
  integer?: boolean;
}

export type NumberParse = { ok: true; value: number | null } | { ok: false; error: string };

const trimNum = (n: number) => {
  const s = String(Number(n.toFixed(6)));
  return s === '-0' ? '0' : s;
};

/** The message for a number outside the rule (sentence case, no trailing period). */
export function rangeMessage(rule: NumberRule): string {
  const lo = rule.min;
  const hi = rule.max;
  const kind = rule.integer ? 'a whole number' : 'a number';
  if (lo !== undefined && hi !== undefined) return rule.minExclusive ? `Enter ${kind} greater than ${trimNum(lo)} and at most ${trimNum(hi)}` : `Enter ${kind} from ${trimNum(lo)} to ${trimNum(hi)}`;
  if (lo !== undefined) return rule.minExclusive ? `Enter ${kind} greater than ${trimNum(lo)}` : `Enter ${kind} of at least ${trimNum(lo)}`;
  if (hi !== undefined) return `Enter ${kind} of at most ${trimNum(hi)}`;
  return `Enter ${kind}`;
}

// Other units a number field accepts, converted to its own unit: metric for lengths, speeds, and mass, radians for
// angles.  Keys are lower case without spaces, with "²" and "^2" written as "2".
const IN_PER = { in: 1, '"': 1, inch: 1, inches: 1, mm: 1 / 25.4, cm: 1 / 2.54, m: 1 / 0.0254, ft: 12, "'": 12 };
const DEG_PER_RAD = 180 / Math.PI;
const per = (table: Record<string, number>, suffix: string) =>
  Object.fromEntries(Object.entries(table).filter(([k]) => /^[a-z]/.test(k)).map(([k, f]) => [`${k}${suffix}`, f]));
const UNIT_CONVERSIONS: Record<string, Record<string, number>> = {
  in: IN_PER,
  'in/s': per(IN_PER, '/s'),
  'in/s²': per(IN_PER, '/s2'),
  '°': { '°': 1, deg: 1, rad: DEG_PER_RAD },
  '°/s': { '°/s': 1, 'deg/s': 1, 'rad/s': DEG_PER_RAD },
  '°/s²': { '°/s2': 1, 'deg/s2': 1, 'rad/s2': DEG_PER_RAD },
  lb: { lb: 1, lbs: 1, kg: 2.2046226218 },
};

/** The factor from a typed unit to the field's unit, or null when the field does not accept it. */
export function unitFactor(fieldUnit: string | undefined, typed: string): number | null {
  const key = typed.toLowerCase().replace(/\s+/g, '').replace(/²|\^2/g, '2');
  if (!fieldUnit) return null;
  const own = fieldUnit.toLowerCase().replace(/²/g, '2');
  if (key === own) return 1;
  const f = UNIT_CONVERSIONS[fieldUnit]?.[key];
  return f === undefined ? null : f;
}

const METRIC: Record<string, { unit: string; factor: number; decimals: number; example: string }> = {
  in: { unit: 'mm', factor: 25.4, decimals: 1, example: '104 mm' },
  'in/s': { unit: 'm/s', factor: 0.0254, decimals: 2, example: '1.2 m/s' },
  'in/s²': { unit: 'm/s²', factor: 0.0254, decimals: 2, example: '2 m/s²' },
  lb: { unit: 'kg', factor: 1 / 2.2046226218, decimals: 2, example: '14 kg' },
};

/** The tooltip of a number field's unit: the metric reading and how to type metric ("104.0 mm. You can also…"). */
export function metricHint(fieldUnit: string | undefined, value: number | null | undefined): string | null {
  const text = metricText(fieldUnit, value);
  return text ? `${text}. You can also type metric units, for example “${METRIC[fieldUnit as string].example}”.` : null;
}

/**
 * A short metric reading of a value for a tooltip ("104.0 mm"), or null for units without one.  Number fields also
 * accept the metric units: typing "104 mm" in an inch field stores 4.094 in.
 */
export function metricText(fieldUnit: string | undefined, value: number | null | undefined): string | null {
  const m = fieldUnit ? METRIC[fieldUnit] : undefined;
  if (!m || value === null || value === undefined || !Number.isFinite(value)) return null;
  return `${fixed(value * m.factor, m.decimals)} ${m.unit}`;
}

/**
 * Parses the text of a number field ("1,5" and a leading "+" are accepted).  With the field's unit, a value may also
 * carry another unit the field converts ("104 mm", "1.2 m/s", "90 deg", "3 kg"; see UNIT_CONVERSIONS).
 */
export function parseNumberText(text: string, rule: NumberRule, unit?: string): NumberParse {
  let t = decimalPoint(text.trim());
  if (t === null) return { ok: false, error: rangeMessage(rule) };
  if (t === '') return rule.optional ? { ok: true, value: null } : { ok: false, error: rangeMessage(rule) };
  let factor = 1;
  const withUnit = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(?![e][+-]?\d)([^\d\s+.-].*)$/i.exec(t);
  if (withUnit && unit) {
    const f = unitFactor(unit, withUnit[2]);
    if (f === null) return { ok: false, error: rangeMessage(rule) };
    factor = f;
    t = withUnit[1];
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return { ok: false, error: rangeMessage(rule) };
  const v = Number(t) * factor;
  if (!Number.isFinite(v)) return { ok: false, error: rangeMessage(rule) };
  if (rule.integer && !Number.isInteger(v)) return { ok: false, error: rangeMessage(rule) };
  if (rule.min !== undefined && (rule.minExclusive ? v <= rule.min : v < rule.min)) return { ok: false, error: rangeMessage(rule) };
  if (rule.max !== undefined && v > rule.max) return { ok: false, error: rangeMessage(rule) };
  return { ok: true, value: v };
}

/** Display text: at most `decimals` decimals, trailing zeros dropped, never "-0". */
export function formatNumber(v: number | null | undefined, decimals = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  const s = String(Number(v.toFixed(decimals)));
  return s === '-0' ? '0' : s;
}

/**
 * The value a refused entry goes back to, or undefined when there is nothing to take back: no typing was committed, or
 * the field no longer shows what the typing left (another path was selected, or the change was undone).
 */
export function typedToRestore(typed: { from: number | null; to: number | null } | null, now: number | null, decimals: number): number | null | undefined {
  if (!typed || typed.from === now) return undefined;
  return formatNumber(typed.to, decimals) === formatNumber(now, decimals) ? typed.from : undefined;
}

/** Unit widths in a number box (px: the 11 px UI font plus the unit's 6 px right padding). */
const UNIT_PX: Record<string, number> = {
  in: 16, '°': 12, 'in/s': 26, 'in/s²': 31, '°/s': 22, '°/s²': 27, s: 12, lb: 16, 'lb·in²': 34, RPM: 32, '%': 18, ':1': 14,
};
/** Box widths (content px) at which the step buttons can show; panels.css has one container rule per value. */
export const STEPPER_ROOMS = [120, 128, 136, 144, 152, 160, 176, 192] as const;

/**
 * The narrowest number box (content px, one of STEPPER_ROOMS) that fits the longest value the field can hold (sign,
 * whole digits from min and max, else three, and `decimals` decimals; 7.8 px per 13 px mono digit), its unit, the
 * input padding (12), and the two 24 px step buttons with their borders (50).  A narrower box hides the buttons, so
 * the number is never cut.  null: the buttons never fit.
 */
export function stepperRoom(o: { unit?: string; decimals: number; min?: number; max?: number }): number | null {
  const big = o.min !== undefined && o.max !== undefined ? Math.max(Math.abs(o.min), Math.abs(o.max)) : 999;
  const chars = (o.min === undefined || o.min < 0 ? 1 : 0) + String(Math.trunc(big)).length + (o.decimals > 0 ? 1 + o.decimals : 0);
  const unitPx = o.unit ? UNIT_PX[o.unit] ?? 6 + o.unit.length * 8 : 0;
  const need = 62 + chars * 7.8 + unitPx;
  return STEPPER_ROOMS.find((r) => r >= need) ?? null;
}

/** One stepper step from `v` (snapped to the step grid, clamped to the rule). */
export function stepValue(v: number | null, dir: 1 | -1, step: number, rule: NumberRule): number {
  const base = v ?? (rule.min !== undefined && !rule.minExclusive ? rule.min : 0);
  let next = Number((Math.round((base + dir * step) / step) * step).toFixed(6));
  if (rule.max !== undefined) next = Math.min(rule.max, next);
  if (rule.min !== undefined) {
    if (!rule.minExclusive) next = Math.max(rule.min, next);
    else if (next <= rule.min) {
      // Smallest useful value above an exclusive minimum: a tenth of a step.
      const floor = Number((rule.min + step / 10).toFixed(6));
      next = base > floor ? floor : base;
    }
  }
  return next;
}

// ------------------------------------------------------------------------------------------------ constraints

/** Which preset (or 'unlimited') the constraints equal; null = custom values.  presets come from model.constraintPreset. */
export function matchingPreset(c: KConstraints, presets: Record<ConstraintPresetId, KConstraints>): ConstraintPresetId | 'unlimited' | null {
  if (c.unlimited) return 'unlimited';
  for (const id of Object.keys(CONSTRAINT_PRESET_TABLE) as ConstraintPresetId[]) {
    const p = presets[id];
    if (
      Math.abs(p.maxVelIn - c.maxVelIn) < 1e-9 &&
      p.maxAccIn === c.maxAccIn &&
      (c.maxDecIn ?? null) === null &&
      p.maxAngVelDeg === c.maxAngVelDeg &&
      p.maxAngAccDeg === c.maxAngAccDeg &&
      (c.maxCentripetalIn ?? null) === null
    )
      return id;
  }
  return null;
}

/** Messages for constraint values above the robot's physical caps, empty when none. */
export function capWarnings(c: KConstraints, physical: { velIn: number; angVelDeg: number }): { velocity: string | null; angular: string | null } {
  if (c.unlimited) return { velocity: null, angular: null };
  return {
    velocity: c.maxVelIn > physical.velIn + 1e-9 ? `Max velocity is limited to ${formatNumber(physical.velIn, 1)} in/s by the wheel speed` : null,
    angular:
      c.maxAngVelDeg > physical.angVelDeg + 1e-9 ? `Max angular velocity is limited to ${formatNumber(physical.angVelDeg, 0)}°/s by the wheel speed` : null,
  };
}

// ------------------------------------------------------------------------------------------------ robot

/** Applies a patch to the robot block and recomputes the wheel speed from the motor when one is set. */
export function patchRobot(r: KRobotConfig, patch: Partial<KRobotConfig>): KRobotConfig {
  const next: KRobotConfig = { ...r, ...patch };
  if (next.motor) next.maxWheelSpeedIn = motorWheelSpeedIn(next.motor.rpm, next.motor.gearRatio, next.wheelDiameterIn);
  return next;
}

/** Plain-language problems with the robot geometry (shown under the diagram). */
export function robotWarnings(r: KRobotConfig): string[] {
  const out: string[] = [];
  if (r.trackWidthIn > r.widthIn + 1e-9) out.push('The track width is wider than the frame');
  if (r.wheelbaseIn > r.lengthIn + 1e-9) out.push('The wheelbase is longer than the frame');
  const hl = r.lengthIn / 2 + r.bumperIn;
  const hw = r.widthIn / 2 + r.bumperIn;
  if (Math.abs(r.trackingOffset.xIn) > hl || Math.abs(r.trackingOffset.yIn) > hw) out.push('The tracking point is outside the robot');
  for (const m of r.mechanisms) if (Math.abs(m.xIn) > hl + 12 || Math.abs(m.yIn) > hw + 12) out.push(`“${m.name}” is more than 12 in outside the robot`);
  if (r.lengthIn + 2 * r.bumperIn > 18 + 1e-9 || r.widthIn + 2 * r.bumperIn > 18 + 1e-9) out.push('The robot is larger than the 18 in starting size');
  return out;
}

// ------------------------------------------------------------------------------------------------ keep-outs

/** A keep-out shape converted between frames (rect rotation follows the frame). */
export function convertShape(shape: KKeepOutShape, from: AutoFrame, to: AutoFrame, S: number): KKeepOutShape {
  if (from === to) return shape;
  const pt = (x: number, y: number) => convertPoint(from, to, S, x, y);
  switch (shape.type) {
    case 'rect': {
      const c = pt(shape.cx, shape.cy);
      return { ...shape, cx: c.x, cy: c.y, rotationDeg: wrapDeg(convertRotation(from, to, shape.rotationDeg)) };
    }
    case 'circle': {
      const c = pt(shape.cx, shape.cy);
      return { ...shape, cx: c.x, cy: c.y };
    }
    case 'polygon':
      return { type: 'polygon', points: shape.points.map((p) => pt(p.x, p.y)) };
  }
}

/** Converts a shape to another type, keeping its center and size. */
export function changeShapeType(shape: KKeepOutShape, type: KKeepOutShape['type']): KKeepOutShape {
  if (shape.type === type) return shape;
  let cx: number;
  let cy: number;
  let w: number;
  let h: number;
  let rot = 0;
  if (shape.type === 'rect') {
    cx = shape.cx;
    cy = shape.cy;
    w = shape.w;
    h = shape.h;
    rot = shape.rotationDeg;
  } else if (shape.type === 'circle') {
    cx = shape.cx;
    cy = shape.cy;
    w = h = 2 * shape.r;
  } else {
    const xs = shape.points.map((p) => p.x);
    const ys = shape.points.map((p) => p.y);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    cx = (x0 + x1) / 2;
    cy = (y0 + y1) / 2;
    w = Math.max(0.5, x1 - x0);
    h = Math.max(0.5, y1 - y0);
  }
  if (type === 'rect') return { type: 'rect', cx: round3(cx), cy: round3(cy), w: round3(w), h: round3(h), rotationDeg: round3(rot) };
  if (type === 'circle') return { type: 'circle', cx: round3(cx), cy: round3(cy), r: round3(Math.max(w, h) / 2) };
  if (shape.type === 'circle') {
    const pts: KPoint[] = [];
    for (let k = 0; k < 8; k++) {
      const a = ((k * 45 + 22.5) * Math.PI) / 180;
      pts.push({ x: round3(cx + shape.r * Math.cos(a)), y: round3(cy + shape.r * Math.sin(a)) });
    }
    return { type: 'polygon', points: pts };
  }
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  const corner = (fx: number, fy: number) => ({ x: round3(cx + fx * c - fy * s), y: round3(cy + fx * s + fy * c) });
  return { type: 'polygon', points: [corner(w / 2, h / 2), corner(-w / 2, h / 2), corner(-w / 2, -h / 2), corner(w / 2, -h / 2)] };
}

/** A new keep-out of the given type at the middle of the field (project frame), with a fresh id and name. */
export function newKeepOutAtCenter(project: KProject, type: KKeepOutShape['type']): KKeepOut {
  const S = project.fieldSizeIn;
  const c = fromPedro(project.frame, S, S / 2, S / 2);
  const rect: KKeepOutShape = { type: 'rect', cx: round3(c.x), cy: round3(c.y), w: 12, h: 12, rotationDeg: 0 };
  return {
    id: uniqueKeepOutId(project, 'k'),
    name: uniqueKeepOutName(project, 'No-go area'),
    shape: changeShapeType(rect, type),
    marginIn: 1,
    alliance: 'both',
    autoOnly: false,
    enabled: true,
  };
}

export function uniqueKeepOutId(project: KProject, base: string): string {
  const ids = new Set(project.keepOut.map((k) => k.id));
  const clean = base.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 56) || 'k';
  if (!ids.has(clean)) return clean;
  for (let n = 2; ; n++) if (!ids.has(`${clean}-${n}`)) return `${clean}-${n}`;
}

export function uniqueKeepOutName(project: KProject, base: string): string {
  const names = new Set(project.keepOut.map((k) => k.name));
  if (!names.has(base)) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
}

const otherScope = (a: AllianceScope): AllianceScope => (a === 'red' ? 'blue' : a === 'blue' ? 'red' : 'both');

/** The other alliance's copy of a keep-out (mirrorOf = the original), or null when the project does not flip. */
export function mirrorKeepOut(project: KProject, k: KKeepOut): KKeepOut | null {
  if (project.allianceFlip === 'none') return null;
  const alliance = otherScope(k.alliance);
  const base = k.alliance === 'both' ? `${k.name} (mirrored)` : `${k.name} (${alliance})`;
  return {
    id: uniqueKeepOutId(project, `${k.id}-mirror`),
    name: uniqueKeepOutName(project, base),
    shape: flipShape(k.shape, project.allianceFlip, project.frame, project.fieldSizeIn),
    marginIn: k.marginIn,
    alliance,
    autoOnly: k.autoOnly,
    enabled: k.enabled,
    mirrorOf: k.id,
  };
}

/** Updates the keep-out `id` and keeps its mirrors in step (same project object when nothing changed). */
export function updateKeepOut(project: KProject, id: string, patch: Partial<KKeepOut>): KProject {
  const i = project.keepOut.findIndex((k) => k.id === id);
  if (i < 0) return project;
  const cur = project.keepOut[i];
  const next = { ...cur, ...patch };
  if (JSON.stringify(next) === JSON.stringify(cur)) return project;
  const keepOut = project.keepOut.slice();
  keepOut[i] = next;
  const synced = keepOut.map((k) =>
    k.mirrorOf === id
      ? {
          ...k,
          shape: project.allianceFlip === 'none' ? k.shape : flipShape(next.shape, project.allianceFlip, project.frame, project.fieldSizeIn),
          marginIn: next.marginIn,
          autoOnly: next.autoOnly,
          enabled: next.enabled,
        }
      : k,
  );
  return { ...project, keepOut: synced };
}

/** The project with every mirrored keep-out at its place again, after a change of the flip or the field size. */
export function syncMirrors(project: KProject): KProject {
  if (project.allianceFlip === 'none') return project;
  return {
    ...project,
    keepOut: project.keepOut.map((k) => {
      const original = k.mirrorOf ? project.keepOut.find((o) => o.id === k.mirrorOf) : undefined;
      return original ? { ...k, shape: flipShape(original.shape, project.allianceFlip, project.frame, project.fieldSizeIn) } : k;
    }),
  };
}

/** The mirrored keep-outs that are not at their place: Kinetic 1.9.39 and older left them behind when the flip changed. */
export function misplacedMirrors(project: KProject): KKeepOut[] {
  const numbers = (s: KKeepOutShape) => (s.type === 'polygon' ? s.points.flatMap((p) => [p.x, p.y]) : s.type === 'circle' ? [s.cx, s.cy, s.r] : [s.cx, s.cy, s.w, s.h]);
  // a rectangle turned by 180° is the same rectangle
  const turned = (a: KKeepOutShape, b: KKeepOutShape) => a.type === 'rect' && b.type === 'rect' && Math.abs(Math.sin(((a.rotationDeg - b.rotationDeg) * Math.PI) / 180)) > 0.01;
  const synced = syncMirrors(project).keepOut;
  return project.keepOut.filter((k, i) => {
    const [is, should] = [k.shape, synced[i].shape];
    const [a, b] = [numbers(is), numbers(should)];
    return is.type !== should.type || a.length !== b.length || a.some((v, n) => Math.abs(v - b[n]) > 0.05) || turned(is, should);
  });
}

/** The project with another alliance flip; mirrored keep-outs move with it ('none' leaves them where they are). */
export function withAllianceFlip(project: KProject, allianceFlip: AllianceFlip): KProject {
  return syncMirrors({ ...project, allianceFlip });
}

/** Removes a keep-out; its mirrors stay as plain keep-outs (mirrorOf cleared). */
export function removeKeepOut(project: KProject, id: string): KProject {
  if (!project.keepOut.some((k) => k.id === id)) return project;
  return {
    ...project,
    keepOut: project.keepOut
      .filter((k) => k.id !== id)
      .map((k) => {
        if (k.mirrorOf !== id) return k;
        const { mirrorOf: _drop, ...rest } = k;
        return rest;
      }),
  };
}

/** Changes the project frame and converts what is stored in it (keep-outs, linked waypoints).  Paths keep their own frame. */
export function changeProjectFrame(project: KProject, frame: AutoFrame): KProject {
  if (project.frame === frame) return project;
  const S = project.fieldSizeIn;
  const from = project.frame;
  const linkedWaypoints: Record<string, KPoint> = {};
  for (const [k, v] of Object.entries(project.linkedWaypoints)) {
    const q = convertPoint(from, frame, S, v.x, v.y);
    define(linkedWaypoints, k, { x: round3(q.x), y: round3(q.y) });
  }
  return {
    ...project,
    frame,
    linkedWaypoints,
    keepOut: project.keepOut.map((k) => ({ ...k, shape: roundShape(convertShape(k.shape, from, frame, S)) })),
  };
}

function roundShape(s: KKeepOutShape): KKeepOutShape {
  switch (s.type) {
    case 'rect':
      return { ...s, cx: round3(s.cx), cy: round3(s.cy), rotationDeg: round3(s.rotationDeg) };
    case 'circle':
      return { ...s, cx: round3(s.cx), cy: round3(s.cy) };
    case 'polygon':
      return { type: 'polygon', points: s.points.map((p) => ({ x: round3(p.x), y: round3(p.y) })) };
  }
}

/** Short description of a shape ("Rectangle 49.5 × 38.9 in"). */
export function shapeSummary(shape: KKeepOutShape): string {
  switch (shape.type) {
    case 'rect':
      return `Rectangle ${formatNumber(shape.w, 1)} × ${formatNumber(shape.h, 1)} in`;
    case 'circle':
      return `Circle, radius ${formatNumber(shape.r, 1)} in`;
    case 'polygon':
      return `Polygon, ${shape.points.length} corners`;
  }
}

export const SCOPE_LABEL: Record<AllianceScope, string> = { both: 'Both alliances', red: 'Red only', blue: 'Blue only' };

// ------------------------------------------------------------------------------------------------ command trees

export const samePath = (a: NodePath | null | undefined, b: NodePath | null | undefined) =>
  !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Where a node lands after pathEdit.moveCommand(root, from, toParent, toIndex) (same index rules), or null when that
 * move is refused.
 */
export function pathAfterMove(root: KCommandNode, from: NodePath, toParent: NodePath, toIndex: number): NodePath | null {
  const m = resolveMove(root, from, toParent, toIndex);
  return m ? [...m.parent, m.index] : null;
}

export type MoveKey = 'up' | 'down' | 'in' | 'out';

/** The (toParent, toIndex) of a keyboard move (see the header), or null when it cannot move that way. */
export function keyboardMove(root: KCommandNode, node: NodePath, key: MoveKey): { toParent: NodePath; toIndex: number } | null {
  if (!node.length) return null;
  const parentPath = node.slice(0, -1);
  const i = node[node.length - 1];
  const parent = nodeAtPath(root, parentPath);
  if (!isGroupNode(parent)) return null;
  const outer = parentPath.length ? { toParent: parentPath.slice(0, -1), index: parentPath[parentPath.length - 1] } : null;
  switch (key) {
    case 'up':
      if (i > 0) return { toParent: parentPath, toIndex: i - 1 };
      return outer ? { toParent: outer.toParent, toIndex: outer.index } : null;
    case 'down':
      if (i < parent.children.length - 1) return { toParent: parentPath, toIndex: i + 2 };
      return outer ? { toParent: outer.toParent, toIndex: outer.index + 1 } : null;
    case 'in': {
      const prev = parent.children[i - 1];
      if (i === 0 || !isGroupNode(prev)) return null;
      return { toParent: [...parentPath, i - 1], toIndex: prev.children.length };
    }
    case 'out':
      return outer ? { toParent: outer.toParent, toIndex: outer.index + 1 } : null;
  }
}

/** Where "Add" puts a new step: inside the selected group (at the end), after the selected step, or at the end of the root. */
export function insertionPoint(root: KCommandNode, selected: NodePath | null): { parent: NodePath; index: number } {
  const sel = selected ? nodeAtPath(root, selected) : null;
  if (selected && sel) {
    if (isGroupNode(sel)) return { parent: selected, index: sel.children.length };
    if (selected.length) return { parent: selected.slice(0, -1), index: selected[selected.length - 1] + 1 };
  }
  return { parent: [], index: isGroupNode(root) ? root.children.length : 0 };
}

export const GROUP_LABEL: Record<GroupNode['type'], string> = {
  sequential: 'Sequential group',
  parallel: 'Parallel group',
  race: 'Race group',
  deadline: 'Deadline group',
};

/** One-line explanation of how a group ends. */
export const GROUP_HINT: Record<GroupNode['type'], string> = {
  sequential: 'Runs its steps one after another',
  parallel: 'Runs its steps together and ends when all of them end',
  race: 'Runs its steps together and ends when the first one ends',
  deadline: 'Runs its steps together and ends when the first step, the deadline, ends; the others are interrupted',
};

/** A short label for a node (rows, announcements, issue locations). */
export function nodeLabel(n: KCommandNode): string {
  switch (n.type) {
    case 'path':
      return n.path ? `Path “${n.path}”` : 'Path (not chosen)';
    case 'pathfind':
      return n.waypoint ? `Pathfind to “${n.waypoint}”` : 'Pathfind (no waypoint)';
    case 'named':
      return n.name ? `Command “${n.name}”` : 'Command (no name)';
    case 'wait':
      return `Wait ${formatNumber(n.seconds, 2)} s`;
    default:
      return GROUP_LABEL[n.type];
  }
}

/** Time span [t0, t1] of each node (groups span their items), keyed by the node path joined with "/". */
export function nodeSpans(items: { node: NodePath; t0: number; t1: number }[]): Map<string, { t0: number; t1: number }> {
  const out = new Map<string, { t0: number; t1: number }>();
  for (const it of items) {
    for (let d = 0; d <= it.node.length; d++) {
      const k = it.node.slice(0, d).join('/');
      const cur = out.get(k);
      out.set(k, cur ? { t0: Math.min(cur.t0, it.t0), t1: Math.max(cur.t1, it.t1) } : { t0: it.t0, t1: it.t1 });
    }
  }
  return out;
}

/** "1.5 s", "12 s". */
export function formatSeconds(s: number): string {
  return `${formatNumber(s, s >= 10 ? 1 : 2)} s`;
}
