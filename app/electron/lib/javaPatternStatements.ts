// The piecewiseLocal and setDirection shapes of the writer patterns (javaPatterns.ts).
import type { ArgStep, TargetEdit, TargetEditResult, TargetShape } from '../../shared/ipc';
import { lineOf, matchBracket } from './javaSource.ts';
import type { Body } from './javaSource.ts';
import {
  type Ctx,
  findTopLevel,
  indentAt,
  kindOf,
  lineEnd,
  lineStart,
  nextCode,
  prevCode,
  qualifiedAt,
  sameValue,
  splitArgs,
  suffixMatch,
  tv,
} from './javaPatternTokens.ts';
import { drill, isMiss, type Loc, methodBodies, statementEnd } from './javaPatternSites.ts';
import { decide, enumName } from './javaPatternValues.ts';
import { commentRepl, finish, KINETIC_COMMENT, missPlan, type Plan, regionOf } from './javaPatternPlan.ts';

/** Default operand path of Controller.piecewise(...) (Pedro 3 translational): Controller.proportional(<kP>). */
const DEFAULT_GAIN: ArgStep[] = [{ call: 'Controller.proportional', index: 0 }];
const DEFAULT_DIRECTION_ENUM = 'DcMotorSimple.Direction';

/** Controller.piecewise(<secondary>).put(<threshold>, <primary>) at loc. */
export function planPiecewise(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, body: Body, loc: Loc, shape: Extract<TargetShape, { kind: 'piecewiseLocal' }>): Plan {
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
      const endTok = findTopLevel(toks, eq + 1, body.close, [';', ',']);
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

/** <member>.setDirection(<enum>.<value>); edit, uncomment, or insert. */
export function planSetDirection(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, body: Body, shape: Extract<TargetShape, { kind: 'setDirection' }>): Plan {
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
      const semi = findTopLevel(toks, i + 1, m.close, [';']);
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
