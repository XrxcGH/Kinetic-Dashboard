// The planned text changes of one target edit, and its result with the before text and the `// Kinetic:` line
// (javaPatterns.ts).
import type { TargetEdit, TargetEditResult } from '../../shared/ipc';
import { formatDouble, javaString } from './javaLiterals.ts';
import { lineOf } from './javaTokens.ts';
import { kotlinString } from './kotlinSource.ts';
import { type BuilderShape, IDENT, type Value } from './javaPatternShapes.ts';
import { type Ctx, indentAt, lineEnd, lineStart, rangeText, sameValue, squash } from './javaPatternTokens.ts';
import type { Loc, Miss } from './javaPatternSites.ts';
import type { Decision } from './javaPatternValues.ts';

/** The marker of the dated comment line Kinetic keeps above a value it wrote. */
export const KINETIC_COMMENT = '// Kinetic: ';

export interface Repl {
  s: number;
  e: number;
  text: string;
  /** The `// Kinetic:` line (insert or in-place update), not a value. */
  comment?: true;
}

export interface Plan {
  result: TargetEditResult;
  repls: Repl[];
  region: [number, number];
}

/** The region (whole lines) of the statement around a location. */
export function regionOf(ctx: Ctx, anchor: number, end: number): [number, number] {
  return [lineStart(ctx.src, ctx.toks[anchor].s), lineEnd(ctx.src, ctx.toks[end].e)];
}

/** The `// Kinetic: ...` line above the anchor's line: updated in place, else inserted (same indentation). */
export function commentRepl(ctx: Ctx, anchor: number, comment: string): { repl: Repl; prevLine: number | null } {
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

export function baseResult(file: string, edit: TargetEdit): TargetEditResult {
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

export function previewValue(edit: TargetEdit, kotlin = false): string {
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
export function finish(ctx: Ctx, edit: TargetEdit, res: TargetEditResult, loc: Loc, d: Decision, regionLoc: Loc = loc): Plan {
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

export function missPlan(ctx: Ctx, res: TargetEditResult, miss: Miss): Plan {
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
