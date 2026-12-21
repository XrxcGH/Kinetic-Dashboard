// The writer pattern library (DRIVE-TUNING-SPEC §5.6; MECHANISM-TOOLS-SPEC §4.2.5 "writer engine and pattern library").
// Every Kinetic writer that edits a value in the team's Java code goes through here: Drive Tuning now, Mechanisms
// codegen later.  Built on the tokenizer and class lookup of javaSource.ts.  Rules:
//   - every edit is scoped by file + class chain + member, never by a name alone (Road Runner's localizers all have a
//     PARAMS with the same field names; Pedro's ConfigVars are bound by the config type, never by a local's name);
//   - only the value tokens change: comments, line endings (CRLF too), tabs, and spacing are kept, and a second run
//     changes nothing;
//   - a value that references another constant is never written; an expression is replaced only when the target lists
//     it as a replaceable default (`= inPerTick`, `Math.PI`); any other expression is "manual" with the text to type;
//   - "You changed this in code": the code differs from lastWritten and from the new value, so it is kept by default.
// Pure (no fs, no Electron): electron/ipc/source.ts reads and writes the files; tests/javaPatterns.test.mjs runs this
// module directly with Node's type stripping (so runtime imports carry the .ts suffix, and shared types are type-only).
// Kotlin files (INTEROP-SPEC §6.8, T25): applyTargetEdits(..., { language: 'kotlin' }) locates properties through
// kotlinSource.ts and writes the field, constructor or factory argument, enum, and call shapes; the FTCLib and
// SolversLib patterns of INTEROP-SPEC §4.7 are entries at the end of this file (FTCLIB_PATTERNS, ftclibTarget).
import type { ArgStep, TargetEdit, TargetEditResult, TargetShape, ValueSite } from '../../shared/ipc';
import { plural } from '../../shared/plural.ts';
import {
  classifyType,
  detectEol,
  findClassChain,
  formatDouble,
  formatFloat,
  formatScalar,
  isLiteral,
  javaString,
  lineOf,
  listFields,
  matchBracket,
  parseJavaNumber,
  tokenize,
} from './javaSource.ts';
import type { Body, FieldDecl, Tok } from './javaSource.ts';
import {
  constValMessage,
  findKotlinChain,
  findStaticProp,
  formatKotlinScalar,
  hasKotlinTemplate,
  instancePropMessage,
  kotlinFileBase,
  kotlinJvmName,
  kotlinString,
  listKotlinProps,
  tokenizeKotlin,
} from './kotlinSource.ts';
import type { KotlinBody, KotlinProp } from './kotlinSource.ts';

/** The marker of the dated comment line Kinetic keeps above a value it wrote (rule 8). */
export const KINETIC_COMMENT = '// Kinetic: ';

/** Default operand path of Controller.piecewise(...) (Pedro 3 translational): Controller.proportional(<kP>). */
const DEFAULT_GAIN: ArgStep[] = [{ call: 'Controller.proportional', index: 0 }];
const DEFAULT_DIRECTION_ENUM = 'DcMotorSimple.Direction';

type Status = TargetEditResult['status'];
type Value = TargetEdit['value'];
type Base = ReturnType<typeof classifyType>['base'];

/**
 * Picks one call among several of the same name: the call whose argument `index` is `value` (a number compares by
 * value, so 24 matches 24.0; text compares as code).  The FTCLib `lut.add(x, y)` rows are found by their x this way.
 * An optional property of the callArgs shape and of a call site; a shape without it behaves exactly as before.
 */
export interface CallMatch {
  index: number;
  value: number | string;
}
type CallSite = Extract<ValueSite, { at: 'call' }> & { match?: CallMatch };
type CallArgsShape = Extract<TargetShape, { kind: 'callArgs' }> & { match?: CallMatch };
/**
 * Optional properties of the builderCall shape (Pedro 2.x, item 10 W12): `enumType`, the type an enum value is written
 * with (`.forwardEncoderDirection(GoBildaPinpointDriver.EncoderDirection.REVERSED)`), and `path`, the argument inside
 * the call (`.translationalPIDFCoefficients(new PIDFCoefficients(P, I, D, F))`; a first step named like the member is
 * the call's own argument, `.driveKalmanFilterParameters(6, 1)`).  A shape without them behaves as before.
 */
type BuilderShape = Extract<TargetShape, { kind: 'builderCall' }> & { enumType?: string; path?: ArgStep[] };
/**
 * Optional properties of the getterSet shape (NextFTC `NextMecanumConfig`, item 11 S42): `enumType`, the type an enum
 * value is written with when the code has none to keep (the code's own qualifier is kept, as for every enum shape), and
 * `receiver`, the variable the getter is called on (absent: any receiver, or none).  A shape without them finds the one
 * `<receiver>.<getter>().set(...)` call in the class.
 */
type GetterSetShape = Extract<TargetShape, { kind: 'getterSet' }> & { enumType?: string; receiver?: string };

/** The language of the file a writer edits. */
export type SourceLanguage = 'java' | 'kotlin';

// ------------------------------------------------------------------------------------------------
// Input checks (the renderer's arguments; a bad request throws, so the page shows one clear error)
// ------------------------------------------------------------------------------------------------

const IDENT = /^[A-Za-z_$][\w$]*$/;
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

// ------------------------------------------------------------------------------------------------
// Token helpers
// ------------------------------------------------------------------------------------------------

interface Ctx {
  src: string;
  toks: Tok[];
  eol: string;
  /** A Kotlin file: tokens from tokenizeKotlin, properties from kotlinSource.ts, calls without `new`. */
  kotlin?: boolean;
  fileBase?: string;
  jvmName?: string;
}

function nextCode(toks: Tok[], i: number): number {
  for (let j = i + 1; j < toks.length; j++) if (toks[j].k !== 'com') return j;
  return -1;
}
function prevCode(toks: Tok[], i: number): number {
  for (let j = i - 1; j >= 0; j--) if (toks[j].k !== 'com') return j;
  return -1;
}
const tv = (toks: Tok[], i: number) => (i >= 0 && i < toks.length ? toks[i].v : '');

function lineStart(src: string, offset: number): number {
  const a = src.lastIndexOf('\n', offset - 1);
  return a < 0 ? 0 : a + 1;
}
function lineEnd(src: string, offset: number): number {
  let i = offset;
  while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
  return i;
}
function indentAt(src: string, offset: number): string {
  const ls = lineStart(src, offset);
  return /^[ \t]*/.exec(src.slice(ls, offset))?.[0] ?? '';
}

function rangeText(ctx: Ctx, a: number, b: number): string {
  return ctx.src.slice(ctx.toks[a].s, ctx.toks[b].e);
}

/** Whitespace and comments removed: the form two expressions are compared in. */
function squash(text: string): string {
  return tokenize(text)
    .filter((t) => t.k !== 'com')
    .map((t) => t.v)
    .join('');
}

/** Qualified name starting at token i (`a.b.c`): its segments and the last token index. */
function qualifiedAt(toks: Tok[], i: number): { segs: string[]; end: number } | null {
  if (i < 0 || toks[i]?.k !== 'id') return null;
  const segs = [toks[i].v];
  let end = i;
  for (;;) {
    const dot = nextCode(toks, end);
    const id = nextCode(toks, dot);
    if (tv(toks, dot) !== '.' || id < 0 || toks[id].k !== 'id') break;
    segs.push(toks[id].v);
    end = id;
  }
  return { segs, end };
}

/** One list is a suffix of the other (a.b.C matches C and b.C). */
function suffixMatch(a: string[], b: string[]): boolean {
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (!s.length) return false;
  return s.every((x, i) => x === l[l.length - s.length + i]);
}

function callSegs(call: string): { isNew: boolean; segs: string[] } {
  const t = call.trim();
  const isNew = /^new\s/.test(t);
  return { isNew, segs: t.replace(/^new\s+/, '').split('.').map((x) => x.trim()) };
}

/** Comma-separated arguments between the brackets open..close (token ranges, comments trimmed off the ends). */
function splitArgs(toks: Tok[], open: number, close: number): [number, number][] {
  const out: [number, number][] = [];
  let depth = 0;
  let start = -1;
  let last = -1;
  for (let i = open + 1; i < close; i++) {
    const t = toks[i];
    if (t.k === 'com') continue;
    if (t.k === 'op') {
      if (t.v === '(' || t.v === '[' || t.v === '{') depth++;
      else if (t.v === ')' || t.v === ']' || t.v === '}') depth--;
      else if (t.v === ',' && depth === 0) {
        out.push([start, last]);
        start = -1;
        continue;
      }
    }
    if (start < 0) start = i;
    last = i;
  }
  if (start >= 0) out.push([start, last]);
  return out;
}

interface CallInfo {
  isNew: boolean;
  segs: string[];
  open: number;
  close: number;
}

/** The call that is exactly the expression a..b: `new Q.Name<...>(args)` or `Q.name(args)`. */
function callAt(toks: Tok[], a: number, b: number): CallInfo | null {
  let i = a;
  let isNew = false;
  if (tv(toks, i) === 'new') {
    isNew = true;
    i = nextCode(toks, i);
  }
  const q = qualifiedAt(toks, i);
  if (!q) return null;
  let open = nextCode(toks, q.end);
  if (tv(toks, open) === '<') {
    let d = 0;
    for (; open >= 0 && open <= b; open = nextCode(toks, open)) {
      const v = toks[open].v;
      if (v === '<') d++;
      else if (v === '>') d--;
      else if (v === '>>') d -= 2;
      if (d <= 0) break;
    }
    open = nextCode(toks, open);
  }
  if (tv(toks, open) !== '(') return null;
  const close = matchBracket(toks, open);
  if (close !== b) return null;
  return { isNew, segs: q.segs, open, close };
}

function callMatches(c: CallInfo, want: string, kotlin = false): boolean {
  const w = callSegs(want);
  return (kotlin || c.isNew === w.isNew) && suffixMatch(c.segs, w.segs);
}

type Kind = 'literal' | 'name' | 'expr';

function isPlainLiteral(text: string): boolean {
  const t = text.trim();
  if (t === 'true' || t === 'false' || t === 'null') return true;
  if (/^"(?:[^"\\]|\\.)*"$/.test(t) || /^'(?:[^'\\]|\\.|\\u[0-9a-fA-F]{4})'$/.test(t)) return true;
  return !Number.isNaN(parseJavaNumber(t));
}

function isQualifiedName(toks: Tok[], a: number, b: number): boolean {
  const q = qualifiedAt(toks, a);
  return !!q && q.end === b && !['new', 'this', 'true', 'false', 'null'].includes(q.segs[0]);
}

function kindOf(ctx: Ctx, a: number, b: number): Kind {
  if (isPlainLiteral(rangeText(ctx, a, b))) return 'literal';
  return isQualifiedName(ctx.toks, a, b) ? 'name' : 'expr';
}

/** The value a literal stands for (number, boolean, or the raw text for strings and chars). */
function literalValue(text: string): Value | null {
  const t = text.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  const n = parseJavaNumber(t);
  if (!Number.isNaN(n)) return n;
  if (/^"(?:[^"\\]|\\.)*"$/.test(t)) {
    try {
      return JSON.parse(t.replace(/\\'/g, "'")) as string;
    } catch {
      return t;
    }
  }
  return t;
}

function sameValue(a: Value | null | undefined, b: Value | null | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
  return a === b;
}

/** A literal for a value with no declared type (an argument, a ConfigVar), in the style of `orig` when given. */
function formatUntyped(v: Value, orig?: string): string {
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return javaString(v);
  const o = orig?.trim();
  if (o !== undefined) {
    const n = parseJavaNumber(o);
    if (!Number.isNaN(n) && n === v) return o;
    if (/[fF]$/.test(o) && !/^-?\s*0[xX]/.test(o)) return formatFloat(v, o);
    if (/^-?\s*(?:\d[\d_]*|0[xX][0-9a-fA-F_]+)[lL]?$/.test(o) && Number.isInteger(v)) {
      return String(v) + (/[lL]$/.test(o) ? o.slice(-1) : '');
    }
  }
  return formatDouble(v, o);
}

/** Static import of the enum's constants (`import static ...Direction.*;` or `...Direction.REVERSE;`). */
function staticallyImported(src: string, enumType: string, name: string): boolean {
  const last = enumType.split('.').pop()!.replace(/\$/g, '\\$');
  return new RegExp(`^\\s*import\\s+static\\s+[\\w$.]*\\b${last}\\s*\\.\\s*(?:\\*|${name.replace(/\$/g, '\\$')})\\s*;`, 'm').test(src);
}

// ------------------------------------------------------------------------------------------------
// Sites: where a value expression is
// ------------------------------------------------------------------------------------------------

/** A value expression (tokens a..b) and the statement around it (anchor..end) for the preview and the comment. */
interface Loc {
  a: number;
  b: number;
  anchor: number;
  end: number;
  field?: FieldDecl;
}

/** Why a target could not be located or written. */
interface Miss {
  status: Exclude<Status, 'ok' | 'unchanged' | 'stale'>;
  error: string;
  loc?: Loc;
  current?: string;
}

const isMiss = (x: Loc | Miss): x is Miss => 'status' in x;

/** Bodies of the methods or constructors named `name` declared directly in `body`. */
function findMethods(toks: Tok[], body: Body, name: string): Body[] {
  const out: Body[] = [];
  let depth = 0;
  for (let i = body.open + 1; i < body.close; i++) {
    const t = toks[i];
    if (t.k === 'com') continue;
    if (t.k === 'op') {
      if (t.v === '(' || t.v === '[' || t.v === '{') depth++;
      else if (t.v === ')' || t.v === ']' || t.v === '}') depth--;
      continue;
    }
    if (depth !== 0 || t.k !== 'id' || t.v !== name) continue;
    const p = prevCode(toks, i);
    if (tv(toks, p) === '.' || tv(toks, p) === 'new') continue;
    const open = nextCode(toks, i);
    if (tv(toks, open) !== '(') continue;
    let j = nextCode(toks, matchBracket(toks, open));
    if (tv(toks, j) === 'throws') {
      while (j >= 0 && j < body.close && tv(toks, j) !== '{' && tv(toks, j) !== ';') j = nextCode(toks, j);
    }
    if (tv(toks, j) !== '{') continue;
    const close = matchBracket(toks, j);
    out.push({ open: j, close });
    i = close;
  }
  return out;
}

/** The token that ends the statement starting at or containing token i: the ';' after `from`, or `from` itself. */
function statementEnd(toks: Tok[], from: number): number {
  const n = nextCode(toks, from);
  return tv(toks, n) === ';' ? n : from;
}

function locateField(ctx: Ctx, body: Body, member: string, wantStatic: boolean | undefined, cls: string): Loc | Miss {
  const field = listFields(ctx.toks, body).find((f) => f.name === member);
  if (!field) return { status: 'missing', error: `No field ${member} in class ${cls}` };
  const isStatic = field.modifiers.includes('static');
  if (wantStatic === true && !isStatic) return { status: 'missing', error: `${member} in class ${cls} is not static` };
  if (wantStatic === false && isStatic) return { status: 'missing', error: `${member} in class ${cls} is static, not an instance field` };
  if (field.eqTok < 0) return { status: 'missing', error: `${member} in class ${cls} has no value (= ...) to change` };
  return { a: field.initStart, b: prevCode(ctx.toks, field.initEnd), anchor: field.stmtStart, end: field.stmtEnd, field };
}

/** Types a receiver token may have: its declaration, a typed or untyped lambda parameter's call, the enclosing field. */
function receiverTypes(ctx: Ctx, body: Body, r: number, fields: FieldDecl[]): string[] {
  const { toks } = ctx;
  const name = toks[r].v;
  const out: string[] = [];
  const typeBefore = (j: number) => {
    const p = prevCode(toks, j);
    if (p < 0 || toks[p].k !== 'id') return;
    out.push(toks[p].v);
  };
  for (let j = r - 1; j > body.open; j--) {
    const t = toks[j];
    if (t.k !== 'id' || t.v !== name) continue;
    const n = nextCode(toks, j);
    const nv = tv(toks, n);
    const pv = tv(toks, prevCode(toks, j));
    // a lambda parameter: `c -> ...`, `(c) -> ...`, `(Config c) -> ...`
    const isLambda = nv === '->' || (nv === ')' && tv(toks, nextCode(toks, n)) === '->');
    if (isLambda) {
      let from = j - 1;
      if (nv === ')') {
        if (pv !== '(') typeBefore(j); // (Config c) ->
        // skip back over the parameter list's own '('
        for (let k = j - 1, d = 0; k > body.open; k--) {
          const v = toks[k].k === 'op' ? toks[k].v : '';
          if (v === ')') d++;
          else if (v === '(') {
            if (d === 0) {
              from = k - 1;
              break;
            }
            d--;
          }
        }
      }
      // the call the lambda is an argument of
      let depth = 0;
      let open = -1;
      for (let k = from; k > body.open; k--) {
        const u = toks[k];
        if (u.k !== 'op') continue;
        if (u.v === ')' || u.v === ']' || u.v === '}') depth++;
        else if (u.v === '(' || u.v === '[' || u.v === '{') {
          if (depth === 0) {
            open = u.v === '(' ? k : -1;
            break;
          }
          depth--;
        }
      }
      if (open >= 0 && matchBracket(toks, open) > r) {
        for (let k = prevCode(toks, open); k > body.open && (toks[k].k === 'id' || toks[k].v === '.'); k = prevCode(toks, k)) {
          if (toks[k].k === 'id' && toks[k].v !== 'new') out.push(toks[k].v);
        }
        const f = fields.find((d) => d.eqTok >= 0 && d.initStart <= open && open <= d.initEnd);
        if (f) out.push(f.type.replace(/<.*$/, '').split('.').pop()!);
      }
      continue;
    }
    // a declaration: `Type c = ...;`, `Type c;`, a parameter `(Type c,` / `Type c)`
    if (['=', ';', ',', ')'].includes(nv) && pv !== '.' && toks[prevCode(toks, j)]?.k === 'id') typeBefore(j);
  }
  for (const f of fields) if (f.name === name) out.push(f.type.replace(/<.*$/, '').split('.').pop()!);
  return out;
}

function locateConfigVar(ctx: Ctx, body: Body, member: string, configType: string | undefined, cls: string): Loc | Miss {
  const { toks } = ctx;
  const fields = listFields(toks, body);
  const want = configType ? configType.replace(/<.*$/, '').split('.').pop()! : undefined;
  const hits: Loc[] = [];
  for (let i = body.open + 1; i < body.close; i++) {
    const t = toks[i];
    if (t.k !== 'id' || t.v !== member) continue;
    const dot0 = prevCode(toks, i);
    const r = prevCode(toks, dot0);
    if (tv(toks, dot0) !== '.' || toks[r]?.k !== 'id' || tv(toks, prevCode(toks, r)) === '.') continue;
    const dot1 = nextCode(toks, i);
    const set = nextCode(toks, dot1);
    const open = nextCode(toks, set);
    if (tv(toks, dot1) !== '.' || tv(toks, set) !== 'set' || tv(toks, open) !== '(') continue;
    if (want && !receiverTypes(ctx, body, r, fields).includes(want)) continue;
    const close = matchBracket(toks, open);
    const args = splitArgs(toks, open, close);
    if (args.length !== 1) continue;
    hits.push({ a: args[0][0], b: args[0][1], anchor: r, end: statementEnd(toks, close) });
  }
  if (!hits.length) return { status: 'missing', error: `No ${want ? want + ' ' : ''}${member}.set(...) in class ${cls}` };
  if (hits.length > 1) {
    return { status: 'manual', error: `${member} is set ${hits.length} times in class ${cls}; Kinetic cannot tell which one counts`, loc: hits[hits.length - 1] };
  }
  return hits[0];
}

function methodBodies(ctx: Ctx, body: Body, chain: string[], method: string | undefined): Body[] {
  return findMethods(ctx.toks, body, method ?? chain[chain.length - 1]);
}

function locateAssignment(ctx: Ctx, body: Body, chain: string[], member: string, method: string | undefined, cls: string): Loc | Miss {
  const { toks } = ctx;
  const where = method ? `method ${method}` : 'the constructor';
  const bodies = methodBodies(ctx, body, chain, method);
  if (!bodies.length) return { status: 'missing', error: `No ${where} in class ${cls}` };
  const hits: Loc[] = [];
  for (const m of bodies) {
    for (let i = m.open + 1; i < m.close; i++) {
      if (toks[i].k !== 'id' || toks[i].v !== member) continue;
      const eq = nextCode(toks, i);
      if (tv(toks, eq) !== '=') continue;
      let anchor = i;
      const p = prevCode(toks, i);
      if (tv(toks, p) === '.') {
        if (tv(toks, prevCode(toks, p)) !== 'this') continue;
        anchor = prevCode(toks, p);
      }
      let semi = eq;
      let depth = 0;
      for (let k = eq + 1; k < m.close; k++) {
        const v = toks[k].k === 'op' ? toks[k].v : '';
        if (v === '(' || v === '[' || v === '{') depth++;
        else if (v === ')' || v === ']' || v === '}') depth--;
        else if (v === ';' && depth === 0) {
          semi = k;
          break;
        }
      }
      if (semi === eq) continue;
      hits.push({ a: nextCode(toks, eq), b: prevCode(toks, semi), anchor, end: semi });
    }
  }
  if (!hits.length) return { status: 'missing', error: `No ${member} = ...; in ${where} of class ${cls}` };
  if (hits.length > 1) return { status: 'manual', error: `${member} is assigned ${hits.length} times in ${where} of class ${cls}`, loc: hits[hits.length - 1] };
  return hits[0];
}

const NOT_A_DECL_BEFORE = new Set(['return', 'new', 'throw', 'else', 'case', 'yield', 'assert']);

/** The argument at match.index of the call open..close is match.value. */
function argMatches(ctx: Ctx, open: number, close: number, match: CallMatch): boolean {
  const args = splitArgs(ctx.toks, open, close);
  if (match.index >= args.length) return false;
  const text = rangeText(ctx, args[match.index][0], args[match.index][1]);
  if (typeof match.value === 'number') {
    const n = parseJavaNumber(text);
    return !Number.isNaN(n) && sameValue(n, match.value);
  }
  return squash(text) === squash(match.value);
}

function matchText(match: CallMatch): string {
  return typeof match.value === 'number' ? formatUntyped(match.value).replace(/\.0$/, '') : match.value;
}

function locateCall(ctx: Ctx, body: Body, member: string, receiver: string | undefined, index: number, cls: string, match?: CallMatch): Loc | Miss {
  const { toks } = ctx;
  let hits: { anchor: number; open: number; close: number }[] = [];
  for (let i = body.open + 1; i < body.close; i++) {
    if (toks[i].k !== 'id' || toks[i].v !== member) continue;
    const open = nextCode(toks, i);
    if (tv(toks, open) !== '(') continue;
    const p = prevCode(toks, i);
    let anchor = i;
    if (tv(toks, p) === '.') {
      const r = prevCode(toks, p);
      if (receiver && tv(toks, r) !== receiver) continue;
      anchor = r;
      // walk back over a receiver chain (a.b.member(...)) to the statement's first token
      while (tv(toks, prevCode(toks, anchor)) === '.') anchor = prevCode(toks, prevCode(toks, anchor));
    } else {
      if (receiver) continue;
      if (ctx.kotlin) {
        if (tv(toks, p) === 'fun') continue; // a declaration: fun member(...)
      } else if (toks[p]?.k === 'id' && !NOT_A_DECL_BEFORE.has(toks[p].v)) continue; // a declaration: void member(...)
      if (tv(toks, p) === '>' || tv(toks, p) === ']') continue;
    }
    hits.push({ anchor, open, close: matchBracket(toks, open) });
  }
  let name = `${receiver ? receiver + '.' : ''}${member}(...)`;
  if (match) {
    hits = hits.filter((h) => argMatches(ctx, h.open, h.close, match));
    name = `${name} with argument ${match.index + 1} = ${matchText(match)}`;
  }
  if (!hits.length) return { status: 'missing', error: `No call ${name} in class ${cls}` };
  if (hits.length > 1) return { status: 'manual', error: `${name} is called ${hits.length} times in class ${cls}; Kinetic cannot tell which one counts` };
  const h = hits[0];
  const args = splitArgs(toks, h.open, h.close);
  if (index >= args.length) return { status: 'missing', error: `${name} has ${plural(args.length, 'argument')}; argument ${index + 1} is missing` };
  return { a: args[index][0], b: args[index][1], anchor: h.anchor, end: statementEnd(toks, h.close) };
}

/** A KotlinProp in the FieldDecl form finish() and modeFor() read (type '' = unknown: written as an untyped literal). */
function propAsField(p: KotlinProp): FieldDecl {
  return {
    name: p.name, nameTok: p.nameTok, stmtStart: p.stmtStart, stmtEnd: p.stmtEnd, modifiers: p.modifiers, type: p.type,
    eqTok: p.eqTok, initStart: p.initStart, initEnd: p.initEnd,
  };
}

/** A Kotlin property: static = in an object, a companion object, or the top of the file; instance = in a class. */
function locateKotlinField(ctx: Ctx, body: KotlinBody, member: string, wantStatic: boolean | undefined, cls: string): Loc | Miss {
  const { src, toks } = ctx;
  const inClass = body.kind === 'class' ? listKotlinProps(src, toks, body).find((p) => p.name === member) : undefined;
  const stat = findStaticProp(src, toks, body, member);
  const staticProp = stat && !stat.instance ? stat.prop : undefined;
  let prop: KotlinProp | undefined;
  if (wantStatic === true) {
    if (!staticProp && inClass) return { status: 'missing', error: instancePropMessage(member, cls) };
    prop = staticProp;
  } else if (wantStatic === false) {
    if (!inClass && staticProp) return { status: 'missing', error: `${member} in ${cls} is in an object or a companion object, not an instance property` };
    prop = inClass;
  } else prop = inClass ?? staticProp;
  if (!prop) return { status: 'missing', error: `No property ${member} in ${cls}` };
  // A val is written like Java's static final (source only, DRIVE-TUNING-SPEC §5.6); a const val never is (INTEROP §6.8).
  if (prop.modifiers.includes('const')) return { status: 'manual', error: constValMessage(member) };
  if (prop.eqTok < 0) return { status: 'missing', error: `${member} in ${cls} has no value (= ...) to change` };
  return { a: prop.initStart, b: prevCode(toks, prop.initEnd), anchor: prop.stmtStart, end: prop.stmtEnd, field: propAsField(prop) };
}

function locateSite(ctx: Ctx, body: Body, chain: string[], member: string, site: ValueSite): Loc | Miss {
  const cls = chain.join('.');
  if (ctx.kotlin && site.at === 'field') return locateKotlinField(ctx, body as KotlinBody, member, site.static, cls);
  switch (site.at) {
    case 'field':
      return locateField(ctx, body, member, site.static, cls);
    case 'configVar':
      return locateConfigVar(ctx, body, member, site.configType, cls);
    case 'assignment':
      return locateAssignment(ctx, body, chain, member, site.method, cls);
    case 'call':
      return locateCall(ctx, body, member, site.receiver, site.index, cls, (site as CallSite).match);
  }
}

/** Follows constructor and factory arguments; a mismatch says what the code has instead. */
function drill(ctx: Ctx, loc: Loc, path: ArgStep[] | undefined): Loc | Miss {
  let { a, b } = loc;
  for (const step of path ?? []) {
    const c = callAt(ctx.toks, a, b);
    const current = rangeText(ctx, a, b);
    if (!c || !callMatches(c, step.call, ctx.kotlin)) {
      const k = kindOf(ctx, a, b);
      return {
        status: k === 'name' ? 'reference' : 'manual',
        error: k === 'name' ? `The code uses ${current.trim()} here, not ${step.call}(...)` : `Expected ${step.call}(...) here, found ${current.trim()}`,
        current,
        loc: { ...loc, a, b },
      };
    }
    const args = splitArgs(ctx.toks, c.open, c.close);
    if (step.index >= args.length) return { status: 'manual', error: `${step.call}(...) has ${plural(args.length, 'argument')}; argument ${step.index + 1} is missing`, current, loc: { ...loc, a, b } };
    [a, b] = args[step.index];
  }
  return { ...loc, a, b };
}

// ------------------------------------------------------------------------------------------------
// Value writing
// ------------------------------------------------------------------------------------------------

type Mode = { m: 'typed'; base: Base; typeName: string } | { m: 'literal' } | { m: 'enum'; enumType: string } | { m: 'encoder' } | { m: 'code' };

/** What to put at loc.a..loc.b: new text, or why not.  `cur` = the code's value (for lastWritten). */
type Decision =
  | { kind: 'write'; text: string; cur: Value | null; warning?: string; code?: boolean }
  | { kind: 'reference' | 'manual'; error: string; manualText?: string };

function enumName(v: Value, what: string): string {
  if (typeof v !== 'string' || !IDENT.test(v)) throw new Error(`${what}: the value must be an enum constant name`);
  return v;
}

function encoderName(v: Value): string {
  if (v === 1 || v === 'FORWARD') return 'FORWARD';
  if (v === -1 || v === 'REVERSE') return 'REVERSE';
  throw new Error('Encoder direction: the value must be FORWARD, REVERSE, 1, or -1');
}

function decide(ctx: Ctx, loc: Loc, mode: Mode, value: Value, defaults: string[] | undefined): Decision {
  const { toks, src } = ctx;
  const curText = rangeText(ctx, loc.a, loc.b);
  const isDefault = !!defaults?.some((d) => squash(d) === squash(curText));
  const kind = kindOf(ctx, loc.a, loc.b);
  const replacedDefault = `replaced the default ${curText.trim()} with a number`;

  if (mode.m === 'code') {
    if (typeof value !== 'string') throw new Error('lineReplace: the value must be Java code');
    checkCode(value);
    return { kind: 'write', text: value.trim(), cur: squash(curText), code: true };
  }

  if (mode.m === 'enum' || mode.m === 'encoder') {
    const enumType = mode.m === 'enum' ? mode.enumType : 'Encoder';
    const name = mode.m === 'enum' ? enumName(value, enumType) : encoderName(value);
    if (mode.m === 'encoder' && kind === 'literal') {
      const n = name === 'FORWARD' ? 1 : -1;
      const cur = literalValue(curText);
      return { kind: 'write', text: formatUntyped(n, curText), cur: cur === 1 ? 'FORWARD' : cur === -1 ? 'REVERSE' : cur };
    }
    if (kind === 'name') {
      const q = qualifiedAt(toks, loc.a)!;
      const last = toks[q.end];
      const qualifier = q.segs.slice(0, -1);
      const ok = qualifier.length ? suffixMatch(qualifier, enumType.split('.')) : staticallyImported(src, enumType, last.v);
      if (ok) return { kind: 'write', text: src.slice(toks[loc.a].s, last.s) + name, cur: last.v };
      if (isDefault) return { kind: 'write', text: `${enumType}.${name}`, cur: null, warning: `replaced the default ${curText.trim()}` };
      return { kind: 'reference', error: `The code uses the constant ${curText.trim()} here; Kinetic never writes over a reference` };
    }
    if (isDefault) return { kind: 'write', text: `${enumType}.${name}`, cur: null, warning: `replaced the default ${curText.trim()}` };
    return { kind: 'manual', error: `Your code computes this (${curText.trim()}); it needs a manual edit`, manualText: `${enumType}.${name}` };
  }

  checkValueType(mode, kind === 'literal' ? literalValue(curText) : null, value);
  const format = (orig?: string) =>
    mode.m === 'typed'
      ? (ctx.kotlin ? formatKotlinScalar : formatScalar)(mode.base, value, orig, mode.typeName)
      : ctx.kotlin && typeof value === 'string'
        ? kotlinString(value)
        : formatUntyped(value, orig);
  const literal =
    (mode.m === 'typed' ? isLiteral(mode.base, curText) && kind !== 'name' : kind === 'literal') && !(ctx.kotlin && hasKotlinTemplate(curText));
  if (literal) return { kind: 'write', text: format(curText), cur: literalValue(curText) };
  if (isDefault) return { kind: 'write', text: format(), cur: null, warning: replacedDefault };
  if (kind === 'name') return { kind: 'reference', error: `The code uses the constant ${curText.trim()} here; Kinetic never writes over a reference` };
  return { kind: 'manual', error: `Your code computes this (${curText.trim()}); it needs a manual edit`, manualText: format() };
}

const NUMERIC_BASES = new Set<Base>(['double', 'float', 'int', 'long', 'short', 'byte']);

/**
 * The value must fit the code: a number for a numeric field or a numeric literal, true or false for a boolean, text for
 * a string.  Without this a string sent for a double field would be written as Double.NaN, and text over a number
 * would not compile.  Throws (planEdit turns it into status manual with this message).
 */
function checkValueType(mode: Mode, cur: Value | null, value: Value): void {
  const what = (v: Value) => (typeof v === 'number' ? 'a number' : typeof v === 'boolean' ? 'true or false' : 'text');
  if (mode.m === 'typed') {
    const want = NUMERIC_BASES.has(mode.base) ? 'number' : mode.base === 'boolean' ? 'boolean' : mode.base === 'string' ? 'string' : null;
    if (want !== null && typeof value !== want) throw new Error(`${JSON.stringify(value)} does not fit here: the field is ${mode.typeName}`);
    return;
  }
  if (cur !== null && typeof cur !== typeof value) throw new Error(`${JSON.stringify(value)} does not fit here: the code has ${what(cur)} (${JSON.stringify(cur)})`);
}

/** lineReplace code: one expression, balanced brackets, no statement separator. */
function checkCode(code: string): void {
  if (!code.trim() || /[\r\n]/.test(code) || code.length > 500) throw new Error('lineReplace: the value must be one line of Java code');
  const toks = tokenize(code);
  let depth = 0;
  for (const t of toks) {
    if (t.k === 'com') throw new Error('lineReplace: the value must not hold a comment');
    if (t.k !== 'op') continue;
    if (t.v === '(' || t.v === '[' || t.v === '{') depth++;
    else if (t.v === ')' || t.v === ']' || t.v === '}') depth--;
    else if (t.v === ';' && depth === 0) throw new Error('lineReplace: the value must be one expression (no ;)');
    if (depth < 0) break;
  }
  if (depth !== 0) throw new Error('lineReplace: the value has unbalanced brackets');
}

function modeFor(shape: TargetShape, loc: Loc): Mode {
  switch (shape.kind) {
    case 'enumConstant':
      return { m: 'enum', enumType: shape.enumType };
    case 'encoderConstant':
      return { m: 'encoder' };
    case 'constructorAssignment':
      return shape.enumType ? { m: 'enum', enumType: shape.enumType } : { m: 'literal' };
    case 'lineReplace':
      return { m: 'code' };
    case 'staticField':
    case 'instanceField':
      if (!shape.path?.length && loc.field) {
        if (loc.field.type === '') return { m: 'literal' }; // a Kotlin property with no type and no literal value
        const { base, dims, typeName } = classifyType(loc.field.type);
        if (dims > 0) throw new Error(`${loc.field.name} is an array; write it from the Tunables page`);
        return base === 'enum' ? { m: 'enum', enumType: typeName } : { m: 'typed', base, typeName };
      }
      return { m: 'literal' };
    default:
      return { m: 'literal' };
  }
}

// ------------------------------------------------------------------------------------------------
// Edits of one file
// ------------------------------------------------------------------------------------------------

interface Repl {
  s: number;
  e: number;
  text: string;
  /** The `// Kinetic:` line (insert or in-place update), not a value. */
  comment?: true;
}

interface Plan {
  result: TargetEditResult;
  repls: Repl[];
  region: [number, number];
}

function siteOf(shape: TargetShape): ValueSite | null {
  switch (shape.kind) {
    case 'staticField':
      return { at: 'field', static: true };
    case 'instanceField':
      return { at: 'field', static: false };
    case 'configVar':
      return { at: 'configVar', configType: shape.configType };
    case 'constructorAssignment':
      return { at: 'assignment', method: shape.method };
    case 'callArgs': {
      const site: CallSite = { at: 'call', receiver: shape.receiver, index: shape.index };
      const match = (shape as CallArgsShape).match;
      if (match) site.match = match;
      return site;
    }
    case 'constructorArgs':
    case 'factoryArgs':
    case 'piecewiseLocal':
    case 'enumConstant':
    case 'encoderConstant':
    case 'lineReplace':
      return shape.site;
    default:
      return null;
  }
}

function pathOf(shape: TargetShape): ArgStep[] | undefined {
  return 'path' in shape ? shape.path : undefined;
}

/** The region (whole lines) of the statement around a location. */
function regionOf(ctx: Ctx, anchor: number, end: number): [number, number] {
  return [lineStart(ctx.src, ctx.toks[anchor].s), lineEnd(ctx.src, ctx.toks[end].e)];
}

/** The `// Kinetic: ...` line above the anchor's line: updated in place, else inserted (same indentation). */
function commentRepl(ctx: Ctx, anchor: number, comment: string): { repl: Repl; prevLine: number | null } {
  const { src, eol } = ctx;
  const ls = lineStart(src, ctx.toks[anchor].s);
  const indent = indentAt(src, ctx.toks[anchor].s);
  if (ls > 0) {
    const pe = src[ls - 1] === '\n' && src[ls - 2] === '\r' ? ls - 2 : ls - 1;
    const ps = lineStart(src, pe);
    const prev = src.slice(ps, pe);
    const m = /^([ \t]*)\/\/\s*Kinetic:.*$/.exec(prev);
    if (m) return { repl: { s: ps + m[1].length, e: pe, text: KINETIC_COMMENT + comment, comment: true }, prevLine: ps };
  }
  return { repl: { s: ls, e: ls, text: indent + KINETIC_COMMENT + comment + eol, comment: true }, prevLine: null };
}

function baseResult(file: string, edit: TargetEdit): TargetEditResult {
  const r: TargetEditResult = {
    file,
    field: edit.member,
    className: edit.classChain.join('$'),
    line: 0,
    before: '',
    after: '',
    ok: false,
    status: 'missing',
    baseHash: '',
  };
  if (edit.id !== undefined) r.id = edit.id;
  return r;
}

function previewValue(edit: TargetEdit, kotlin = false): string {
  const v = edit.value;
  if (typeof v === 'number') return formatDouble(v);
  if (typeof v === 'string' && edit.shape.kind === 'builderCall') {
    // An enum constant is written with the type the target names; any other text (a hardware name) is a string.
    const enumType = (edit.shape as BuilderShape).enumType;
    if (enumType && IDENT.test(v)) return `${enumType.replace(/\s+/g, '')}.${v}`;
    return kotlin ? kotlinString(v) : javaString(v);
  }
  if (typeof v === 'string') return v;
  return String(v);
}

/** Fills a result from a decision at a location and returns the plan. */
function finish(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, loc: Loc, d: Decision, regionLoc: Loc = loc): Plan {
  const { src, toks } = ctx;
  const region = regionOf(ctx, regionLoc.anchor, regionLoc.end);
  res.line = lineOf(src, toks[loc.a].s);
  res.before = src.slice(region[0], region[1]);
  res.current = rangeText(ctx, loc.a, loc.b).trim();
  const plan: Plan = { result: res, repls: [], region };
  if (d.kind !== 'write') {
    res.status = d.kind;
    res.error = d.error;
    if (d.manualText !== undefined) {
      const s = toks[loc.a].s;
      const e = toks[loc.b].e;
      res.manualText = src.slice(region[0], s).trimStart() + d.manualText + src.slice(e, region[1]);
    }
    res.after = res.before;
    return plan;
  }
  const curTextTrim = rangeText(ctx, loc.a, loc.b).trim();
  if (d.text === curTextTrim || squash(d.text) === squash(curTextTrim)) {
    res.status = 'unchanged';
    res.ok = true;
    res.unchanged = true;
    res.after = res.before;
    return plan;
  }
  const norm = (v: Value) => (d.code && typeof v === 'string' ? squash(v) : v);
  if (edit.lastWritten !== undefined && d.cur !== null && edit.ownership !== 'useKinetic' && !sameValue(d.cur, norm(edit.lastWritten)) && !sameValue(d.cur, norm(edit.value))) {
    res.status = 'yoursChanged';
    res.error = `You changed this in code (Kinetic wrote ${String(edit.lastWritten)}; the code has ${curTextTrim}); keeping yours`;
    res.after = res.before;
    return plan;
  }
  res.status = 'ok';
  res.ok = true;
  if (d.warning) res.warning = d.warning;
  plan.repls.push({ s: toks[loc.a].s, e: toks[loc.b].e, text: d.text });
  if (edit.comment) {
    const c = commentRepl(ctx, regionLoc.anchor, edit.comment);
    plan.repls.push(c.repl);
    if (c.prevLine !== null) plan.region = [c.prevLine, region[1]];
    res.before = src.slice(plan.region[0], plan.region[1]);
  }
  return plan;
}

function missPlan(ctx: Ctx, res: TargetEditResult, miss: Miss): Plan {
  res.status = miss.status;
  res.error = miss.error;
  if (miss.current !== undefined) res.current = miss.current.trim();
  let region: [number, number] = [0, 0];
  if (miss.loc) {
    region = regionOf(ctx, miss.loc.anchor, miss.loc.end);
    res.line = lineOf(ctx.src, ctx.toks[miss.loc.a].s);
    res.before = ctx.src.slice(region[0], region[1]);
    res.after = res.before;
    if (res.current === undefined) res.current = rangeText(ctx, miss.loc.a, miss.loc.b).trim();
  }
  return { result: res, repls: [], region };
}

/** Controller.piecewise(<secondary>).put(<threshold>, <primary>) at loc. */
function planPiecewise(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, body: Body, loc: Loc, shape: Extract<TargetShape, { kind: 'piecewiseLocal' }>): Plan {
  const { toks } = ctx;
  const q = qualifiedAt(toks, loc.a);
  const p1 = q ? nextCode(toks, q.end) : -1;
  const c1 = tv(toks, p1) === '(' ? matchBracket(toks, p1) : -1;
  const dot = nextCode(toks, c1);
  const put = nextCode(toks, dot);
  const p2 = nextCode(toks, put);
  const ok = q && q.segs[q.segs.length - 1] === 'piecewise' && c1 > 0 && tv(toks, dot) === '.' && tv(toks, put) === 'put' && tv(toks, p2) === '(' && matchBracket(toks, p2) === loc.b;
  if (!ok) {
    const k = kindOf(ctx, loc.a, loc.b);
    return missPlan(ctx, res, { status: k === 'name' ? 'reference' : 'manual', error: `Expected Controller.piecewise(...).put(...) here`, loc });
  }
  const a1 = splitArgs(toks, p1, c1);
  const a2 = splitArgs(toks, p2, loc.b);
  if (a1.length !== 1 || a2.length !== 2) return missPlan(ctx, res, { status: 'manual', error: 'Controller.piecewise(...).put(...) has unexpected arguments', loc });
  if (shape.role === 'threshold') {
    const at: Loc = { ...loc, a: a2[0][0], b: a2[0][1] };
    return finish(ctx, edit, res, at, decide(ctx, at, { m: 'literal' }, edit.value, edit.replaceableDefaults), loc);
  }
  const [oa, ob] = shape.role === 'secondary' ? a1[0] : a2[1];
  let operand: Loc = { ...loc, a: oa, b: ob };
  // A local variable (Controller secondary = Controller.proportional(0.1);): edit its declaration, the nearest before the site.
  if (oa === ob && toks[oa].k === 'id') {
    const name = toks[oa].v;
    let decl: Loc | null = null;
    for (let i = loc.anchor - 1; i > body.open && !decl; i--) {
      if (toks[i].k !== 'id' || toks[i].v !== name) continue;
      const eq = nextCode(toks, i);
      const p = prevCode(toks, i);
      if (tv(toks, eq) !== '=' || tv(toks, p) === '.' || !(toks[p]?.k === 'id' || tv(toks, p) === '>' || tv(toks, p) === ']')) continue;
      let depth = 0;
      let endTok = -1;
      for (let k = eq + 1; k < body.close; k++) {
        const v = toks[k].k === 'op' ? toks[k].v : '';
        if (v === '(' || v === '[' || v === '{') depth++;
        else if (v === ')' || v === ']' || v === '}') depth--;
        else if ((v === ';' || v === ',') && depth === 0) {
          endTok = k;
          break;
        }
      }
      if (endTok < 0) break;
      decl = { a: nextCode(toks, eq), b: prevCode(toks, endTok), anchor: p, end: endTok };
    }
    if (!decl) return missPlan(ctx, res, { status: 'reference', error: `${name} is not a local variable Kinetic can find before this line`, loc: operand });
    operand = decl;
  }
  const at = drill(ctx, operand, shape.gain ?? DEFAULT_GAIN);
  if (isMiss(at)) return missPlan(ctx, res, at);
  return finish(ctx, edit, res, at, decide(ctx, at, { m: 'literal' }, edit.value, edit.replaceableDefaults), operand);
}

/** <member>.setDirection(<enum>.<value>); edit, uncomment, or insert (DRIVE-TUNING-SPEC §3.3 and §5.6). */
function planSetDirection(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, body: Body, shape: Extract<TargetShape, { kind: 'setDirection' }>): Plan {
  const { toks, src, eol } = ctx;
  const chain = edit.classChain;
  const enumType = shape.enumType ?? DEFAULT_DIRECTION_ENUM;
  const defaultValue = shape.defaultValue ?? 'FORWARD';
  const value = enumName(edit.value, 'setDirection');
  const member = edit.member;
  const where = shape.method ? `method ${shape.method}` : 'the constructor';
  const bodies = methodBodies(ctx, body, chain, shape.method);
  if (!bodies.length) return missPlan(ctx, res, { status: 'missing', error: `No ${where} in class ${chain.join('.')}` });
  const active: Loc[] = [];
  for (const m of bodies) {
    for (let i = m.open + 1; i < m.close; i++) {
      if (toks[i].k !== 'id' || toks[i].v !== member) continue;
      const p = prevCode(toks, i);
      let anchor = i;
      if (tv(toks, p) === '.') {
        if (tv(toks, prevCode(toks, p)) !== 'this') continue;
        anchor = prevCode(toks, p);
      }
      const dot = nextCode(toks, i);
      const call = nextCode(toks, dot);
      const open = nextCode(toks, call);
      if (tv(toks, dot) !== '.' || tv(toks, call) !== 'setDirection' || tv(toks, open) !== '(') continue;
      const close = matchBracket(toks, open);
      const args = splitArgs(toks, open, close);
      if (args.length !== 1) continue;
      active.push({ a: args[0][0], b: args[0][1], anchor, end: statementEnd(toks, close) });
    }
  }
  if (active.length > 1) return missPlan(ctx, res, { status: 'manual', error: `${member}.setDirection(...) appears ${active.length} times in ${where}`, loc: active[active.length - 1] });
  if (active.length === 1) return finish(ctx, edit, res, active[0], decide(ctx, active[0], { m: 'enum', enumType }, value, edit.replaceableDefaults));

  // No active statement: the motor runs in its default direction.
  const stmt = (qualifier: string) => `${member}.setDirection(${qualifier}.${value});`;
  const fromDefault = () => {
    if (edit.lastWritten !== undefined && edit.ownership !== 'useKinetic' && !sameValue(edit.lastWritten, defaultValue) && !sameValue(edit.lastWritten, value)) {
      res.status = 'yoursChanged';
      res.error = `You removed ${member}.setDirection(...) from the code (Kinetic wrote ${String(edit.lastWritten)}); keeping yours`;
      return true;
    }
    return false;
  };
  res.current = `(${defaultValue}, the default)`;
  if (value === defaultValue) {
    res.status = 'unchanged';
    res.ok = true;
    res.unchanged = true;
    return { result: res, repls: [], region: [0, 0] };
  }
  if (fromDefault()) return { result: res, repls: [], region: [0, 0] };

  // A commented example (`//   leftFront.setDirection(DcMotorSimple.Direction.REVERSE);`): uncomment it.
  const re = new RegExp(`^//\\s*(${member.replace(/\$/g, '\\$')}\\s*\\.\\s*setDirection\\s*\\(\\s*([\\w$.\\s]+?)\\s*\\)\\s*;)(.*)$`);
  for (const m of bodies) {
    for (let i = m.open + 1; i < m.close; i++) {
      const t = toks[i];
      if (t.k !== 'com') continue;
      const mm = re.exec(t.v);
      if (!mm || (mm[3].trim() && !mm[3].trim().startsWith('//'))) continue;
      const segs = mm[2].replace(/\s+/g, '').split('.');
      const qualifier = segs.length > 1 && suffixMatch(segs.slice(0, -1), enumType.split('.')) ? segs.slice(0, -1).join('.') : enumType;
      const text = stmt(qualifier) + (mm[3].trim() ? ' ' + mm[3].trim() : '');
      const region: [number, number] = [lineStart(src, t.s), lineEnd(src, t.e)];
      res.line = lineOf(src, t.s);
      res.before = src.slice(region[0], region[1]);
      res.status = 'ok';
      res.ok = true;
      res.warning = 'uncommented the example statement';
      const plan: Plan = { result: res, repls: [{ s: t.s, e: t.e, text }], region };
      if (edit.comment) {
        const c = commentRepl(ctx, i, edit.comment);
        plan.repls.push(c.repl);
        if (c.prevLine !== null) plan.region = [c.prevLine, region[1]];
        res.before = src.slice(plan.region[0], plan.region[1]);
      }
      return plan;
    }
  }

  // Insert after `<member> = ...;` (the hardwareMap.get line).
  for (const m of bodies) {
    for (let i = m.open + 1; i < m.close; i++) {
      if (toks[i].k !== 'id' || toks[i].v !== member || tv(toks, nextCode(toks, i)) !== '=') continue;
      const p = prevCode(toks, i);
      if (tv(toks, p) === '.' && tv(toks, prevCode(toks, p)) !== 'this') continue;
      const anchor = tv(toks, p) === '.' ? prevCode(toks, p) : i;
      let semi = -1;
      let depth = 0;
      for (let k = i + 1; k < m.close; k++) {
        const v = toks[k].k === 'op' ? toks[k].v : '';
        if (v === '(' || v === '[' || v === '{') depth++;
        else if (v === ')' || v === ']' || v === '}') depth--;
        else if (v === ';' && depth === 0) {
          semi = k;
          break;
        }
      }
      if (semi < 0) continue;
      const indent = indentAt(src, toks[anchor].s);
      const at = lineEnd(src, toks[semi].e);
      const region: [number, number] = regionOf(ctx, anchor, semi);
      res.line = lineOf(src, toks[semi].e) + 1;
      res.before = src.slice(region[0], region[1]);
      res.status = 'ok';
      res.ok = true;
      res.warning = 'added a statement';
      const comment = edit.comment ? eol + indent + KINETIC_COMMENT + edit.comment : '';
      return { result: res, repls: [{ s: at, e: at, text: comment + eol + indent + stmt(enumType) }], region };
    }
  }
  res.status = 'manual';
  res.error = `No ${member} = ...; in ${where} to put the statement after`;
  res.manualText = stmt(enumType);
  return { result: res, repls: [], region: [0, 0] };
}

/**
 * Encoder directions compare by name: the code's `1` or `Encoder.FORWARD` and a value or lastWritten of 1 or "FORWARD"
 * are the same direction (otherwise a numeric lastWritten would look like "you changed this in code").
 */
function normalizeEncoder(edit: TargetEdit): TargetEdit {
  if (edit.shape.kind !== 'encoderConstant') return edit;
  const out: TargetEdit = { ...edit, value: encoderName(edit.value) };
  if (edit.lastWritten !== undefined) {
    try {
      out.lastWritten = encoderName(edit.lastWritten);
    } catch {
      delete out.lastWritten; // not a direction: nothing to compare with
    }
  }
  return out;
}

function planEdit(ctx: Ctx, file: string, original: TargetEdit): Plan {
  const res = baseResult(file, original);
  let edit = original;
  const { shape } = edit;
  try {
    edit = normalizeEncoder(edit);
    if (shape.kind === 'getterSet') return planGetterSet(ctx, edit, res, shape as GetterSetShape);
    if (shape.kind === 'builderCall') return planBuilderCall(ctx, edit, res, shape as BuilderShape);
    if (ctx.kotlin && !kotlinWrites(shape)) {
      res.status = 'manual';
      res.error = KOTLIN_MANUAL;
      return { result: res, repls: [], region: [0, 0] };
    }
    const body = ctx.kotlin ? findKotlinChain(ctx.toks, edit.classChain, ctx.fileBase, ctx.jvmName) : findClassChain(ctx.toks, edit.classChain);
    if (!body) return missPlan(ctx, res, { status: 'missing', error: `No class ${edit.classChain.join('.')} in this file` });
    if (shape.kind === 'setDirection') return planSetDirection(ctx, edit, res, body, shape);
    const site = siteOf(shape)!;
    const loc = locateSite(ctx, body, edit.classChain, edit.member, site);
    if (isMiss(loc)) return missPlan(ctx, res, loc);
    if (shape.kind === 'piecewiseLocal') return planPiecewise(ctx, edit, res, body, loc, shape);
    const at = drill(ctx, loc, pathOf(shape));
    if (isMiss(at)) return missPlan(ctx, res, at);
    return finish(ctx, edit, res, at, decide(ctx, at, modeFor(shape, at), edit.value, edit.replaceableDefaults));
  } catch (e) {
    res.status = 'manual';
    res.ok = false;
    res.error = e instanceof Error ? e.message : String(e);
    return { result: res, repls: [], region: [0, 0] };
  }
}

const BUILDER_MANUAL = 'Kinetic does not write builder calls yet; type it by hand';
const KOTLIN_MANUAL = 'Kinetic does not write this kind of value in Kotlin files yet; edit it by hand';

/**
 * `.<member>(...)` in the chain of `new <builder>(...)` (Java) or `<builder>(...)` (Kotlin) inside the class body: the
 * call's arguments (a..b), anchored at its `.`.  Every chain of that builder in the class is searched; the last call of
 * the member in a chain is the one that counts (a builder keeps the last value set).
 */
function locateBuilderCall(ctx: Ctx, body: Body, builder: string, member: string, cls: string): Loc | Miss {
  const { toks } = ctx;
  const want = builder.split('.').map((x) => x.trim());
  const last = want[want.length - 1];
  const chains: number[] = [];
  for (let i = body.open + 1; i < body.close; i++) {
    if (toks[i].k !== 'id' || toks[i].v !== last) continue;
    const open = nextCode(toks, i);
    if (tv(toks, open) !== '(') continue;
    let first = i;
    while (tv(toks, prevCode(toks, first)) === '.' && toks[prevCode(toks, prevCode(toks, first))]?.k === 'id') first = prevCode(toks, prevCode(toks, first));
    const before = tv(toks, prevCode(toks, first));
    if (ctx.kotlin ? ['fun', 'class', ':', '.', '?.'].includes(before) : before !== 'new') continue;
    const q = qualifiedAt(toks, first);
    if (!q || !suffixMatch(q.segs, want)) continue;
    const close = matchBracket(toks, open);
    if (close > 0) chains.push(close);
  }
  if (!chains.length) return { status: 'manual', error: `No ${ctx.kotlin ? '' : 'new '}${builder}(...) chain in class ${cls}` };
  const hits: { chain: number; dot: number; open: number; close: number }[] = [];
  chains.forEach((c, chain) => {
    let found: (typeof hits)[number] | null = null;
    for (let j = c; ; ) {
      const dot = nextCode(toks, j);
      if (tv(toks, dot) !== '.' && tv(toks, dot) !== '?.') break;
      const id = nextCode(toks, dot);
      const op = nextCode(toks, id);
      if (toks[id]?.k !== 'id' || tv(toks, op) !== '(') break;
      const close = matchBracket(toks, op);
      if (close < 0) break;
      if (toks[id].v === member) found = { chain, dot, open: op, close };
      j = close;
    }
    if (found) hits.push(found);
  });
  if (!hits.length) return { status: 'manual', error: `No .${member}(...) in the ${builder} chain in class ${cls}` };
  const h = hits[hits.length - 1];
  const args = splitArgs(toks, h.open, h.close);
  const loc: Loc = args.length ? { a: args[0][0], b: args[args.length - 1][1], anchor: h.dot, end: h.close } : { a: h.open, b: h.close, anchor: h.dot, end: h.close };
  if (hits.length > 1) return { status: 'manual', error: `${builder} is built ${hits.length} times with .${member}(...) in class ${cls}; Kinetic cannot tell which one counts`, loc };
  if (!args.length) return { status: 'manual', error: `.${member}() in the ${builder} chain has no argument`, loc };
  return loc;
}

/**
 * Builder calls (Pedro 2.x): found first, so the result carries the code's current value and line, then returned as a
 * manual edit with the exact text, because no Pedro 2.x member is checked against the 2.x library yet (H3).  Every
 * result is "manual" (shared/ipc.ts TargetShape).
 */
function planBuilderCall(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, shape: BuilderShape): Plan {
  const value = previewValue(edit, ctx.kotlin);
  const simple = shape.path?.length ? undefined : `.${edit.member}(${value})`;
  const asManual = (plan: Plan): Plan => {
    if (plan.result.status !== 'manual') plan.result.status = 'manual';
    if (plan.result.manualText === undefined && simple !== undefined) plan.result.manualText = simple;
    return plan;
  };
  const body = ctx.kotlin ? findKotlinChain(ctx.toks, edit.classChain, ctx.fileBase, ctx.jvmName) : findClassChain(ctx.toks, edit.classChain);
  if (!body) return asManual(missPlan(ctx, res, { status: 'manual', error: `No class ${edit.classChain.join('.')} in this file` }));
  const call = locateBuilderCall(ctx, body, shape.builder, edit.member, edit.classChain.join('.'));
  if (isMiss(call)) return asManual(missPlan(ctx, res, call));
  // A first step named like the member picks the call's own argument; the rest drills into it.
  let path = shape.path ?? [];
  let at: Loc | Miss = call;
  if (path.length && callSegs(path[0].call).segs.join('.') === edit.member) {
    const own = ownArgs(ctx, call);
    const k = path[0].index;
    if (k >= own.length) return asManual(missPlan(ctx, res, { status: 'manual', error: `.${edit.member}(...) has ${plural(own.length, 'argument')}; argument ${k + 1} is missing`, loc: call }));
    at = { ...call, a: own[k][0], b: own[k][1] };
    path = path.slice(1);
  }
  if (path.length) at = drill(ctx, at, path);
  if (isMiss(at)) return asManual(missPlan(ctx, res, at));
  return finish(ctx, edit, res, at, { kind: 'manual', error: BUILDER_MANUAL, manualText: value });
}

/** The arguments of the builder call located at `call` (its brackets are around call.a..call.b). */
function ownArgs(ctx: Ctx, call: Loc): [number, number][] {
  const open = prevCode(ctx.toks, call.a);
  return tv(ctx.toks, open) === '(' ? splitArgs(ctx.toks, open, matchBracket(ctx.toks, open)) : [];
}

/**
 * The value of a getterSet edit as code to type: a number (a whole number without ".0", because NextMecanumConfig's
 * numbers are motor ports), true or false, `<enumType>.<NAME>`, or a string literal.
 */
function getterSetValue(edit: TargetEdit, shape: GetterSetShape, kotlin = false): string {
  const v = edit.value;
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : formatDouble(v);
  if (typeof v === 'boolean') return String(v);
  if (shape.enumType && IDENT.test(v)) return `${shape.enumType.replace(/\s+/g, '')}.${v}`;
  return kotlin ? kotlinString(v) : javaString(v);
}

/** Kotlin reads a Java getter as a property: getFrontLeftModule() is frontLeftModule. */
function kotlinPropertyOf(getter: string): string {
  const m = /^(?:get|is)([A-Z][\w$]*)$/.exec(getter);
  return m ? m[1].charAt(0).toLowerCase() + m[1].slice(1) : `${getter}()`;
}

/**
 * The one `[<receiver>.]<getter>().set(<value>)` call in the class body (methods, constructors, initializers, and
 * lambdas included; comments never count): its single argument (a..b), anchored at the first token of the receiver
 * chain.  `receiver`, when given, must be the identifier right before the getter; without it any receiver counts,
 * calls included (`robot.getDriveConfig().getFrontLeftPort().set(0)`), so a call that is there is never reported missing.
 */
function locateGetterSet(ctx: Ctx, body: Body, getter: string, receiver: string | undefined, cls: string): Loc | Miss {
  const { toks } = ctx;
  const hits: Loc[] = [];
  for (let i = body.open + 1; i < body.close; i++) {
    if (toks[i].k !== 'id' || toks[i].v !== getter) continue;
    const g0 = nextCode(toks, i);
    if (tv(toks, g0) !== '(' || tv(toks, nextCode(toks, g0)) !== ')') continue;
    const dot = nextCode(toks, nextCode(toks, g0));
    const set = nextCode(toks, dot);
    const open = nextCode(toks, set);
    if (tv(toks, dot) !== '.' || tv(toks, set) !== 'set' || tv(toks, open) !== '(') continue;
    const close = matchBracket(toks, open);
    if (close < 0) continue;
    const args = splitArgs(toks, open, close);
    if (args.length !== 1) continue;
    const p = prevCode(toks, i);
    let anchor = i;
    if (tv(toks, p) === '.') {
      const r = prevCode(toks, p);
      if (receiver && (toks[r]?.k !== 'id' || toks[r].v !== receiver)) continue;
      anchor = receiverStart(toks, r);
    } else if (receiver || tv(toks, p) === 'new') continue;
    hits.push({ a: args[0][0], b: args[0][1], anchor, end: statementEnd(toks, close) });
  }
  const name = `${receiver ? receiver + '.' : ''}${getter}().set(...)`;
  if (!hits.length) return { status: 'manual', error: `No ${name} in class ${cls}; add it by hand` };
  if (hits.length > 1) {
    return { status: 'manual', error: `${name} is called ${hits.length} times in class ${cls}; Kinetic cannot tell which one counts`, loc: hits[hits.length - 1] };
  }
  return hits[0];
}

/**
 * The first token of the receiver chain that ends at token r (`config`, `this.config`, `robot.getDriveConfig()`,
 * `configs[0]`): back over names, calls, and indexes joined by dots.
 */
function receiverStart(toks: Tok[], r: number): number {
  let a = r;
  for (;;) {
    if (tv(toks, a) === ')' || tv(toks, a) === ']') {
      a = matchBracketBack(toks, a);
      const name = prevCode(toks, a);
      if (toks[name]?.k !== 'id') return a; // a parenthesized expression: (cast) or (a ? b : c)
      a = name;
    }
    const dot = prevCode(toks, a);
    if (tv(toks, dot) !== '.' || dot <= 0) return a;
    a = prevCode(toks, dot);
  }
}

/**
 * The receiver the class's other getter-then-set calls share (`config` in `config.getFrontLeftPort().set(0)`), so a
 * missing call's text to type names it too; null when there is none or more than one.
 */
function sharedGetterReceiver(ctx: Ctx, body: Body): string | null {
  const { toks } = ctx;
  const seen = new Set<string>();
  for (let i = body.open + 1; i < body.close; i++) {
    if (toks[i].k !== 'id' || !/^(?:get|is)[A-Z]/.test(toks[i].v)) continue;
    const g0 = nextCode(toks, i);
    const dot = nextCode(toks, nextCode(toks, g0));
    if (tv(toks, g0) !== '(' || tv(toks, nextCode(toks, g0)) !== ')' || tv(toks, dot) !== '.' || tv(toks, nextCode(toks, dot)) !== 'set') continue;
    const p = prevCode(toks, i);
    if (tv(toks, p) !== '.') {
      seen.add('');
      continue;
    }
    seen.add(squash(rangeText(ctx, receiverStart(toks, prevCode(toks, p)), prevCode(toks, p))));
  }
  return seen.size === 1 ? [...seen][0] || null : null;
}

/**
 * Getter then set (NextFTC `NextMecanumConfig`, DRIVE-TUNING-SPEC §5.6): `<receiver>.<getter>().set(<value>)`.  Only the
 * argument of the one call in the class changes; the receiver as the code writes it, the code's enum qualifier, and the
 * code's number style are kept.  A missing call is manual with the exact text to type; Kotlin files are read-only here
 * (manual, with the property form Kotlin uses for a Java getter).
 */
function planGetterSet(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, shape: GetterSetShape): Plan {
  const value = getterSetValue(edit, shape, ctx.kotlin);
  const recv = shape.receiver ? `${shape.receiver}.` : '';
  if (ctx.kotlin) {
    res.status = 'manual';
    res.error = KOTLIN_MANUAL;
    res.manualText = `${recv}${kotlinPropertyOf(shape.getter)}.set(${value})`;
    return { result: res, repls: [], region: [0, 0] };
  }
  const body = findClassChain(ctx.toks, edit.classChain);
  if (!body) return missPlan(ctx, res, { status: 'missing', error: `No class ${edit.classChain.join('.')} in this file` });
  const loc = locateGetterSet(ctx, body, shape.getter, shape.receiver, edit.classChain.join('.'));
  if (isMiss(loc)) {
    const plan = missPlan(ctx, res, loc);
    if (!loc.loc) {
      const shared = shape.receiver ? null : sharedGetterReceiver(ctx, body);
      plan.result.manualText = `${shared ? shared + '.' : recv}${shape.getter}().set(${value});`;
    }
    return plan;
  }
  const mode: Mode = shape.enumType ? { m: 'enum', enumType: shape.enumType } : { m: 'literal' };
  const d = decide(ctx, loc, mode, edit.value, edit.replaceableDefaults);
  if (d.kind === 'manual' && d.manualText !== undefined) d.manualText = value;
  return finish(ctx, edit, res, loc, d);
}

/** The shapes the Kotlin mode writes: fields, constructor and factory arguments, enums, and calls (field or call sites). */
function kotlinWrites(shape: TargetShape): boolean {
  switch (shape.kind) {
    case 'staticField':
    case 'instanceField':
    case 'callArgs':
      return true;
    case 'constructorArgs':
    case 'factoryArgs':
    case 'enumConstant':
    case 'encoderConstant':
      return shape.site.at === 'field' || shape.site.at === 'call';
    default:
      return false;
  }
}

/** Same target twice (same class chain, member, and shape): the last one wins, like writeTunables. */
function targetKey(e: TargetEdit): string {
  return JSON.stringify([e.classChain, e.member, e.shape]);
}

const overlaps = (x: Repl, y: Repl) => {
  if (x.s === x.e && y.s === y.e) return false; // two insertions at one point both go in
  if (x.s === x.e) return y.s < x.s && x.s < y.e;
  if (y.s === y.e) return x.s < y.s && y.s < x.e;
  return x.s < y.e && y.s < x.e;
};
const sameRepl = (x: Repl, y: Repl) => x.s === y.s && x.e === y.e && x.text === y.text;

/**
 * Applies target edits to one Java file's text (every edit's `file` is this file).  Returns the new text and one result
 * per edit, in order (`file` = the given path, baseHash '' for the caller to fill).  Pure; never throws for a target
 * problem (that is the result's status), only for a malformed edit the input check would have refused.
 * opts.language 'kotlin': the file is Kotlin (INTEROP-SPEC §6.8); shapes the Kotlin mode does not write are manual.
 */
export function applyTargetEdits(src: string, file: string, edits: TargetEdit[], opts: { language?: SourceLanguage } = {}): { text: string; results: TargetEditResult[] } {
  const kotlin = opts.language === 'kotlin';
  const ctx: Ctx = kotlin
    ? { src, toks: tokenizeKotlin(src), eol: detectEol(src), kotlin, fileBase: kotlinFileBase(file), jvmName: kotlinJvmName(src) }
    : { src, toks: tokenize(src), eol: detectEol(src) };
  const lastOf = new Map<string, number>();
  edits.forEach((e, i) => lastOf.set(targetKey(e), i));
  const plans: Plan[] = [];
  const accepted: { r: Repl; order: number }[] = [];
  edits.forEach((edit, i) => {
    if (lastOf.get(targetKey(edit)) !== i) {
      const res = baseResult(file, edit);
      res.status = 'unchanged';
      res.ok = true;
      res.unchanged = true;
      res.warning = 'the same target is edited again later in this write; the later value is used';
      plans.push({ result: res, repls: [], region: [0, 0] });
      return;
    }
    const plan = planEdit(ctx, file, edit);
    // One `// Kinetic:` line per statement: a comment that another value of the same statement already inserts or
    // updates (two arguments of one constructor) is left to that one; the value itself still goes in.
    const collides = (r: Repl) => accepted.some((a) => sameRepl(a.r, r) || overlaps(a.r, r) || (a.r.comment && a.r.s === r.s && a.r.e === r.e));
    plan.repls = plan.repls.filter((r) => !(r.comment && collides(r)));
    const fresh = plan.repls.filter((r) => !accepted.some((a) => sameRepl(a.r, r)));
    if (fresh.some((r) => accepted.some((a) => overlaps(a.r, r)))) {
      plan.result.status = 'manual';
      plan.result.ok = false;
      plan.result.error = 'This value shares code with another value in the same write; edit it by hand';
      plan.result.after = plan.result.before;
      plan.repls = [];
    } else {
      for (const r of fresh) accepted.push({ r, order: accepted.length });
    }
    plans.push(plan);
  });

  // Apply from the end (ties: the later insertion first, so insertions at one point keep their order).
  const sorted = [...accepted].sort((x, y) => y.r.s - x.r.s || y.order - x.order);
  let out = src;
  for (const { r } of sorted) out = out.slice(0, r.s) + r.text + out.slice(r.e);

  for (const plan of plans) {
    const res = plan.result;
    if (res.status !== 'ok') continue;
    let [a, b] = plan.region;
    let da = 0;
    let db = 0;
    for (const { r } of accepted) {
      const delta = r.text.length - (r.e - r.s);
      const insertAtStart = r.s === r.e && r.s === a;
      if (r.e <= a && !insertAtStart) da += delta;
      if (r.e <= b) db += delta;
    }
    a += da;
    b += db;
    res.after = out.slice(a, b);
  }
  return { text: out, results: plans.map((p) => p.result) };
}

// ------------------------------------------------------------------------------------------------
// FTCLib and SolversLib patterns (INTEROP-SPEC §4.7 "Write to code" row and §6.8, T25)
// ------------------------------------------------------------------------------------------------
// The two libraries share these member names (packages com.arcrobotics.ftclib and com.seattlesolvers.solverslib), so
// one entry serves both.  Each entry is a writer shape above, never a second copy of the engine: Drive Tuning and
// Mechanisms (MECHANISM-TOOLS-SPEC T34, path C) build their TargetEdits with ftclibTarget and send them through
// source.writeTargets unchanged.  InterpLUT's get() throws at the table ends, so Kinetic only writes lut.add rows and
// never calls get().

/** The ids of the FTCLib and SolversLib writer patterns. */
export type FtcLibPatternId = 'setVeloCoefficients' | 'setFeedforwardCoefficients' | 'setPositionCoefficient' | 'pidfController' | 'lutAdd';

export interface FtcLibPattern {
  id: FtcLibPatternId;
  /** How the code reads (Java; Kotlin drops `new`). */
  form: string;
  /** The libraries whose classes use these names. */
  libraries: readonly ('ftclib' | 'solverslib')[];
  /** The value names in argument order; lutAdd's x is the row key (opts.key), and only y is written. */
  args: readonly string[];
}

const BOTH = ['ftclib', 'solverslib'] as const;

export const FTCLIB_PATTERNS: readonly FtcLibPattern[] = [
  { id: 'setVeloCoefficients', form: 'motor.setVeloCoefficients(kP, kI, kD)', libraries: BOTH, args: ['kP', 'kI', 'kD'] },
  { id: 'setFeedforwardCoefficients', form: 'motor.setFeedforwardCoefficients(kS, kV, kA)', libraries: BOTH, args: ['kS', 'kV', 'kA'] },
  { id: 'setPositionCoefficient', form: 'motor.setPositionCoefficient(kP)', libraries: BOTH, args: ['kP'] },
  { id: 'pidfController', form: 'new PIDFController(kP, kI, kD, kF)', libraries: BOTH, args: ['kP', 'kI', 'kD', 'kF'] },
  { id: 'lutAdd', form: 'lut.add(x, y)', libraries: BOTH, args: ['x', 'y'] },
];

/** Where an FTCLib value is and what to write there. */
export interface FtcLibTargetOptions {
  /** The .java or .kt file, relative to the project folder or absolute inside it. */
  file: string;
  /** Outer class first. */
  classChain: string[];
  /** Which value of the pattern (one of its args; lutAdd writes only y). */
  arg: string;
  value: number;
  /** The motor variable of a setter, or the table variable of lut.add (absent: a call with no receiver). */
  receiver?: string;
  /** pidfController: the field (or the variable assigned in `method`) that holds the controller. */
  holder?: string;
  /** pidfController: the method or constructor that assigns the holder (absent: the field's own initializer). */
  method?: string;
  /** lutAdd: the row's x, which picks the one lut.add(x, ...) call to change. */
  key?: number;
  id?: string;
  lastWritten?: number;
  comment?: string;
  ownership?: TargetEdit['ownership'];
}

/** The pattern entry with this id. */
export function ftclibPattern(id: FtcLibPatternId): FtcLibPattern {
  const p = FTCLIB_PATTERNS.find((x) => x.id === id);
  if (!p) throw new Error(`No FTCLib pattern ${JSON.stringify(id)}`);
  return p;
}

/** A TargetEdit for one value of an FTCLib or SolversLib pattern (for source.writeTargets). */
export function ftclibTarget(id: FtcLibPatternId, o: FtcLibTargetOptions): TargetEdit {
  const p = ftclibPattern(id);
  const index = p.args.indexOf(o.arg);
  if (index < 0 || (id === 'lutAdd' && o.arg !== 'y')) {
    throw new Error(`${p.form}: the value must be ${id === 'lutAdd' ? 'y (x is the row key)' : p.args.join(', ')}`);
  }
  let member: string;
  let shape: TargetShape;
  if (id === 'pidfController') {
    if (!o.holder) throw new Error(`${p.form}: holder (the field or variable that holds the controller) is required`);
    member = o.holder;
    shape = { kind: 'constructorArgs', site: o.method ? { at: 'assignment', method: o.method } : { at: 'field' }, path: [{ call: 'new PIDFController', index }] };
  } else if (id === 'lutAdd') {
    if (o.key === undefined || !Number.isFinite(o.key)) throw new Error(`${p.form}: key (the row's x) is required`);
    member = 'add';
    const s: CallArgsShape = { kind: 'callArgs', receiver: o.receiver, index, match: { index: 0, value: o.key } };
    shape = s;
  } else {
    member = id;
    shape = { kind: 'callArgs', receiver: o.receiver, index };
  }
  const edit: TargetEdit = { file: o.file, classChain: [...o.classChain], member, shape, value: o.value };
  if (o.id !== undefined) edit.id = o.id;
  if (o.lastWritten !== undefined) edit.lastWritten = o.lastWritten;
  if (o.comment !== undefined) edit.comment = o.comment;
  if (o.ownership !== undefined) edit.ownership = o.ownership;
  return edit;
}

// ------------------------------------------------------------------------------------------------ hub velocity control
// Mechanisms Save step guard: a Kinetic flywheel or roller class runs the motor in RUN_WITHOUT_ENCODER with volts gains,
// so a robot whose code already runs that motor with the hub's own velocity loop would have two controllers fighting.
// findHubVelocityUse reads one Java (or Kotlin call-syntax) file and reports each call that uses the hub's velocity
// control on one of the mechanism's motors.  Pure: the renderer reads the files and calls this.

/** The calls that mean the hub's velocity control runs the motor. */
export type HubVelocityCall = 'setVelocity' | 'setVelocityPIDFCoefficients' | 'setPIDFCoefficients' | 'setMode';

/** One call on a mechanism motor that uses the hub's velocity control. */
export interface HubVelocityUse {
  /** The motor's configuration name (one of the names asked for). */
  motor: string;
  call: HubVelocityCall;
  /** 1-based line of the call. */
  line: number;
  /** The variable the call is on, or null for a call on a `hardwareMap.get(...)` result. */
  receiver: string | null;
  /**
   * How the call was tied to the motor: `name` (the variable has the motor's name, or the call is on a
   * `hardwareMap.get(..., "name")` result), `field` (the variable is assigned from `hardwareMap.get(..., "name")` in this
   * file), or `file` (the variable could not be resolved, and the motor's name is in this file).
   */
  how: 'name' | 'field' | 'file';
  /** The call as written, on one line (at most 120 characters). */
  text: string;
}

const HUB_VELOCITY_CALLS: ReadonlySet<string> = new Set(['setVelocity', 'setVelocityPIDFCoefficients', 'setPIDFCoefficients', 'setMode']);
const CLOSE_OF: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** The value of a Java string literal token ("a\"b" → a"b); simple escapes only. */
function stringLiteralValue(v: string): string {
  return v.slice(1, -1).replace(/\\(.)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

/** Index of the token opening the bracket closed at toks[i] (scanning back). */
function matchBracketBack(toks: Tok[], i: number): number {
  const close = toks[i].v;
  const open = CLOSE_OF[close];
  let depth = 0;
  for (let j = i; j >= 0; j--) {
    const t = toks[j];
    if (t.k !== 'op') continue;
    if (t.v === close) depth++;
    else if (t.v === open) {
      depth--;
      if (depth === 0) return j;
    }
  }
  return 0;
}

/** The top-level arguments of the call whose `(` is toks[open], as token index ranges [start, end). */
const callArgs = (toks: Tok[], open: number): [number, number][] =>
  splitArgs(toks, open, matchBracket(toks, open)).map(([a, b]): [number, number] => [a, b + 1]);

/**
 * The calls in one source file that run one of `motorNames` with the hub's velocity control:
 * `setVelocity(...)` (DcMotorEx), `setVelocityPIDFCoefficients(...)`, `setPIDFCoefficients(RunMode.RUN_USING_ENCODER, ...)`,
 * and `setMode(RunMode.RUN_USING_ENCODER)`.  A call is tied to a motor by its variable: a variable assigned from
 * `<map>.get(<Type>.class, "<name>")` or `<map>.dcMotor.get("<name>")` in this file (a `static final String` constant
 * for the name counts), a variable named like the motor, or a call straight on such a `get(...)`.  A call whose variable
 * cannot be resolved (a constructor parameter, another class's field) counts for every motor whose name is a string in
 * this file; a variable bound to another device never counts.  Comments are ignored.  Sorted by line.
 */
export function findHubVelocityUse(src: string, motorNames: readonly string[]): HubVelocityUse[] {
  const wanted = new Set(motorNames.filter((n) => typeof n === 'string' && n.length > 0));
  if (wanted.size === 0) return [];
  const toks = tokenize(src).filter((t) => t.k !== 'com');
  // String constants: NAME = "text";
  const consts = new Map<string, string>();
  for (let i = 0; i + 3 < toks.length; i++) {
    if (toks[i].k === 'id' && toks[i + 1].v === '=' && toks[i + 2].k === 'str' && (toks[i + 3].v === ';' || toks[i + 3].v === ',')) {
      consts.set(toks[i].v, stringLiteralValue(toks[i + 2].v));
    }
  }
  const valueOf = (a: number, b: number): string | null => {
    if (b - a !== 1) return null;
    const t = toks[a];
    if (t.k === 'str') return stringLiteralValue(t.v);
    if (t.k === 'id') return consts.get(t.v) ?? null;
    return null;
  };
  // The device name of a `get(...)` call whose `(` is toks[open]: its last argument, as a string.
  const getName = (open: number): string | null => {
    const args = callArgs(toks, open);
    const last = args[args.length - 1];
    return last ? valueOf(last[0], last[1]) : null;
  };
  const namesInFile = new Set<string>();
  for (const t of toks) {
    if (t.k === 'str') {
      const v = stringLiteralValue(t.v);
      if (wanted.has(v)) namesInFile.add(v);
    }
  }
  for (const v of consts.values()) if (wanted.has(v)) namesInFile.add(v);

  // Bindings: variable = (Cast) map.get(Type.class, "name")
  const bindings = new Map<string, Set<string>>();
  for (let i = 1; i + 1 < toks.length; i++) {
    if (toks[i].k !== 'id' || toks[i].v !== 'get' || toks[i - 1].v !== '.' || toks[i + 1].v !== '(') continue;
    const name = getName(i + 1);
    if (name == null) continue;
    let depth = 0;
    for (let j = i - 1; j >= 0; j--) {
      const t = toks[j];
      if (t.k === 'op' && (t.v === ')' || t.v === ']')) depth++;
      else if (t.k === 'op' && (t.v === '(' || t.v === '[')) {
        if (depth === 0) break; // the get(...) is an argument of something else
        depth--;
      } else if (depth === 0 && t.k === 'op' && (t.v === ';' || t.v === '{' || t.v === '}' || t.v === ',')) break;
      else if (depth === 0 && t.k === 'op' && t.v === '=') {
        const target = toks[j - 1];
        if (target && target.k === 'id') {
          const set = bindings.get(target.v) ?? new Set<string>();
          set.add(name);
          bindings.set(target.v, set);
        }
        break;
      }
    }
  }

  const out: HubVelocityUse[] = [];
  const seen = new Set<string>();
  const add = (u: HubVelocityUse) => {
    const key = `${u.motor}|${u.line}|${u.call}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(u);
  };
  for (let i = 2; i + 1 < toks.length; i++) {
    const t = toks[i];
    if (t.k !== 'id' || !HUB_VELOCITY_CALLS.has(t.v) || toks[i - 1].v !== '.' || toks[i + 1].v !== '(') continue;
    const call = t.v as HubVelocityCall;
    const args = callArgs(toks, i + 1);
    const close = matchBracket(toks, i + 1);
    const usesEncoderMode = (a: [number, number] | undefined) => !!a && toks.slice(a[0], a[1]).some((x) => x.k === 'id' && x.v === 'RUN_USING_ENCODER');
    if (call === 'setPIDFCoefficients' && !usesEncoderMode(args[0])) continue;
    if (call === 'setMode' && !usesEncoderMode(args[0])) continue;
    if (call === 'setVelocity' && args.length === 0) continue;
    // The receiver: the token before the dot.
    const r = toks[i - 2];
    let receiver: string | null = null;
    let direct: string | null = null;
    let start = i - 2;
    if (r.k === 'id') receiver = r.v;
    else if (r.k === 'op' && r.v === ')') {
      const open = matchBracketBack(toks, i - 2);
      start = open;
      const before = toks[open - 1];
      if (before && before.k === 'id' && before.v === 'get' && toks[open - 2]?.v === '.') {
        direct = getName(open);
        start = open - 1;
      } else {
        // ((DcMotorEx) shooter).setVelocity(...): the last name inside the parentheses
        for (let j = i - 3; j > open; j--) {
          if (toks[j].k === 'id') {
            receiver = toks[j].v;
            break;
          }
          if (toks[j].k === 'op' && toks[j].v !== ')') break;
        }
      }
    } else continue;
    // walk back over a dotted chain (this.shooter, robot.shooter, hardwareMap.get) for the text
    while (start >= 2 && toks[start - 1].v === '.' && toks[start - 2].k === 'id') start -= 2;
    const raw = src.slice(toks[start].s, toks[close].e).replace(/\s+/g, ' ').trim();
    const text = raw.length > 120 ? `${raw.slice(0, 117)}...` : raw;
    const line = lineOf(src, t.s);
    if (direct != null) {
      if (wanted.has(direct)) add({ motor: direct, call, line, receiver: null, how: 'name', text });
      continue;
    }
    if (receiver == null) continue;
    const bound = bindings.get(receiver);
    if (bound && bound.size) {
      for (const n of bound) if (wanted.has(n)) add({ motor: n, call, line, receiver, how: 'field', text });
      continue;
    }
    if (wanted.has(receiver)) {
      add({ motor: receiver, call, line, receiver, how: 'name', text });
      continue;
    }
    for (const n of namesInFile) add({ motor: n, call, line, receiver, how: 'file', text });
  }
  return out.sort((a, b) => a.line - b.line || a.motor.localeCompare(b.motor));
}
