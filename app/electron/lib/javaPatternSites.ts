// Where a target's value expression is in the code (javaPatterns.ts): fields, ConfigVars, assignments, and calls, then down
// through constructor and factory arguments.
import type { ArgStep, TargetEditResult, ValueSite } from '../../shared/ipc';
import { plural } from '../../shared/plural.ts';
import { findClassChain, listFields } from './javaSource.ts';
import { matchBracket } from './javaTokens.ts';
import { parseJavaNumber } from './javaLiterals.ts';
import type { Body, FieldDecl } from './javaSource.ts';
import type { Tok } from './javaTokens.ts';
import { constValMessage, findKotlinChain, findStaticProp, instancePropMessage, listKotlinProps } from './kotlinSource.ts';
import type { KotlinBody, KotlinProp } from './kotlinSource.ts';
import type { CallMatch, CallSite } from './javaPatternShapes.ts';
import {
  callAt,
  callMatches,
  type Ctx,
  findTopLevel,
  formatUntyped,
  kindOf,
  nextCode,
  prevCode,
  rangeText,
  sameValue,
  splitArgs,
  squash,
  tv,
} from './javaPatternTokens.ts';

type Status = TargetEditResult['status'];

/** A value expression (tokens a..b) and the statement around it (anchor..end) for the preview and the comment. */
export interface Loc {
  a: number;
  b: number;
  anchor: number;
  end: number;
  field?: FieldDecl;
}

/** Why a target could not be located or written. */
export interface Miss {
  status: Exclude<Status, 'ok' | 'unchanged' | 'stale'>;
  error: string;
  loc?: Loc;
  current?: string;
}

export const isMiss = (x: Loc | Miss): x is Miss => 'status' in x;

/** The body of the target's class (outer class first), or null when the file has no such class. */
export function findBody(ctx: Ctx, chain: string[]) {
  return ctx.kotlin ? findKotlinChain(ctx.toks, chain, ctx.fileBase, ctx.jvmName) : findClassChain(ctx.toks, chain);
}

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
export function statementEnd(toks: Tok[], from: number): number {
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

export function methodBodies(ctx: Ctx, body: Body, chain: string[], method: string | undefined): Body[] {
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
      const semi = findTopLevel(toks, eq + 1, m.close, [';']);
      if (semi < 0) continue;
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
  // A val is written like Java's static final (source only); a const val never is.
  if (prop.modifiers.includes('const')) return { status: 'manual', error: constValMessage(member) };
  if (prop.eqTok < 0) return { status: 'missing', error: `${member} in ${cls} has no value (= ...) to change` };
  return { a: prop.initStart, b: prevCode(toks, prop.initEnd), anchor: prop.stmtStart, end: prop.stmtEnd, field: propAsField(prop) };
}

export function locateSite(ctx: Ctx, body: Body, chain: string[], member: string, site: ValueSite): Loc | Miss {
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
export function drill(ctx: Ctx, loc: Loc, path: ArgStep[] | undefined): Loc | Miss {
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
