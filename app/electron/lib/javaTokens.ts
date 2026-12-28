// The tokens of a Java file, and where its lines and brackets are.

export type TokKind = 'id' | 'num' | 'str' | 'chr' | 'txt' | 'op' | 'com';
export interface Tok {
  k: TokKind;
  s: number; // start offset
  e: number; // end offset (exclusive)
  v: string; // text
  doc?: boolean; // a /** Javadoc */ comment
}

const OPS = [
  '>>>=', '<<=', '>>=', '>>>', '...', '->', '::', '++', '--', '&&', '||', '==', '!=', '<=', '>=',
  '+=', '-=', '*=', '/=', '&=', '|=', '^=', '%=', '<<',
];
const NUM_RE =
  /^(?:0[xX][0-9a-fA-F_]*(?:\.[0-9a-fA-F_]*)?(?:[pP][+-]?\d+)?[lLfFdD]?|0[bB][01_]+[lL]?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[lLfFdD]?)/;
const ID_START = /[\p{L}_$]/u;
const ID_PART = /[\p{L}\p{N}_$]/u;

export function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f' || c === '﻿') {
      i++;
      continue;
    }
    const start = i;
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
      toks.push({ k: 'com', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      const v = src.slice(start, i);
      toks.push({ k: 'com', s: start, e: i, v, doc: v.startsWith('/**') && v !== '/**/' });
      continue;
    }
    if (c === '"' && src.startsWith('"""', i)) {
      i += 3;
      while (i < n && !src.startsWith('"""', i)) i += src[i] === '\\' ? 2 : 1;
      i = Math.min(n, i + 3);
      toks.push({ k: 'txt', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < n && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
      i = Math.min(n, i + 1);
      toks.push({ k: c === '"' ? 'str' : 'chr', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      const m = NUM_RE.exec(src.slice(i, i + 80));
      i += m ? m[0].length : 1;
      toks.push({ k: 'num', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    if (ID_START.test(c)) {
      i++;
      while (i < n && ID_PART.test(src[i])) i++;
      toks.push({ k: 'id', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    i += op ? op.length : 1;
    toks.push({ k: 'op', s: start, e: i, v: src.slice(start, i) });
  }
  return toks;
}

/** 1-based line number of an offset. */
export function lineOf(src: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < src.length; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

export function lineStart(src: string, offset: number): number {
  const a = src.lastIndexOf('\n', offset - 1);
  return a < 0 ? 0 : a + 1;
}
export function lineEnd(src: string, offset: number): number {
  let i = offset;
  while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
  return i;
}
/** Whitespace at the start of the line containing offset. */
export function indentAt(src: string, offset: number): string {
  const ls = lineStart(src, offset);
  const m = /^[ \t]*/.exec(src.slice(ls, offset));
  return m ? m[0] : '';
}
/** True if only whitespace precedes offset on its line. */
export function firstOnLine(src: string, offset: number): boolean {
  return /^[ \t]*$/.test(src.slice(lineStart(src, offset), offset));
}

export function detectEol(src: string): string {
  return src.includes('\r\n') ? '\r\n' : '\n';
}

// ------------------------------------------------------------------------------------------------
// Structure: classes and fields
// ------------------------------------------------------------------------------------------------

const OPEN: Record<string, string> = { '{': '}', '(': ')', '[': ']' };

/** Index of the token closing the bracket at toks[i] (comments are skipped). */
export function matchBracket(toks: Tok[], i: number): number {
  const open = toks[i].v;
  const close = OPEN[open];
  let depth = 0;
  for (let j = i; j < toks.length; j++) {
    const t = toks[j];
    if (t.k !== 'op') continue;
    if (t.v === open) depth++;
    else if (t.v === close) {
      depth--;
      if (depth === 0) return j;
    }
  }
  return toks.length - 1;
}
