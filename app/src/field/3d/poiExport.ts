// POI export (item 8 plan S22; ROBOT3D-SPEC §2 "Export"): the CAD-measured points of interest used in team code, three
// ways. The 3D Field page's Export points section (pages/field3d/PoiExportDialog.tsx) shows each one in a dialog with a
// preview first; this file is the pure part.
//
// 1. Copy as Java (`poisJava`): one class of constants, UPPER_SNAKE names made from each point's name (unique, valid
//    Java identifiers), X/Y/Z in inches and yaw/pitch/roll in degrees, and HFOV/VFOV for cameras. Numbers use fixed
//    decimals and no locale formatting, so a desktop test can read them (QB-G27). Each point's comment names
//    `KineticRobot.poi("<name>")`, the way to read the same values from robot3d.json at run time.
// 2. Write to tunables (`matchTunables`): suggests which of the robot's numeric tunables takes which point axis, from
//    the point's name (or its type word) and an axis keyword in the field's name: FORWARD or X, LEFT or Y, HEIGHT, UP,
//    or Z, YAW, PITCH, and ROLL; RIGHT, BACK, and DOWN are the same axes negated. Units come from the field's metadata,
//    else from a unit word in its name (IN, MM, CM, M, DEG, RAD), else inches or degrees, marked as assumed. Nothing is
//    picked for the person: the page shows each suggestion as a row they tick. `hints` is the seam for the template
//    map (kinetic.template.json targets that carry `poi`, TEMPLATE-SPEC C2; item 9 S17c `templateTunableHints`): a
//    hint names the field and the point and wins over the name rules for that field, and its rows come first.
// 3. Auto Builder mechanism points (`planMechanismPoints`, `applyMechanismPoints`): C10, frame-center point = POI +
//    trackingOffset and heading = POI yaw. Height, pitch, and roll are dropped. A point updates the mechanism of the
//    same name (case-insensitive): only xIn, yIn, and headingDeg change, and the entry's `kinetic` object and unknown
//    keys stay. A point with no mechanism of its name is added only when the person ticks it.
//
// A point on an articulated component (`Poi.component`) exports its offset at the component's zero (ROBOT3D-SPEC §2
// KineticRobot.poi caveat, QB-G5); `COMPONENT_NOTE` says so in each preview.
//
// Layer rule (item 8 plan risk 7, C11): pure and node-importable. It imports nothing from autobuilder/ or pages/; only
// type imports from protocol.ts, and the shared robot3d modules at run time.
import type { KMechanism, TunableField, TunableGroup } from '../../../shared/protocol.ts';
import { POI_TYPE_LABEL, type Poi, type PoiType } from '../../../shared/robot3d.ts';
import { poiToMechanism, type TrackingOffset } from '../../../shared/robot3dFrames.ts';

// ------------------------------------------------------------------------------------------------ shared words

/** The words each preview shows when a point rides on a component. */
export const COMPONENT_NOTE = 'Points on a moving part export their offset with that part at its zero.';

/** The points that ride on a component (their offsets hold at the component's zero only). */
export function componentPois(pois: readonly Poi[]): Poi[] {
  return pois.filter((p) => typeof p.component === 'string' && p.component.trim() !== '');
}

/** A number with fixed decimals, no locale, and no "-0" (for the Java text and the previews). */
export function fixed(v: number, decimals = 3): string {
  const s = (Number.isFinite(v) ? v : 0).toFixed(decimals);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}

/** Rounds to `decimals` places, with no -0. */
export function roundTo(v: number, decimals = 4): number {
  const f = 10 ** decimals;
  const r = Math.round(v * f) / f;
  return r === 0 ? 0 : r;
}

// ------------------------------------------------------------------------------------------------ 1. Copy as Java

/** The class the snippet declares (pasted inside the team's constants class, so `static` is allowed). */
export const JAVA_CLASS_NAME = 'RobotPoints';

/** The decimals of every number in the snippet. */
export const JAVA_DECIMALS = 3;

/** The constant name endings, in the order they are written (cameras add the last two). */
export const JAVA_SUFFIXES = ['X_IN', 'Y_IN', 'Z_IN', 'YAW_DEG', 'PITCH_DEG', 'ROLL_DEG', 'HFOV_DEG', 'VFOV_DEG'] as const;

/**
 * Java keywords and literals. An UPPER_SNAKE name can never be one (Java is case-sensitive and these are lowercase), and
 * every constant also ends in a suffix; the list keeps the rule explicit for any later lowercase use.
 */
export const JAVA_RESERVED: ReadonlySet<string> = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double else enum extends final ' +
    'finally float for goto if implements import instanceof int interface long native new package private protected ' +
    'public return short static strictfp super switch synchronized this throw throws transient try void volatile while ' +
    'true false null var record yield sealed permits _'
  ).split(' '),
);

/**
 * The UPPER_SNAKE stem for a point's name: words split at spaces, punctuation, and lowercase-to-uppercase changes ("3A"
 * stays one word), accents dropped, and anything else that is not A to Z or 0 to 9 becomes a word break. A stem that
 * would start with a digit gets "POI_" in front; an empty one is "POI".
 */
export function javaStem(name: string): string {
  const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const split = plain.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2');
  let stem = split
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!stem) stem = 'POI';
  if (/^[0-9]/.test(stem)) stem = `POI_${stem}`;
  if (JAVA_RESERVED.has(stem)) stem = `${stem}_POI`;
  return stem;
}

/** A valid Java identifier (letters, digits, _ and $; not starting with a digit; not reserved). */
export function isJavaIdentifier(s: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s) && !JAVA_RESERVED.has(s);
}

/** One stem per point, in order, unique: a repeated stem gets _2, _3, ... */
export function javaStems(pois: readonly Pick<Poi, 'name'>[]): string[] {
  const used = new Set<string>();
  return pois.map((p) => {
    const base = javaStem(p.name);
    let stem = base;
    for (let n = 2; used.has(stem); n++) stem = `${base}_${n}`;
    used.add(stem);
    return stem;
  });
}

/** Text for a // comment: one line, and a backslash doubled so no \u escape can act in the Java source. */
export function javaCommentText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
}

/** A Java string literal's body: backslash, quote, and control characters escaped. */
export function javaStringText(s: string): string {
  return s.replace(/[\\"\u0000-\u001f\u007f\u2028\u2029]/g, (c) => {
    if (c === '\\') return '\\\\';
    if (c === '"') return '\\"';
    if (c === '\n') return '\\n';
    if (c === '\r') return '\\r';
    if (c === '\t') return '\\t';
    return `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
}

/** One constant of the snippet. */
export interface JavaConstant {
  /** The point's id. */
  poiId: string;
  name: string;
  value: number;
}

/** Every constant the snippet declares, in order (a test and the dialog read these). */
export function javaConstants(pois: readonly Poi[]): JavaConstant[] {
  const stems = javaStems(pois);
  const out: JavaConstant[] = [];
  pois.forEach((p, i) => {
    const s = stems[i];
    const values: [string, number][] = [
      ['X_IN', p.xIn],
      ['Y_IN', p.yIn],
      ['Z_IN', p.zIn],
      ['YAW_DEG', p.yawDeg],
      ['PITCH_DEG', p.pitchDeg],
      ['ROLL_DEG', p.rollDeg],
    ];
    if (p.type === 'camera' && p.camera) values.push(['HFOV_DEG', p.camera.hfovDeg], ['VFOV_DEG', p.camera.vfovDeg]);
    for (const [suffix, value] of values) out.push({ poiId: p.id, name: `${s}_${suffix}`, value });
  });
  return out;
}

/** The comment line above a point's constants: its name, type, component, and the KineticRobot alternative. */
function pointComment(p: Poi): string {
  const name = p.name.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
  const type = (POI_TYPE_LABEL[p.type as PoiType] ?? p.type).toLowerCase();
  const parts = name.toLowerCase() === type ? [] : [type];
  if (componentPois([p]).length) parts.push(`on ${p.component as string} at its zero`);
  const about = parts.length ? ` (${javaCommentText(parts.join(', '))})` : '';
  return `// ${javaCommentText(name)}${about}: KineticRobot.poi("${javaStringText(name)}")`;
}

/**
 * The Java snippet: a header (where the points came from, the robot frame, units, and the run-time alternative), then
 * one class of `public static final double` constants. Stable for the same points (golden in the tests).
 */
export function poisJava(modelName: string, pois: readonly Poi[]): string {
  const model = javaCommentText(modelName);
  const lines = [
    `// Points of interest from the Kinetic 3D Field${model ? `, robot model "${model}"` : ''}.`,
    '// Robot frame: origin at the tracking point, +X forward, +Y left, +Z up. Inches and degrees.',
    '// Each point can also be read at run time from robot3d.json with KineticRobot.poi("<name>").',
  ];
  if (componentPois(pois).length) lines.push(`// ${COMPONENT_NOTE}`);
  lines.push(`public static final class ${JAVA_CLASS_NAME} {`);
  const constants = javaConstants(pois);
  pois.forEach((p, i) => {
    if (i) lines.push('');
    lines.push(`    ${pointComment(p)}`);
    for (const c of constants) if (c.poiId === p.id) lines.push(`    public static final double ${c.name} = ${fixed(c.value, JAVA_DECIMALS)};`);
  });
  lines.push('}');
  return lines.join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ 2. tunables

export type PoiAxis = 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'roll';

export const POI_AXES: readonly PoiAxis[] = ['x', 'y', 'z', 'yaw', 'pitch', 'roll'];

/** The axis names the dialog shows. */
export const POI_AXIS_LABEL: Record<PoiAxis, string> = { x: 'X', y: 'Y', z: 'Z', yaw: 'Yaw', pitch: 'Pitch', roll: 'Roll' };

export type LengthUnit = 'in' | 'mm' | 'cm' | 'm';
export type AngleUnit = 'deg' | 'rad';
export type ExportUnit = LengthUnit | AngleUnit;

export const LENGTH_UNITS: readonly LengthUnit[] = ['in', 'mm', 'cm', 'm'];
export const ANGLE_UNITS: readonly AngleUnit[] = ['deg', 'rad'];

/** The unit words the dialog shows. */
export const UNIT_LABEL: Record<ExportUnit, string> = { in: 'in', mm: 'mm', cm: 'cm', m: 'm', deg: 'deg', rad: 'rad' };

export function isAngleAxis(axis: PoiAxis): boolean {
  return axis === 'yaw' || axis === 'pitch' || axis === 'roll';
}

/** The units an axis can be written in. */
export function unitsFor(axis: PoiAxis): readonly ExportUnit[] {
  return isAngleAxis(axis) ? ANGLE_UNITS : LENGTH_UNITS;
}

/** Axis keywords in a field's name: the axis, and whether the name points the other way (RIGHT, BACK, DOWN). */
export const AXIS_KEYWORDS: Readonly<Record<string, { axis: PoiAxis; negate: boolean }>> = {
  X: { axis: 'x', negate: false },
  FORWARD: { axis: 'x', negate: false },
  BACK: { axis: 'x', negate: true },
  Y: { axis: 'y', negate: false },
  LEFT: { axis: 'y', negate: false },
  RIGHT: { axis: 'y', negate: true },
  Z: { axis: 'z', negate: false },
  HEIGHT: { axis: 'z', negate: false },
  UP: { axis: 'z', negate: false },
  DOWN: { axis: 'z', negate: true },
  YAW: { axis: 'yaw', negate: false },
  PITCH: { axis: 'pitch', negate: false },
  ROLL: { axis: 'roll', negate: false },
};

/** Unit words in a field's name. */
const NAME_UNITS: Readonly<Record<string, ExportUnit>> = {
  IN: 'in', INCH: 'in', INCHES: 'in', MM: 'mm', CM: 'cm', M: 'm', METER: 'm', METERS: 'm', METRE: 'm', METRES: 'm',
  DEG: 'deg', DEGREE: 'deg', DEGREES: 'deg', RAD: 'rad', RADIAN: 'rad', RADIANS: 'rad',
};

/** Words that mark a field as something other than an offset (a camera's image size or field of view). */
const NOT_OFFSET = new Set(['PX', 'PIXEL', 'PIXELS', 'RES', 'RESOLUTION', 'IMAGE', 'WIDTH', 'FOV', 'HFOV', 'VFOV']);

/** Words of each point type that a field or group may use for it (a camera is often named for its kind). */
const TYPE_WORDS: Readonly<Record<string, readonly string[]>> = {
  camera: ['CAMERA', 'CAM', 'LIMELIGHT', 'WEBCAM', 'VISION'],
  intake: ['INTAKE'],
  shooterExit: ['SHOOTER', 'LAUNCHER'],
  sensor: ['SENSOR'],
  wheel: ['WHEEL'],
  centerOfMass: ['COM', 'MASS'],
  custom: [],
};

/** Upper-case words of a Java or TypeScript name: underscores, punctuation, and camelCase split. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
}

/** The unit of the metadata's `units` text, or null when it names none of these. */
export function unitOfText(text: string | undefined): ExportUnit | null {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return null;
  const table: Record<string, ExportUnit> = {
    in: 'in', inch: 'in', inches: 'in', '"': 'in', mm: 'mm', millimeter: 'mm', millimeters: 'mm', millimetre: 'mm', millimetres: 'mm',
    cm: 'cm', centimeter: 'cm', centimeters: 'cm', centimetre: 'cm', centimetres: 'cm', m: 'm', meter: 'm', meters: 'm', metre: 'm', metres: 'm',
    deg: 'deg', degree: 'deg', degrees: 'deg', '°': 'deg', rad: 'rad', radian: 'rad', radians: 'rad',
  };
  return table[t] ?? null;
}

/** A field the export can write: a numeric, single-value tunable. */
export type TunableTarget = Pick<TunableField, 'id' | 'group' | 'name' | 'className' | 'type'> & Partial<Pick<TunableField, 'units' | 'label'>>;

const NUMERIC = new Set(['double', 'float', 'int', 'long', 'short', 'byte']);
const WHOLE = new Set(['int', 'long', 'short', 'byte']);

/** The numeric, single-value fields of the robot's tunable groups, in their order. */
export function numericTunables(groups: readonly Pick<TunableGroup, 'fields'>[]): TunableTarget[] {
  const out: TunableTarget[] = [];
  for (const g of groups) for (const f of g.fields) if (NUMERIC.has(f.type)) out.push(f);
  return out;
}

/**
 * A hint from the template map (later, lane tpl-mechmap): the field (its id "<Group>.<FIELD>" or its bare name), the
 * point by name, and optionally the axis, units, and sign. A hint wins over the name rules for its field.
 */
export interface TunableHint {
  field: string;
  poi: string;
  axis?: PoiAxis;
  unit?: ExportUnit;
  negate?: boolean;
}

/** Why a suggestion was made, strongest first. */
export type TunableMatchReason = 'hint' | 'name' | 'group' | 'type';

/** One suggested row: write this point axis into this field. Nothing here is chosen for the person. */
export interface TunableSuggestion {
  field: TunableTarget;
  poiId: string;
  poiName: string;
  axis: PoiAxis;
  /** The field's name points the other way (RIGHT, BACK, DOWN), so the value is negated. */
  negate: boolean;
  unit: ExportUnit;
  /** Where the unit came from: the field's metadata, a word in its name, a hint, or assumed (inches or degrees). */
  unitFrom: 'metadata' | 'name' | 'hint' | 'assumed';
  reason: TunableMatchReason;
}

const REASON_SCORE: Record<TunableMatchReason, number> = { hint: 4, name: 3, group: 2, type: 1 };

/** The axis a field's name gives (null when none, or when it names two different axes). */
export function fieldAxis(words: readonly string[]): { axis: PoiAxis; negate: boolean } | null {
  const found = words.map((w) => AXIS_KEYWORDS[w]).filter(Boolean);
  if (!found.length) return null;
  const axis = found[0].axis;
  if (found.some((f) => f.axis !== axis)) return null;
  // RIGHT with LEFT, or the like: the name is not clear about the sign
  if (found.some((f) => f.negate !== found[0].negate)) return null;
  return found[0];
}

/** `words` with one of each of `remove` taken out (RIGHT_CAMERA_RIGHT keeps one RIGHT for "Right camera"). */
function without(words: readonly string[], remove: readonly string[]): string[] {
  const rest = words.slice();
  for (const w of remove) {
    const i = rest.indexOf(w);
    if (i >= 0) rest.splice(i, 1);
  }
  return rest;
}

/**
 * How a point matches a field: by its name in the field's name, in the group's name, by its type word, or not at all.
 * `rest` is the field's words left once the point's words are taken out, so a point named "Left camera" keeps LEFT out of
 * the axis words of LEFT_CAMERA_X_IN; `words` counts the point's words found, so the longer name wins a tie.
 */
function poiMatch(p: Poi, fieldWords: readonly string[], groupWords: readonly string[]): { reason: Exclude<TunableMatchReason, 'hint'>; rest: string[]; words: number } | null {
  const own = nameWords(p.name);
  if (own.length && own.every((w) => fieldWords.includes(w))) return { reason: 'name', rest: without(fieldWords, own), words: own.length };
  if (own.length && own.every((w) => fieldWords.includes(w) || groupWords.includes(w))) {
    return { reason: 'group', rest: without(fieldWords, own), words: own.length };
  }
  const typeWords = TYPE_WORDS[p.type] ?? [];
  if (typeWords.some((w) => fieldWords.includes(w) || groupWords.includes(w))) return { reason: 'type', rest: fieldWords.filter((w) => !typeWords.includes(w)), words: 0 };
  return null;
}

/** The unit for a field: metadata, else a unit word in its name, else inches or degrees (assumed). */
function fieldUnit(f: TunableTarget, words: readonly string[], axis: PoiAxis): { unit: ExportUnit; unitFrom: TunableSuggestion['unitFrom'] } | null {
  const allowed = unitsFor(axis);
  const meta = unitOfText(f.units);
  if (f.units && f.units.trim()) {
    // metadata that names another kind of unit (ticks, volts, or inches on an angle) rules the field out
    return meta && allowed.includes(meta) ? { unit: meta, unitFrom: 'metadata' } : null;
  }
  const fromName = words.map((w) => NAME_UNITS[w]).filter((u): u is ExportUnit => !!u && allowed.includes(u));
  if (fromName.length) return { unit: fromName[fromName.length - 1], unitFrom: 'name' };
  return { unit: isAngleAxis(axis) ? 'deg' : 'in', unitFrom: 'assumed' };
}

function findPoiByName(pois: readonly Poi[], name: string): Poi | undefined {
  const n = name.trim().toLowerCase();
  return pois.find((p) => p.name.trim().toLowerCase() === n);
}

/**
 * Suggests which tunable takes which point axis: at most one suggestion per field, in the fields' order. A field needs
 * a point that matches it (by hint, its name, its group, or its type word, best first; then the longer name; then the
 * earlier point) and one clear axis keyword among the words the point's name leaves. Fields of an image size or field
 * of view are left out.
 */
export function matchTunables(pois: readonly Poi[], fields: readonly TunableTarget[], hints: readonly TunableHint[] = []): TunableSuggestion[] {
  const out: TunableSuggestion[] = [];
  for (const f of fields) {
    if (!NUMERIC.has(f.type)) continue;
    const words = nameWords(f.name);
    const groupWords = nameWords(f.group.split('.').pop() ?? '');
    const hint = hints.find((h) => h.field === f.id || h.field === f.name);
    if (hint) {
      const p = findPoiByName(pois, hint.poi);
      const own = p ? nameWords(p.name) : [];
      const rest = without(words, own);
      const named = fieldAxis(rest);
      const axis = hint.axis ?? named?.axis;
      if (p && axis) {
        const u = hint.unit && unitsFor(axis).includes(hint.unit) ? { unit: hint.unit, unitFrom: 'hint' as const } : fieldUnit(f, rest, axis);
        if (u) {
          out.push({ field: f, poiId: p.id, poiName: p.name, axis, negate: hint.negate ?? (hint.axis ? false : !!named?.negate), ...u, reason: 'hint' });
          continue;
        }
      }
    }
    let best: { p: Poi; reason: Exclude<TunableMatchReason, 'hint'>; words: number; axis: { axis: PoiAxis; negate: boolean }; unit: NonNullable<ReturnType<typeof fieldUnit>> } | null = null;
    for (const p of pois) {
      const m = poiMatch(p, words, groupWords);
      if (!m || m.rest.some((w) => NOT_OFFSET.has(w))) continue;
      const ax = fieldAxis(m.rest);
      if (!ax) continue;
      const unit = fieldUnit(f, m.rest, ax.axis);
      if (!unit) continue;
      const better = !best || REASON_SCORE[m.reason] > REASON_SCORE[best.reason] || (REASON_SCORE[m.reason] === REASON_SCORE[best.reason] && m.words > best.words);
      if (better) best = { p, reason: m.reason, words: m.words, axis: ax, unit };
    }
    if (!best) continue;
    out.push({ field: f, poiId: best.p.id, poiName: best.p.name, axis: best.axis.axis, negate: best.axis.negate, ...best.unit, reason: best.reason });
  }
  return out;
}

/**
 * A starter-template map entry that may place a point (kinetic.template.json, TEMPLATE-SPEC C2; lib/templateProject.ts
 * TemplateTarget has these keys).  Only the keys the hints read, so this file needs no import from the loader.
 */
export interface TemplatePoiTarget {
  classChain: readonly string[];
  member: string;
  poi?: string;
  units?: string;
  label?: string;
  note?: string;
  runtime?: { path: string };
}

/** A hint from the template map, with the entry's own words for the row (its label and its note, when it has them). */
export interface TemplateTunableHint extends TunableHint {
  label?: string;
  note?: string;
}

/** The tunable a map entry names: its runtime path (className with `$` as `.`, then the name), else its class chain and member as the id. */
function sameField(t: TemplatePoiTarget, f: TunableTarget): boolean {
  if (t.runtime?.path && f.className && `${f.className.replace(/\$/g, '.')}.${f.name}` === t.runtime.path) return true;
  return f.id === [...t.classChain, t.member].join('.');
}

/**
 * The template seam of `matchTunables` (item 9 S17c): one hint per robot tunable that a map entry with `poi` names, for
 * that point by name, with the entry's units when they are a length or an angle.  The axis and sign still come from
 * the field's name (CAMERA_RIGHT_IN is Y, negated), so a hint never guesses one.  Fields no entry names get none.
 */
export function templateTunableHints(targets: readonly TemplatePoiTarget[], fields: readonly TunableTarget[]): TemplateTunableHint[] {
  const out: TemplateTunableHint[] = [];
  for (const t of targets) {
    const poi = typeof t.poi === 'string' ? t.poi.trim() : '';
    if (!poi) continue;
    const f = fields.find((x) => sameField(t, x));
    if (!f || out.some((h) => h.field === f.id)) continue;
    const hint: TemplateTunableHint = { field: f.id, poi };
    const unit = unitOfText(t.units);
    if (unit) hint.unit = unit;
    if (t.label?.trim()) hint.label = t.label.trim();
    if (t.note?.trim()) hint.note = t.note.trim();
    out.push(hint);
  }
  return out;
}

/** The suggestions with the template map's rows first (each part keeps the fields' order). */
export function hintsFirst(suggestions: readonly TunableSuggestion[]): TunableSuggestion[] {
  return [...suggestions.filter((s) => s.reason === 'hint'), ...suggestions.filter((s) => s.reason !== 'hint')];
}

/** A point's value on an axis, in inches or degrees. */
export function poiAxisValue(p: Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'rollDeg'>, axis: PoiAxis): number {
  switch (axis) {
    case 'x':
      return p.xIn;
    case 'y':
      return p.yIn;
    case 'z':
      return p.zIn;
    case 'yaw':
      return p.yawDeg;
    case 'pitch':
      return p.pitchDeg;
    default:
      return p.rollDeg;
  }
}

/** Inches or degrees in `unit`. */
export function convertUnit(v: number, unit: ExportUnit): number {
  switch (unit) {
    case 'mm':
      return v * 25.4;
    case 'cm':
      return v * 2.54;
    case 'm':
      return v * 0.0254;
    case 'rad':
      return (v * Math.PI) / 180;
    default:
      return v;
  }
}

/**
 * The value written into a field: the point's axis value in the field's unit, negated when asked, rounded (whole
 * numbers for int, long, short, and byte fields; 4 decimals in inches, degrees, and millimeters, 6 in meters and
 * radians).
 */
export function tunableValue(p: Pick<Poi, 'xIn' | 'yIn' | 'zIn' | 'yawDeg' | 'pitchDeg' | 'rollDeg'>, axis: PoiAxis, negate: boolean, unit: ExportUnit, type: string): number {
  const v = convertUnit(poiAxisValue(p, axis), unit) * (negate ? -1 : 1);
  if (WHOLE.has(type)) {
    const r = Math.round(v);
    return r === 0 ? 0 : r;
  }
  return roundTo(v, unit === 'm' || unit === 'rad' ? 6 : 4);
}

/** True for int, long, short, and byte fields (the value is rounded to a whole number). */
export function isWholeType(type: string): boolean {
  return WHOLE.has(type);
}

// ------------------------------------------------------------------------------------------------ 3. mechanism points

/** One row of the mechanism points preview. */
export interface MechanismPointRow {
  poiId: string;
  poiName: string;
  /** The index in robot.mechanisms of the entry of the same name, or -1 (a new entry when ticked). */
  index: number;
  /** The entry's name as the project has it ('' for a new one). */
  mechanismName: string;
  before: { xIn: number; yIn: number; headingDeg: number } | null;
  after: { xIn: number; yIn: number; headingDeg: number };
  /** An existing entry already holds these values. */
  same: boolean;
  /** The point rides on a component (its offset is at the component's zero). */
  component: string | null;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The preview: one row per point, its frame-center point (C10: POI + trackingOffset, heading = POI yaw; 4 decimals), and
 * the mechanism of the same name (case-insensitive; the first when two share it), if any.
 */
export function planMechanismPoints(pois: readonly Poi[], mechanisms: readonly Pick<KMechanism, 'name' | 'xIn' | 'yIn' | 'headingDeg'>[], trackingOffset: TrackingOffset): MechanismPointRow[] {
  return pois.map((p) => {
    const m = poiToMechanism(p, trackingOffset);
    const after = { xIn: roundTo(m.xIn), yIn: roundTo(m.yIn), headingDeg: roundTo(m.headingDeg) };
    const index = mechanisms.findIndex((e) => sameName(e.name, p.name));
    const e = index >= 0 ? mechanisms[index] : null;
    const before = e ? { xIn: e.xIn, yIn: e.yIn, headingDeg: e.headingDeg } : null;
    const same = !!before && before.xIn === after.xIn && before.yIn === after.yIn && before.headingDeg === after.headingDeg;
    const component = typeof p.component === 'string' && p.component.trim() ? p.component : null;
    return { poiId: p.id, poiName: p.name, index, mechanismName: e?.name ?? '', before, after, same, component };
  });
}

/**
 * The new robot.mechanisms: each chosen row with an entry updates only that entry's xIn, yIn, and headingDeg (its name,
 * `kinetic` object, and unknown keys stay), and each chosen row without one is added at the end as a plain entry with the
 * point's name. Rows not chosen change nothing. The input is not changed.
 */
export function applyMechanismPoints<M extends KMechanism>(mechanisms: readonly M[], rows: readonly MechanismPointRow[], chosen: ReadonlySet<string>): (M | KMechanism)[] {
  const out: (M | KMechanism)[] = mechanisms.slice();
  for (const r of rows) {
    if (!chosen.has(r.poiId)) continue;
    // matched again by name, so an entry moved or renamed since the preview is still found (or added)
    const index = out.findIndex((e) => sameName(e.name, r.poiName));
    if (index >= 0) out[index] = { ...out[index], xIn: r.after.xIn, yIn: r.after.yIn, headingDeg: r.after.headingDeg };
    else out.push({ name: r.poiName.trim(), xIn: r.after.xIn, yIn: r.after.yIn, headingDeg: r.after.headingDeg });
  }
  return out;
}

/** The rows chosen when the dialog opens: every point that updates an entry with new values; no new entries. */
export function defaultMechanismChoice(rows: readonly MechanismPointRow[]): Set<string> {
  return new Set(rows.filter((r) => r.index >= 0 && !r.same).map((r) => r.poiId));
}
