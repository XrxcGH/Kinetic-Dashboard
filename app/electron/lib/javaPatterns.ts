// The writer engine: every Kinetic writer that edits a value in the team's Java or Kotlin code (Drive Tuning, Mechanisms,
// Tunables, and the starter template) goes through applyTargetEdits.  Rules:
//   - every edit is scoped by file + class chain + member, never by a name alone (Road Runner's localizers all have a
//     PARAMS with the same field names; Pedro's ConfigVars are bound by the config type, never by a local's name);
//   - only the value tokens change: comments, line endings (CRLF too), tabs, and spacing are kept, and a second run
//     changes nothing;
//   - a value that references another constant is never written; an expression is replaced only when the target lists
//     it as a replaceable default (`= inPerTick`, `Math.PI`); any other expression is "manual" with the text to type;
//   - "You changed this in code": the code differs from lastWritten and from the new value, so it is kept by default.
// The javaPattern*.ts files hold its parts: shapes and input checks, token helpers, sites, values, plans, and the shapes
// with their own planner.  Pure (no fs, no Electron): electron/ipc/source.ts reads and writes the files, and node tests
// import this module, so runtime imports carry the .ts suffix and shared types are type-only.
import type { ArgStep, TargetEdit, TargetEditResult, TargetShape, ValueSite } from '../../shared/ipc';
import { detectEol, tokenize } from './javaSource.ts';
import { kotlinFileBase, kotlinJvmName, tokenizeKotlin } from './kotlinSource.ts';
import type { BuilderShape, CallArgsShape, CallSite, GetterSetShape } from './javaPatternShapes.ts';
import type { Ctx } from './javaPatternTokens.ts';
import { drill, findBody, isMiss, locateSite } from './javaPatternSites.ts';
import { decide, encoderName, modeFor } from './javaPatternValues.ts';
import { baseResult, finish, missPlan, type Plan, type Repl } from './javaPatternPlan.ts';
import { planPiecewise, planSetDirection } from './javaPatternStatements.ts';
import { KOTLIN_MANUAL, planBuilderCall, planGetterSet } from './javaPatternCalls.ts';

/** The language of the file a writer edits. */
export type SourceLanguage = 'java' | 'kotlin';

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
    const body = findBody(ctx, edit.classChain);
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
 * opts.language 'kotlin': the file is Kotlin; shapes the Kotlin mode does not write are manual.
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
