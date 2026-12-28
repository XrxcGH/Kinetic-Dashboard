// Token helpers of the writer patterns (javaPatterns.ts): positions in the text, names, calls and their arguments, and
// literals.  Token ranges a..b include both ends.
import { formatDouble, formatFloat, javaString, parseJavaNumber } from './javaLiterals.ts';
import { matchBracket, tokenize } from './javaTokens.ts';
import type { Tok } from './javaTokens.ts';
import type { Value } from './javaPatternShapes.ts';

/** The file being edited. */
export interface Ctx {
  src: string;
  toks: Tok[];
  eol: string;
  /** A Kotlin file: tokens from tokenizeKotlin, properties from kotlinSource.ts, calls without `new`. */
  kotlin?: boolean;
  fileBase?: string;
  jvmName?: string;
}

export function nextCode(toks: Tok[], i: number): number {
  for (let j = i + 1; j < toks.length; j++) if (toks[j].k !== 'com') return j;
  return -1;
}
export function prevCode(toks: Tok[], i: number): number {
  for (let j = i - 1; j >= 0; j--) if (toks[j].k !== 'com') return j;
  return -1;
}
export const tv = (toks: Tok[], i: number) => (i >= 0 && i < toks.length ? toks[i].v : '');

export function lineStart(src: string, offset: number): number {
  const a = src.lastIndexOf('\n', offset - 1);
  return a < 0 ? 0 : a + 1;
}
export function lineEnd(src: string, offset: number): number {
  let i = offset;
  while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
  return i;
}
export function indentAt(src: string, offset: number): string {
  const ls = lineStart(src, offset);
  return /^[ \t]*/.exec(src.slice(ls, offset))?.[0] ?? '';
}

export function rangeText(ctx: Ctx, a: number, b: number): string {
  return ctx.src.slice(ctx.toks[a].s, ctx.toks[b].e);
}

/** Whitespace and comments removed: the form two expressions are compared in. */
export function squash(text: string): string {
  return tokenize(text)
    .filter((t) => t.k !== 'com')
    .map((t) => t.v)
    .join('');
}

/** Qualified name starting at token i (`a.b.c`): its segments and the last token index. */
export function qualifiedAt(toks: Tok[], i: number): { segs: string[]; end: number } | null {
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
export function suffixMatch(a: string[], b: string[]): boolean {
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (!s.length) return false;
  return s.every((x, i) => x === l[l.length - s.length + i]);
}

export function callSegs(call: string): { isNew: boolean; segs: string[] } {
  const t = call.trim();
  const isNew = /^new\s/.test(t);
  return { isNew, segs: t.replace(/^new\s+/, '').split('.').map((x) => x.trim()) };
}

/** Comma-separated arguments between the brackets open..close (token ranges, comments trimmed off the ends). */
export function splitArgs(toks: Tok[], open: number, close: number): [number, number][] {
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

const CLOSE_OF: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Index of the token opening the bracket closed at toks[i] (scanning back). */
export function matchBracketBack(toks: Tok[], i: number): number {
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

/** The first token from `from` up to `to` that is one of `stops` outside any bracket, or -1. */
export function findTopLevel(toks: Tok[], from: number, to: number, stops: readonly string[]): number {
  let depth = 0;
  for (let k = from; k < to; k++) {
    const v = toks[k].k === 'op' ? toks[k].v : '';
    if (v === '(' || v === '[' || v === '{') depth++;
    else if (v === ')' || v === ']' || v === '}') depth--;
    else if (depth === 0 && stops.includes(v)) return k;
  }
  return -1;
}

interface CallInfo {
  isNew: boolean;
  segs: string[];
  open: number;
  close: number;
}

/** The call that is exactly the expression a..b: `new Q.Name<...>(args)` or `Q.name(args)`. */
export function callAt(toks: Tok[], a: number, b: number): CallInfo | null {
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

export function callMatches(c: CallInfo, want: string, kotlin = false): boolean {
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

export function kindOf(ctx: Ctx, a: number, b: number): Kind {
  if (isPlainLiteral(rangeText(ctx, a, b))) return 'literal';
  return isQualifiedName(ctx.toks, a, b) ? 'name' : 'expr';
}

/** The value a literal stands for (number, boolean, or the raw text for strings and chars). */
export function literalValue(text: string): Value | null {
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

export function sameValue(a: Value | null | undefined, b: Value | null | undefined): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
  return a === b;
}

/** A literal for a value with no declared type (an argument, a ConfigVar), in the style of `orig` when given. */
export function formatUntyped(v: Value, orig?: string): string {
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
export function staticallyImported(src: string, enumType: string, name: string): boolean {
  const last = enumType.split('.').pop()!.replace(/\$/g, '\\$');
  return new RegExp(`^\\s*import\\s+static\\s+[\\w$.]*\\b${last}\\s*\\.\\s*(?:\\*|${name.replace(/\$/g, '\\$')})\\s*;`, 'm').test(src);
}
