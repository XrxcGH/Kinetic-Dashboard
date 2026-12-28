// Writes Auto Builder files in their canonical form: the key order of the interfaces, so a file changes only where its
// route did.  Pure and test-importable, like model.ts.  modelParse.ts reads them.
import type {
  KAuto, KCommandNode, KConstraints, KKeepOutShape, KMechanismGoal, KNamedCommandInfo, KNamedCommandPieces,
  KNamedCommandScores, KPath, KPoint, KProject, KRobotEnvelope,
} from '@shared/protocol';
import {
  copyExtras, PIECES_KEYS, SCORES_KEYS, GOAL_TARGET_KEYS, GOAL_KEYS, NAMED_KEYS, type Obj, EXTENSION_KEYS,
  ENVELOPE_KEYS, pathSource, type KPathWithSource, isObj, jsonCopy, mechanismKeys, provenanceOf, isCount,
  isRobotEnvelope, CONTROLLER_KEYS, robotKeys, PROJECT_KEYS, define,
} from './modelParse.ts';
import type { FileKind } from './model.ts';

/** The canonical copy of one namedCommands entry (known keys in the interface order, then the unknown keys). */
export function canonicalNamedCommand(info: KNamedCommandInfo): KNamedCommandInfo {
  const out: KNamedCommandInfo = {};
  if (info.previewSeconds !== undefined) out.previewSeconds = info.previewSeconds;
  if (info.description !== undefined) out.description = info.description;
  const pc = info.pieces;
  if (pc) {
    const pieces: KNamedCommandPieces = {};
    if (pc.in !== undefined) pieces.in = pc.in;
    if (pc.out !== undefined) pieces.out = pc.out;
    if (pc.element !== undefined) pieces.element = pc.element;
    out.pieces = copyExtras(pieces, pc, PIECES_KEYS);
  }
  const sc = info.scores;
  if (sc) out.scores = copyExtras({ achievement: sc.achievement, ...(sc.target !== undefined ? { target: sc.target } : {}) }, sc, SCORES_KEYS);
  const mg = info.mechanismGoal;
  if (mg) {
    const g = mg.goal;
    const goal: KMechanismGoal['goal'] = { kind: g.kind };
    if (g.preset !== undefined) goal.preset = g.preset;
    if (g.value !== undefined) goal.value = g.value;
    if (g.units !== undefined) goal.units = g.units;
    out.mechanismGoal = copyExtras({ mechanism: mg.mechanism, goal: copyExtras(goal, g, GOAL_TARGET_KEYS), waitAtGoal: mg.waitAtGoal === true }, mg, GOAL_KEYS);
  }
  return copyExtras(out, info, NAMED_KEYS);
}

/**
 * The Project settings edit of a named command's pieces: patch keys set to undefined are removed; a pieces object left
 * with no keys at all (none known, none unknown) is removed, so a cleared command saves as it did before.
 */
export function patchNamedPieces(info: KNamedCommandInfo, patch: Partial<KNamedCommandPieces>): KNamedCommandInfo {
  const pieces: Obj = { ...(info.pieces ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete pieces[k];
    else pieces[k] = v;
  }
  const next: KNamedCommandInfo = { ...info };
  if (Object.keys(pieces).length) next.pieces = pieces as KNamedCommandPieces;
  else delete next.pieces;
  return next;
}

/** The Project settings edit of a named command's scores: null (or an empty achievement) removes the key. */
export function patchNamedScores(info: KNamedCommandInfo, scores: KNamedCommandScores | null): KNamedCommandInfo {
  const next: KNamedCommandInfo = { ...info };
  if (scores && scores.achievement.trim()) {
    const out: KNamedCommandScores = { ...(info.scores ?? {}), ...scores, achievement: scores.achievement.trim() };
    if (!out.target?.trim()) delete out.target;
    next.scores = out;
  } else delete next.scores;
  return next;
}

function canonicalEnvelope(e: KRobotEnvelope): KRobotEnvelope {
  const extensions = e.extensions.map((x) =>
    copyExtras(
      {
        name: x.name,
        side: x.side,
        ...(x.mechanism !== undefined ? { mechanism: x.mechanism } : {}),
        ...(x.mechanicalMaxIn !== undefined ? { mechanicalMaxIn: x.mechanicalMaxIn } : {}),
        ...(x.softwareMaxIn !== undefined ? { softwareMaxIn: x.softwareMaxIn } : {}),
        ...(x.inPerUnit !== undefined ? { inPerUnit: x.inPerUnit } : {}),
        ...(x.baseIn !== undefined ? { baseIn: x.baseIn } : {}),
      },
      x,
      EXTENSION_KEYS,
    ),
  );
  return copyExtras({ longAxis: e.longAxis, heightIn: e.heightIn, extensions }, e, ENVELOPE_KEYS);
}

// ------------------------------------------------------------------------------------------------ serialization

const P = (p: KPoint): KPoint => ({ x: p.x, y: p.y });
const C = (c: KConstraints): KConstraints => ({
  maxVelIn: c.maxVelIn,
  maxAccIn: c.maxAccIn,
  maxDecIn: c.maxDecIn ?? null,
  maxAngVelDeg: c.maxAngVelDeg,
  maxAngAccDeg: c.maxAngAccDeg,
  maxCentripetalIn: c.maxCentripetalIn ?? null,
  unlimited: !!c.unlimited,
});
function cmd(c: KCommandNode): KCommandNode {
  switch (c.type) {
    case 'path':
      return { type: 'path', path: c.path };
    case 'named':
      return { type: 'named', name: c.name };
    case 'wait':
      return { type: 'wait', seconds: c.seconds };
    case 'pathfind':
      return { type: 'pathfind', waypoint: c.waypoint, rotationDeg: c.rotationDeg };
    default:
      return { type: c.type, children: c.children.map(cmd) };
  }
}
const text = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

/** Canonical object (key order of the interfaces) for a path. */
export function canonicalPath(p: KPath): KPath {
  const out: KPath = {
    version: 1,
    name: p.name,
    ...(p.folder ? { folder: p.folder } : {}),
    frame: p.frame,
    waypoints: p.waypoints.map((w) => ({
      anchor: P(w.anchor),
      prevControl: w.prevControl ? P(w.prevControl) : null,
      nextControl: w.nextControl ? P(w.nextControl) : null,
      ...(w.linkedName ? { linkedName: w.linkedName } : {}),
      ...(w.locked ? { locked: true } : {}),
    })),
    rotationTargets: p.rotationTargets.map((r) => ({ t: r.t, rotationDeg: r.rotationDeg })),
    eventMarkers: p.eventMarkers.map((m) => ({
      name: m.name,
      t: m.t,
      ...(m.endT !== undefined && m.endT !== null ? { endT: m.endT } : {}),
      command: m.command ? cmd(m.command) : null,
    })),
    constraintZones: p.constraintZones.map((z) => ({ name: z.name, minT: z.minT, maxT: z.maxT, constraints: C(z.constraints) })),
    pointTowardsZones: p.pointTowardsZones.map((z) => ({
      name: z.name,
      minT: z.minT,
      maxT: z.maxT,
      x: z.x,
      y: z.y,
      offsetDeg: z.offsetDeg,
      ...(z.mechanism ? { mechanism: z.mechanism } : {}),
    })),
    globalConstraints: C(p.globalConstraints),
    useDefaultConstraints: p.useDefaultConstraints,
    idealStartingState: { velocityIn: p.idealStartingState.velocityIn, rotationDeg: p.idealStartingState.rotationDeg },
    goalEndState: { velocityIn: p.goalEndState.velocityIn, rotationDeg: p.goalEndState.rotationDeg },
    reversed: p.reversed,
  };
  if (typeof p.holonomic === 'boolean') out.holonomic = p.holonomic;
  const source = pathSource(p);
  if (source) (out as KPathWithSource).source = source;
  return out;
}

export function canonicalAuto(a: KAuto): KAuto {
  return {
    version: 1,
    name: a.name,
    ...(a.folder ? { folder: a.folder } : {}),
    startingPose: a.startingPose ? { x: a.startingPose.x, y: a.startingPose.y, rotationDeg: a.startingPose.rotationDeg } : null,
    resetPose: a.resetPose !== false,
    command: cmd(a.command),
  };
}

function shapeOut(s: KKeepOutShape): KKeepOutShape {
  switch (s.type) {
    case 'rect':
      return { type: 'rect', cx: s.cx, cy: s.cy, w: s.w, h: s.h, rotationDeg: s.rotationDeg };
    case 'circle':
      return { type: 'circle', cx: s.cx, cy: s.cy, r: s.r };
    case 'polygon':
      return { type: 'polygon', points: s.points.map(P) };
  }
}

export function canonicalProject(p: KProject): KProject {
  const r = p.robot;
  const ff = p.controller.feedforward;
  const out: KProject = {
    version: 1,
    frame: p.frame,
    fieldPreset: p.fieldPreset,
    fieldSizeIn: p.fieldSizeIn,
    fieldTiles: p.fieldTiles,
    robot: {
      widthIn: r.widthIn,
      lengthIn: r.lengthIn,
      bumperIn: r.bumperIn,
      drivetrain: r.drivetrain,
      trackWidthIn: r.trackWidthIn,
      wheelbaseIn: r.wheelbaseIn,
      wheelDiameterIn: r.wheelDiameterIn,
      maxWheelSpeedIn: r.maxWheelSpeedIn,
      motor: r.motor ? { rpm: r.motor.rpm, gearRatio: r.motor.gearRatio } : null,
      massLb: r.massLb,
      moiLbIn2: r.moiLbIn2 ?? null,
      trackingOffset: { xIn: r.trackingOffset.xIn, yIn: r.trackingOffset.yIn },
      mechanisms: r.mechanisms.map((m) =>
        copyExtras(
          { name: m.name, xIn: m.xIn, yIn: m.yIn, headingDeg: m.headingDeg, ...(isObj(m.kinetic) ? { kinetic: jsonCopy(m.kinetic) } : {}) },
          m,
          mechanismKeys(m),
        ),
      ),
      ...(r.strafeMultiplier !== undefined && r.strafeMultiplier !== null ? { strafeMultiplier: r.strafeMultiplier } : {}),
      ...(r.provenance ? { provenance: provenanceOf(r.provenance) } : {}),
      ...(isCount(r.preload) ? { preload: r.preload } : {}),
      ...(isRobotEnvelope(r.envelope) ? { envelope: canonicalEnvelope(r.envelope) } : {}),
    },
    holonomic: p.holonomic,
    defaultConstraints: C(p.defaultConstraints),
    batteryScale: p.batteryScale,
    allianceFlip: p.allianceFlip,
    defaultAlliance: p.defaultAlliance,
    controller: copyExtras(
      {
        translation: { ...p.controller.translation },
        rotation: { ...p.controller.rotation },
        feedforward: { kV: ff.kV, kA: ff.kA, kStatic: ff.kStatic, ...(ff.units === 'volts' ? { units: 'volts' as const } : {}) },
      },
      p.controller,
      CONTROLLER_KEYS,
    ),
    linkedWaypoints: Object.fromEntries(Object.entries(p.linkedWaypoints).map(([k, v]) => [k, P(v)])),
    keepOut: p.keepOut.map((k) => ({
      id: k.id,
      name: k.name,
      shape: shapeOut(k.shape),
      marginIn: k.marginIn,
      alliance: k.alliance,
      autoOnly: k.autoOnly,
      enabled: k.enabled,
      ...(k.source ? { source: k.source } : {}),
      ...(k.mirrorOf ? { mirrorOf: k.mirrorOf } : {}),
    })),
    wallMarginIn: p.wallMarginIn,
    collisionMode: p.collisionMode,
    ...(p.namedCommands && Object.keys(p.namedCommands).length ? { namedCommands: canonicalNamedCommands(p.namedCommands) } : {}),
  };
  copyExtras(out.robot, r, robotKeys(r));
  return copyExtras(out, p, PROJECT_KEYS);
}

function canonicalNamedCommands(named: Record<string, KNamedCommandInfo>): Record<string, KNamedCommandInfo> {
  const out: Record<string, KNamedCommandInfo> = {};
  for (const [k, v] of Object.entries(named)) define(out, k, canonicalNamedCommand(v));
  return out;
}

export const serializePath = (p: KPath): string => text(canonicalPath(p));
export const serializeAuto = (a: KAuto): string => text(canonicalAuto(a));
export const serializeProject = (p: KProject): string => text(canonicalProject(p));
/** A path or auto document as its file text, by kind. */
export const serializeDoc = (kind: FileKind, doc: KPath | KAuto): string => (kind === 'path' ? serializePath(doc as KPath) : serializeAuto(doc as KAuto));
