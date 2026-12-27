// The shot arc in the 3D field: the ball's flight from the shooter POI to the
// target, with the math of src/tuning/trajectory.ts.
//
// - Start: the shooter-exit POI (`shared/robot3d.ts`, type 'shooterExit'; the first visible one, or the one asked for),
//   placed at the robot pose. No shooter-exit POI = no arc.
// - Aim: the alliance aim point, the opening centroid of a cell in the field preset's 3D data (`fieldModel.ts`
//   `field3dPreset`, for example `presets/biobuzz2026.3d.ts`): the alliance's cells whose opening faces up in the data
//   (a ball can only drop into those), the nearest one to the shooter exit, or the cell asked for. A field without 3D
//   data, or one whose data has no such cell, has no aim point, and the result says so (`noAimPoint`); nothing is guessed.
// - Bearing: the horizontal direction from the shooter exit to the aim point (the arc is drawn as if the robot aims
//   there, the way the Trajectory widget treats the distance).
// - Flight: `tuning/trajectory.ts` `simulate` with the caller's shooter model (the Trajectory widget's), the exit height
//   from the POI, the target height from the aim point, and the launch angle from the POI's direction (its explicit
//   `direction`, else its yaw and pitch: `shared/robot3dFrames.ts` `poiDirection`) when it points up (else the model's).
//   The speed is the flywheel's: the topic picked, else the shooter's 'measured' role topic, else its
//   'setpoint' role topic (`tuning/shooterMatch.ts`, the pure rule `tuning/shooterTopics.ts` wraps for the widgets), in
//   ticks per second (its size: a flywheel whose encoder counts backward reads negative), turned into an exit speed by
//   the model (`exitSpeed`). It is an estimate, like the widget's.
// - Colors come from the caller (theme tokens; `shotArcColorsFrom(palette())`, the `poseColorsFrom` pattern). Through the
//   opening or not is said in the label and in the line style (solid or dashed), never by color alone.
//
// Node-importable: three's DOM-free classes and pure modules only, relative runtime imports with .ts, no DOM.
import { CatmullRomCurve3, Group, Mesh, MeshBasicMaterial, SphereGeometry, TubeGeometry, Vector3 } from 'three';
import type { TopicInfo } from '../../../shared/protocol.ts';
import type { Poi } from '../../../shared/robot3d.ts';
import { poiDirection } from '../../../shared/robot3dFrames.ts';
import type { Palette } from '../../lib/canvas.ts';
import { shooterTopicFor } from '../../tuning/shooterMatch.ts';
import { exitSpeed, hits, MODEL_DEFAULTS, simulate, type Arc, type ShooterModel } from '../../tuning/trajectory.ts';
import { frameHeadingToPedro, framePointToPedro, pedroHeadingToFrame, pedroPointToFrame } from '../routePlan.ts';
import { field3dPreset, type Field3dPreset } from './fieldModel.ts';
import { pedroToWorld, WORLD_PER_INCH, type FieldFrame, type ScenePose, type Vec3 } from './sceneFrame.ts';

// ---------------------------------------------------------------------------------------------------------------
// Inputs and results (pure)
// ---------------------------------------------------------------------------------------------------------------

/** The flywheel topics a shooter widget falls back to (the built-in names of `tuning/shooterTopics.ts`). */
export const SHOT_SPEED_TOPICS = { actual: 'Shooter/VelocityTps', target: 'Shooter/TargetTps' } as const;

/** Why there is no arc. */
export type ShotArcMissing = 'noPose' | 'noShooterExit' | 'noAlliance' | 'noAimPoint' | 'noSpeed' | 'tooClose';

/** What the 3D page says when there is no arc (sentence case). */
export const SHOT_ARC_MESSAGES: Readonly<Record<ShotArcMissing, string>> = {
  noPose: 'No shot arc yet: the robot has no pose.',
  noShooterExit: 'No shot arc: add a Shooter exit point of interest to the robot model.',
  noAlliance: 'No shot arc: choose an alliance first.',
  noAimPoint: 'No shot arc: this field has no aim point in its 3D data.',
  noSpeed: 'No shot arc yet: the flywheel has no speed.',
  tooClose: 'No shot arc: the shooter exit is right under the aim point.',
};

/** The label of a drawn arc (it is an estimate, like the Trajectory widget's). */
export const SHOT_ARC_LABEL = { hit: 'Estimated shot · through the opening', miss: 'Estimated shot · misses the opening' } as const;

type TopicMap = Record<string, TopicInfo>;

export interface ShotArcInput {
  /** The robot pose in `frame` (inches, radians); null = no pose. */
  pose: ScenePose | null;
  frame: FieldFrame;
  /** The field side (in). */
  S: number;
  /** The robot model's points of interest (`Robot3d.pois`). */
  pois: readonly Poi[];
  /** A shooter-exit POI id or name (default: the first visible shooter-exit POI). */
  poiId?: string;
  /** The 2D field preset id (the Field settings; undefined = the current season's field, 'plain' = none), whose 3D data has the aim points. */
  presetId: string | undefined;
  alliance: 'red' | 'blue' | null | undefined;
  /** A cell id to aim at (default: the nearest cell of the alliance whose opening faces up). */
  cellId?: string;
  topics: TopicMap;
  values: Record<string, unknown>;
  /** The flywheel speed topic the user picked (ticks per second); unset = by role. */
  speedTopic?: string;
  /** The shooter's mechanism group ('' or unset = automatic). */
  group?: string;
  /** The shooter model (the Trajectory widget's); unset fields take `MODEL_DEFAULTS`. */
  model?: Partial<ShooterModel>;
}

/** The aim point of an alliance, from a field preset's 3D data (Pedro inches). */
export interface AimPoint {
  cellId: string;
  alliance: 'red' | 'blue';
  /** The opening centroid (Pedro inches, z up from the tile top). */
  pedro: Vec3;
  /** Where the centroid came from (the preset's citation). */
  source: string;
}

/** A drawn arc. Positions are in the input's frame (inches, z up) unless named world (meters). */
export interface ShotArcSpec {
  poiId: string;
  cellId: string;
  aimSource: string;
  /** The topic the speed came from. */
  speedTopic: string;
  /** Flywheel speed (ticks per second) and ball exit speed (in/s). */
  tps: number;
  speedInS: number;
  launchAngleDeg: number;
  /** The shooter exit and the aim point. */
  exit: Vec3;
  aim: Vec3;
  /** The bearing from the exit to the aim point (radians, counter-clockwise, 0 = +x of the frame). */
  bearing: number;
  /** Horizontal distance from the exit to the aim point (in). */
  distanceIn: number;
  /** The aim point in the world (meters). */
  aimWorld: Vec3;
  /** The flight as x, y, z triples (in the frame, inches). */
  points: number[];
  /** The same in the world (meters; x, y, z per point). */
  world: Float32Array;
  /** Where the ball is at the aim point's distance (null: it never gets there). */
  atTarget: Vec3 | null;
  /** The last simulated point (below the floor, or past the end of the simulation). */
  end: Vec3;
  apexIn: number;
  /** Through the opening, by the model's rule (`trajectory.ts` `hits`). */
  hit: boolean;
  label: string;
}

export type ShotArcResult = { ok: true; arc: ShotArcSpec } | { ok: false; reason: ShotArcMissing; message: string };

function missing(reason: ShotArcMissing): ShotArcResult {
  return { ok: false, reason, message: SHOT_ARC_MESSAGES[reason] };
}

/** The shooter-exit POI: the one named (id or name), else the first visible one. */
export function shooterExitPoi(pois: readonly Poi[] | null | undefined, idOrName?: string): Poi | undefined {
  const exits = (pois ?? []).filter((p) => p && p.type === 'shooterExit');
  if (idOrName) {
    const want = idOrName.trim().toLowerCase();
    return exits.find((p) => p.id === idOrName) ?? exits.find((p) => p.name.trim().toLowerCase() === want);
  }
  return exits.find((p) => p.visible !== false);
}

/** The cells of an alliance whose opening faces up in the data (a ball drops into them), as aim points. */
export function allianceAimPoints(preset: Field3dPreset | undefined, alliance: 'red' | 'blue'): AimPoint[] {
  if (!preset) return [];
  return preset.cells
    .filter((c) => c.alliance === alliance && c.openingNormal[2] > 0 && c.openingCentroid.every(Number.isFinite))
    .map((c) => ({ cellId: c.id, alliance: c.alliance, pedro: [c.openingCentroid[0], c.openingCentroid[1], c.openingCentroid[2]] as Vec3, source: c.centroidSource }));
}

/**
 * The aim point for a shooter exit at `fromPedro` (Pedro inches): the cell asked for (any cell of the preset), else the
 * nearest aim point of the alliance. Undefined when the field's 3D data has none.
 */
export function aimPointFor(preset: Field3dPreset | undefined, alliance: 'red' | 'blue', fromPedro: readonly number[], cellId?: string): AimPoint | undefined {
  if (!preset) return undefined;
  if (cellId) {
    const c = preset.cells.find((x) => x.id === cellId);
    return c ? { cellId: c.id, alliance: c.alliance, pedro: [c.openingCentroid[0], c.openingCentroid[1], c.openingCentroid[2]], source: c.centroidSource } : undefined;
  }
  let best: AimPoint | undefined;
  let bestD = Infinity;
  for (const a of allianceAimPoints(preset, alliance)) {
    const d = Math.hypot(a.pedro[0] - fromPedro[0], a.pedro[1] - fromPedro[1]);
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  return best;
}

/** The shooter exit in Pedro inches for a robot at `pose` in `frame` (the POI is robot-frame: +X forward, +Y left). */
export function shooterExitPedro(poi: Pick<Poi, 'xIn' | 'yIn' | 'zIn'>, frame: FieldFrame, S: number, pose: ScenePose): Vec3 {
  const [px, py] = framePointToPedro(frame, S, pose.x, pose.y);
  const h = frameHeadingToPedro(frame, pose.heading);
  const c = Math.cos(h);
  const s = Math.sin(h);
  return [px + c * poi.xIn - s * poi.yIn, py + s * poi.xIn + c * poi.yIn, (pose.z ?? 0) + poi.zIn];
}

/**
 * The flywheel speed (ticks per second, its size) and its topic: the topic picked, else the 'measured' role, else
 * 'setpoint'. A topic at zero (or not a number) has no speed.
 */
export function flywheelSpeed(topics: TopicMap, values: Record<string, unknown>, speedTopic?: string, group?: string): { topic: string; tps: number } | null {
  const read = (name: string) => {
    const v = values[name];
    return typeof v === 'number' && Number.isFinite(v) && v !== 0 ? Math.abs(v) : null;
  };
  const picked = (speedTopic ?? '').trim();
  if (picked) {
    const v = read(picked);
    return v === null ? null : { topic: picked, tps: v };
  }
  for (const key of ['actual', 'target'] as const) {
    const name = shooterTopicFor(topics, '', SHOT_SPEED_TOPICS[key], key, group).name;
    const v = read(name);
    if (v !== null) return { topic: name, tps: v };
  }
  return null;
}

/** The launch angle a POI gives (degrees above level, from its direction), or null when it does not point up. */
export function poiLaunchAngleDeg(poi: Pick<Poi, 'yawDeg' | 'pitchDeg' | 'direction'>): number | null {
  const [x, y, z] = poiDirection(poi);
  const deg = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI;
  return Number.isFinite(deg) && deg > 0 && deg < 90 ? deg : null;
}

function toFrame(frame: FieldFrame, S: number, p: readonly number[]): Vec3 {
  const [x, y] = pedroPointToFrame(frame, S, p[0], p[1]);
  return [x + 0, y + 0, p[2] + 0];
}

/** The shot arc for the input, or why there is none. */
export function shotArcSpec(input: ShotArcInput): ShotArcResult {
  const { frame, S, pose } = input;
  if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return missing('noPose');
  const poi = shooterExitPoi(input.pois, input.poiId);
  if (!poi) return missing('noShooterExit');
  if (input.alliance !== 'red' && input.alliance !== 'blue') return missing('noAlliance');
  const exitP = shooterExitPedro(poi, frame, S, { ...pose, heading: Number.isFinite(pose.heading) ? pose.heading : 0 });
  const aim = aimPointFor(field3dPreset(input.presetId), input.alliance, exitP, input.cellId);
  if (!aim) return missing('noAimPoint');
  const speed = flywheelSpeed(input.topics, input.values, input.speedTopic, input.group);
  if (!speed) return missing('noSpeed');
  const dx = aim.pedro[0] - exitP[0];
  const dy = aim.pedro[1] - exitP[1];
  const d = Math.hypot(dx, dy);
  if (!(d > 0.5)) return missing('tooClose');
  const ux = dx / d;
  const uy = dy / d;
  const base: ShooterModel = { ...MODEL_DEFAULTS, ...input.model };
  const launchAngleDeg = poiLaunchAngleDeg(poi) ?? base.launchAngleDeg;
  const m: ShooterModel = { ...base, launchAngleDeg, exitHeightIn: exitP[2], targetHeightIn: aim.pedro[2] };
  const v = exitSpeed(m, speed.tps);
  const arc: Arc = simulate(m, v, d, d * 1.6 + 30);
  const points: number[] = [];
  const world = new Float32Array((arc.pts.length / 2) * 3);
  for (let i = 0, j = 0; i + 1 < arc.pts.length; i += 2, j += 3) {
    const pd = [exitP[0] + ux * arc.pts[i], exitP[1] + uy * arc.pts[i], arc.pts[i + 1]];
    points.push(...toFrame(frame, S, pd));
    const w = pedroToWorld(S, pd);
    world[j] = w[0];
    world[j + 1] = w[1];
    world[j + 2] = w[2];
  }
  const n = points.length;
  const hit = Number.isFinite(arc.heightAtTarget) && hits(m, arc, d, v);
  return {
    ok: true,
    arc: {
      poiId: poi.id,
      cellId: aim.cellId,
      aimSource: aim.source,
      speedTopic: speed.topic,
      tps: speed.tps,
      speedInS: v,
      launchAngleDeg,
      exit: toFrame(frame, S, exitP),
      aim: toFrame(frame, S, aim.pedro),
      aimWorld: pedroToWorld(S, aim.pedro),
      bearing: pedroHeadingToFrame(frame, Math.atan2(uy, ux)),
      distanceIn: d,
      points,
      world,
      atTarget: Number.isFinite(arc.heightAtTarget) ? toFrame(frame, S, [aim.pedro[0], aim.pedro[1], arc.heightAtTarget]) : null,
      end: [points[n - 3], points[n - 2], points[n - 1]],
      apexIn: arc.apex,
      hit,
      label: hit ? SHOT_ARC_LABEL.hit : SHOT_ARC_LABEL.miss,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Colors (pure)
// ---------------------------------------------------------------------------------------------------------------

export interface ShotArcColors {
  /** Through the opening (--accent) and missing it (--warn). */
  hit: string;
  miss: string;
}

/** The arc colors from the theme palette (`shotArcColorsFrom(palette())`; recolor on a theme change). */
export function shotArcColorsFrom(P: Pick<Palette, 'accent' | 'warn'>): ShotArcColors {
  return { hit: P.accent, miss: P.warn };
}

// ---------------------------------------------------------------------------------------------------------------
// Dashes (pure)
// ---------------------------------------------------------------------------------------------------------------

const DASHES_MAX = 500;

/**
 * A polyline (flat, `stride` numbers per point) cut into dashes `dash` long with `gap` between them (same units), each
 * dash a polyline of its own; the pattern starts with a dash at the first point and runs on across the corners.  A line
 * so long that it would need more than DASHES_MAX dashes (a robot far off the field) stays whole.
 */
export function dashPolyline(pts: readonly number[], stride: number, dash: number, gap: number): number[][] {
  const n = Math.floor(pts.length / stride);
  if (n < 2) return [];
  if (!(dash > 0) || !(gap > 0)) return [pts.slice(0, n * stride)];
  let total = 0;
  for (let i = stride; i < n * stride; i += stride) {
    let d2 = 0;
    for (let k = 0; k < stride; k++) d2 += (pts[i + k] - pts[i + k - stride]) ** 2;
    total += Math.sqrt(d2);
  }
  if (!(total / (dash + gap) <= DASHES_MAX)) return [pts.slice(0, n * stride)];
  const out: number[][] = [];
  let cur: number[] | null = null;
  // the pattern's state: in a dash or a gap, and the arc length where it changes next (always growing, so it ends)
  let on = true;
  let edge = dash;
  let s = 0; // arc length at the start of the segment
  for (let i = 1; i < n; i++) {
    const a = (i - 1) * stride;
    const b = i * stride;
    let len = 0;
    for (let k = 0; k < stride; k++) len += (pts[b + k] - pts[a + k]) ** 2;
    len = Math.sqrt(len);
    if (!(len > 0)) continue;
    const at = (pos: number) => {
      const t = (pos - s) / len;
      const p: number[] = [];
      for (let k = 0; k < stride; k++) p.push(pts[a + k] + (pts[b + k] - pts[a + k]) * t);
      return p;
    };
    const end = s + len;
    let pos = s;
    for (;;) {
      const stop = Math.min(end, edge);
      if (on && stop > pos) {
        if (!cur) cur = at(pos);
        cur.push(...at(stop));
      }
      if (edge > end) break;
      // a dash or gap ends inside this segment
      if (on && cur) {
        out.push(cur);
        cur = null;
      }
      on = !on;
      edge += on ? dash : gap;
      pos = stop;
    }
    s = end;
  }
  if (cur && cur.length >= stride * 2) out.push(cur);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The object (three.js; no DOM)
// ---------------------------------------------------------------------------------------------------------------

/** Tube radius of the arc (in) and the aim marker's radius (in). */
export const SHOT_ARC_TUBE_IN = 0.45;
export const SHOT_AIM_MARKER_IN = 1.2;
/** Dash and gap (in) of an arc that misses. */
export const SHOT_ARC_DASH_IN = [4, 3] as const;

/** Data on the arc's group (`object.userData`), for labels. */
export interface ShotArcUserData {
  kind: 'shotArc';
  label: string;
  hit: boolean;
  /** Where the label goes (world meters): the apex. */
  labelAt: Vec3;
}

const IN = WORLD_PER_INCH;

/** The arc's highest point (world meters), where its label goes. */
export function shotArcApexWorld(spec: Pick<ShotArcSpec, 'world'>): Vec3 {
  const w = spec.world;
  let apex = 0;
  for (let i = 1; i < w.length; i += 3) if (w[i] > w[apex * 3 + 1]) apex = (i - 1) / 3;
  return [w[apex * 3], w[apex * 3 + 1], w[apex * 3 + 2]];
}

function tube(world: readonly number[], color: string, name: string): Mesh | null {
  const n = Math.floor(world.length / 3);
  if (n < 2) return null;
  const pts: Vector3[] = [];
  for (let i = 0; i < n; i++) pts.push(new Vector3(world[i * 3], world[i * 3 + 1], world[i * 3 + 2]));
  const curve = new CatmullRomCurve3(pts, false, 'centripetal');
  const mesh = new Mesh(new TubeGeometry(curve, Math.max(2, Math.min(256, n * 2)), SHOT_ARC_TUBE_IN * IN, 6, false), new MeshBasicMaterial({ color }));
  mesh.name = name;
  return mesh;
}

/** The arc as a group in world coordinates: a solid tube (through the opening) or dashed tubes, and the aim marker. */
export function buildShotArcObject(spec: ShotArcSpec, colors: ShotArcColors): Group {
  const g = new Group();
  g.name = 'field3d.shotArc';
  const color = spec.hit ? colors.hit : colors.miss;
  const world = Array.from(spec.world);
  const pieces = spec.hit ? [world] : dashPolyline(world, 3, SHOT_ARC_DASH_IN[0] * IN, SHOT_ARC_DASH_IN[1] * IN);
  pieces.forEach((p, i) => {
    const t = tube(p, color, `field3d.shotArc.dash${i}`);
    if (t) g.add(t);
  });
  const aimW = spec.aimWorld;
  const marker = new Mesh(new SphereGeometry(SHOT_AIM_MARKER_IN * IN, 12, 8), new MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
  marker.position.set(aimW[0], aimW[1], aimW[2]);
  marker.name = 'field3d.shotArc.aim';
  g.add(marker);
  g.userData = { kind: 'shotArc', label: spec.label, hit: spec.hit, labelAt: shotArcApexWorld(spec) } satisfies ShotArcUserData;
  return g;
}
