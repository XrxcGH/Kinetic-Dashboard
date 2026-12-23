// The writer shapes javaPatterns.ts edits, and the checks on the edits the renderer sends: a bad request throws, so the page
// shows one clear error.
import type { ArgStep, TargetEdit, TargetShape, ValueSite } from '../../shared/ipc';

/** The value types a target takes. */
export type Value = TargetEdit['value'];

/**
 * Picks one call among several of the same name: the call whose argument `index` is `value` (a number compares by
 * value, so 24 matches 24.0; text compares as code).  The FTCLib `lut.add(x, y)` rows are found by their x this way.
 * Optional on the callArgs shape and on a call site.
 */
export interface CallMatch {
  index: number;
  value: number | string;
}
export type CallSite = Extract<ValueSite, { at: 'call' }> & { match?: CallMatch };
export type CallArgsShape = Extract<TargetShape, { kind: 'callArgs' }> & { match?: CallMatch };
/**
 * Optional properties of the builderCall shape (Pedro 2.x): `enumType`, the type an enum value is written
 * with (`.forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.REVERSED)`), and `path`, the argument inside
 * the call (`.translationalPIDFCoefficients(new PIDFCoefficients(P, I, D, F))`; a first step named like the member is
 * the call's own argument, `.driveKalmanFilterParameters(6, 1)`).
 */
export type BuilderShape = Extract<TargetShape, { kind: 'builderCall' }> & { enumType?: string; path?: ArgStep[] };
/**
 * Optional properties of the getterSet shape (NextFTC `NextMecanumConfig`): `enumType`, the type an enum
 * value is written with when the code has none to keep (the code's own qualifier is kept, as for every enum shape), and
 * `receiver`, the variable the getter is called on (absent: any receiver, or none).  A shape without them finds the one
 * `<receiver>.<getter>().set(...)` call in the class.
 */
export type GetterSetShape = Extract<TargetShape, { kind: 'getterSet' }> & { enumType?: string; receiver?: string };

export const IDENT = /^[A-Za-z_$][\w$]*$/;
const QUALIFIED = /^(?:new\s+)?[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*$/;
const SHAPE_KINDS = new Set<TargetShape['kind']>([
  'staticField', 'instanceField', 'constructorArgs', 'factoryArgs', 'configVar', 'piecewiseLocal', 'enumConstant',
  'encoderConstant', 'setDirection', 'constructorAssignment', 'lineReplace', 'callArgs', 'getterSet', 'builderCall',
]);

function fail(what: string, msg: string): never {
  throw new Error(`${what} ${msg}`);
}

function checkIdent(v: unknown, what: string): string {
  if (typeof v !== 'string' || !IDENT.test(v)) fail(what, 'must be a Java name');
  return v;
}

function checkOptIdent(v: unknown, what: string): string | undefined {
  return v === undefined ? undefined : checkIdent(v, what);
}

function checkQualified(v: unknown, what: string): string {
  if (typeof v !== 'string' || !QUALIFIED.test(v.trim())) fail(what, 'must be a (qualified) Java name');
  return v.trim();
}

function checkIndex(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 64) fail(what, 'must be a whole number from 0 to 64');
  return v;
}

function checkPath(v: unknown, what: string, required = false): ArgStep[] | undefined {
  if (v === undefined && !required) return undefined;
  if (!Array.isArray(v) || (required && v.length === 0) || v.length > 8) fail(what, required ? 'must list 1 to 8 steps' : 'must list at most 8 steps');
  return v.map((s, i) => {
    if (!s || typeof s !== 'object') fail(`${what}[${i}]`, 'is not an object');
    const o = s as ArgStep;
    return { call: checkQualified(o.call, `${what}[${i}].call`), index: checkIndex(o.index, `${what}[${i}].index`) };
  });
}

function checkSite(v: unknown, what: string): ValueSite {
  if (!v || typeof v !== 'object') fail(what, 'is not an object');
  const o = v as Record<string, unknown>;
  switch (o.at) {
    case 'field':
      if (o.static !== undefined && typeof o.static !== 'boolean') fail(`${what}.static`, 'must be true or false');
      return o.static === undefined ? { at: 'field' } : { at: 'field', static: o.static as boolean };
    case 'configVar':
      return o.configType === undefined ? { at: 'configVar' } : { at: 'configVar', configType: checkQualified(o.configType, `${what}.configType`) };
    case 'assignment':
      return { at: 'assignment', method: checkOptIdent(o.method, `${what}.method`) };
    case 'call': {
      const site: CallSite = { at: 'call', receiver: checkOptIdent(o.receiver, `${what}.receiver`), index: checkIndex(o.index, `${what}.index`) };
      if (o.match !== undefined) site.match = checkMatch(o.match, `${what}.match`);
      return site;
    }
    default:
      fail(`${what}.at`, 'must be field, configVar, assignment, or call');
  }
}

function checkMatch(v: unknown, what: string): CallMatch {
  if (!v || typeof v !== 'object') fail(what, 'is not an object');
  const o = v as Record<string, unknown>;
  const index = checkIndex(o.index, `${what}.index`);
  if (typeof o.value === 'number' && Number.isFinite(o.value)) return { index, value: o.value };
  if (typeof o.value === 'string' && o.value.trim() && !/[\r\n;]/.test(o.value)) return { index, value: o.value.trim() };
  fail(`${what}.value`, 'must be a finite number or one line of code');
}

function checkShape(v: unknown, what: string): TargetShape {
  if (!v || typeof v !== 'object') fail(what, 'is not an object');
  const o = v as Record<string, unknown>;
  const kind = o.kind as TargetShape['kind'];
  if (!SHAPE_KINDS.has(kind)) fail(`${what}.kind`, `is not a writer shape: ${JSON.stringify(o.kind)}`);
  switch (kind) {
    case 'staticField':
    case 'instanceField':
      return { kind, path: checkPath(o.path, `${what}.path`) };
    case 'constructorArgs':
    case 'factoryArgs':
      return { kind, site: checkSite(o.site, `${what}.site`), path: checkPath(o.path, `${what}.path`, true)! };
    case 'configVar':
      return { kind, configType: o.configType === undefined ? undefined : checkQualified(o.configType, `${what}.configType`), path: checkPath(o.path, `${what}.path`) };
    case 'piecewiseLocal': {
      const role = o.role;
      if (role !== 'secondary' && role !== 'primary' && role !== 'threshold') fail(`${what}.role`, 'must be secondary, primary, or threshold');
      return { kind, site: checkSite(o.site, `${what}.site`), role, gain: checkPath(o.gain, `${what}.gain`) };
    }
    case 'enumConstant':
      return { kind, site: checkSite(o.site, `${what}.site`), enumType: checkQualified(o.enumType, `${what}.enumType`), path: checkPath(o.path, `${what}.path`) };
    case 'encoderConstant':
      return { kind, site: checkSite(o.site, `${what}.site`), path: checkPath(o.path, `${what}.path`) };
    case 'setDirection':
      return {
        kind,
        method: checkOptIdent(o.method, `${what}.method`),
        enumType: o.enumType === undefined ? undefined : checkQualified(o.enumType, `${what}.enumType`),
        defaultValue: checkOptIdent(o.defaultValue, `${what}.defaultValue`),
      };
    case 'constructorAssignment':
      return {
        kind,
        method: checkOptIdent(o.method, `${what}.method`),
        enumType: o.enumType === undefined ? undefined : checkQualified(o.enumType, `${what}.enumType`),
        path: checkPath(o.path, `${what}.path`),
      };
    case 'lineReplace':
      return { kind, site: checkSite(o.site, `${what}.site`) };
    case 'callArgs': {
      const shape: CallArgsShape = { kind, receiver: checkOptIdent(o.receiver, `${what}.receiver`), index: checkIndex(o.index, `${what}.index`), path: checkPath(o.path, `${what}.path`) };
      if (o.match !== undefined) shape.match = checkMatch(o.match, `${what}.match`);
      return shape;
    }
    case 'getterSet': {
      const shape: GetterSetShape = { kind, getter: checkIdent(o.getter, `${what}.getter`) };
      if (o.enumType !== undefined) shape.enumType = checkQualified(o.enumType, `${what}.enumType`);
      if (o.receiver !== undefined) shape.receiver = checkIdent(o.receiver, `${what}.receiver`);
      return shape;
    }
    case 'builderCall': {
      const shape: BuilderShape = { kind, builder: checkQualified(o.builder, `${what}.builder`) };
      if (o.enumType !== undefined) shape.enumType = checkQualified(o.enumType, `${what}.enumType`);
      if (o.path !== undefined) shape.path = checkPath(o.path, `${what}.path`);
      return shape;
    }
  }
}

function checkValue(v: unknown, what: string): Value {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) fail(what, 'must be a finite number');
    return v;
  }
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  fail(what, 'must be a number, true or false, or a string');
}

/** Checks source.writeTargets' edits argument and returns clean copies; throws an Error the UI can show. */
export function checkTargetEdits(v: unknown): TargetEdit[] {
  if (!Array.isArray(v)) throw new Error('edits must be an array');
  if (v.length > 500) throw new Error('edits: at most 500 per call');
  return v.map((e, i) => {
    const w = `edits[${i}]`;
    if (!e || typeof e !== 'object') fail(w, 'is not an object');
    const o = e as Record<string, unknown>;
    if (typeof o.file !== 'string' || !o.file.trim() || o.file.includes('\0')) fail(`${w}.file`, 'must be a file path');
    if (!Array.isArray(o.classChain) || o.classChain.length === 0) fail(`${w}.classChain`, 'must list the classes, outer first');
    const classChain = o.classChain.map((c, j) => checkIdent(c, `${w}.classChain[${j}]`));
    const shape = checkShape(o.shape, `${w}.shape`);
    const value = checkValue(o.value, `${w}.value`);
    const out: TargetEdit = { file: o.file, classChain, member: checkIdent(o.member, `${w}.member`), shape, value };
    if (o.id !== undefined) out.id = String(o.id);
    if (o.lastWritten !== undefined) out.lastWritten = checkValue(o.lastWritten, `${w}.lastWritten`);
    if (o.replaceableDefaults !== undefined) {
      if (!Array.isArray(o.replaceableDefaults) || o.replaceableDefaults.some((d) => typeof d !== 'string')) fail(`${w}.replaceableDefaults`, 'must be a list of strings');
      out.replaceableDefaults = o.replaceableDefaults as string[];
    }
    if (o.comment !== undefined) {
      if (typeof o.comment !== 'string' || /[\r\n]/.test(o.comment) || o.comment.length > 200) fail(`${w}.comment`, 'must be one line of at most 200 characters');
      out.comment = o.comment.trim();
    }
    if (o.ownership !== undefined) {
      if (o.ownership !== 'keepYours' && o.ownership !== 'useKinetic') fail(`${w}.ownership`, 'must be keepYours or useKinetic');
      out.ownership = o.ownership;
    }
    return out;
  });
}
