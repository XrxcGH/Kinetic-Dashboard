// The builderCall and getterSet shapes of the writer patterns (javaPatterns.ts).
import type { TargetEdit, TargetEditResult } from '../../shared/ipc';
import { plural } from '../../shared/plural.ts';
import { findClassChain } from './javaSource.ts';
import { formatDouble, javaString } from './javaLiterals.ts';
import { matchBracket } from './javaTokens.ts';
import type { Body } from './javaSource.ts';
import type { Tok } from './javaTokens.ts';
import { kotlinString } from './kotlinSource.ts';
import { type BuilderShape, type GetterSetShape, IDENT } from './javaPatternShapes.ts';
import {
  callSegs,
  type Ctx,
  matchBracketBack,
  nextCode,
  prevCode,
  qualifiedAt,
  rangeText,
  splitArgs,
  squash,
  suffixMatch,
  tv,
} from './javaPatternTokens.ts';
import { drill, findBody, isMiss, type Loc, type Miss, statementEnd } from './javaPatternSites.ts';
import { decide, type Mode } from './javaPatternValues.ts';
import { finish, missPlan, type Plan, previewValue } from './javaPatternPlan.ts';

const BUILDER_MANUAL = 'Kinetic does not write builder calls yet; type it by hand';
export const KOTLIN_MANUAL = 'Kinetic does not write this kind of value in Kotlin files yet; edit it by hand';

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
 * manual edit with the exact text, because no Pedro 2.x member is checked against the 2.x library yet.  Every
 * result is "manual" (shared/ipc.ts TargetShape).
 */
export function planBuilderCall(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, shape: BuilderShape): Plan {
  const value = previewValue(edit, ctx.kotlin);
  const simple = shape.path?.length ? undefined : `.${edit.member}(${value})`;
  const asManual = (plan: Plan): Plan => {
    plan.result.status = 'manual';
    if (plan.result.manualText === undefined && simple !== undefined) plan.result.manualText = simple;
    return plan;
  };
  const body = findBody(ctx, edit.classChain);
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
 * Getter then set (NextFTC `NextMecanumConfig`): `<receiver>.<getter>().set(<value>)`.  Only the
 * argument of the one call in the class changes; the receiver as the code writes it, the code's enum qualifier, and the
 * code's number style are kept.  A missing call is manual with the exact text to type; Kotlin files are read-only here
 * (manual, with the property form Kotlin uses for a Java getter).
 */
export function planGetterSet(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, shape: GetterSetShape): Plan {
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
