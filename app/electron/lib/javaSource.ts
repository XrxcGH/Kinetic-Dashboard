// Pure Java-source helpers (no Electron, no fs): a small tokenizer, class/field lookup, literal formatting,
// "write a tuned value back into the declaration" and "read the Javadoc of each field".
// Used by electron/ipc/source.ts; unit-tested by tests/javaSource.test.mjs (node --test).
// Only type imports and shared/plural.ts (which has no imports) here, so Node can run this file directly with type
// stripping.
import type { FieldDoc, SourceEdit, TunableChange } from '../../shared/ipc';
import { plural } from '../../shared/plural.ts';

// ------------------------------------------------------------------------------------------------
// Tokenizer
// ------------------------------------------------------------------------------------------------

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

function lineStart(src: string, offset: number): number {
  const a = src.lastIndexOf('\n', offset - 1);
  return a < 0 ? 0 : a + 1;
}
function lineEnd(src: string, offset: number): number {
  let i = offset;
  while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
  return i;
}
/** Whitespace at the start of the line containing offset. */
function indentAt(src: string, offset: number): string {
  const ls = lineStart(src, offset);
  const m = /^[ \t]*/.exec(src.slice(ls, offset));
  return m ? m[0] : '';
}
/** True if only whitespace precedes offset on its line. */
function firstOnLine(src: string, offset: number): boolean {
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

export interface Body {
  open: number; // token index of '{'
  close: number; // token index of '}'
}

const TYPE_KW = new Set(['class', 'interface', 'enum', 'record']);

/** Finds the body of the type `name` declared directly inside [from, to) (depth 0 relative to `from`). */
export function findTypeBody(toks: Tok[], from: number, to: number, name: string): Body | null {
  let depth = 0;
  for (let i = from; i < to; i++) {
    const t = toks[i];
    if (t.k === 'com') continue;
    if (t.k === 'op') {
      if (t.v === '{' || t.v === '(' || t.v === '[') depth++;
      else if (t.v === '}' || t.v === ')' || t.v === ']') depth--;
      continue;
    }
    if (depth !== 0 || t.k !== 'id' || !TYPE_KW.has(t.v)) continue;
    const prev = prevCode(toks, i);
    if (prev >= 0 && toks[prev].v === '.') continue; // Foo.class
    const nameIdx = nextCode(toks, i);
    if (nameIdx < 0 || toks[nameIdx].v !== name) continue;
    // The body is the next '{' at depth 0 (skips generics, extends/implements and record components).
    let d = 0;
    for (let j = nameIdx + 1; j < to; j++) {
      const u = toks[j];
      if (u.k !== 'op') continue;
      if (u.v === '(' || u.v === '[') d++;
      else if (u.v === ')' || u.v === ']') d--;
      else if (u.v === '{' && d === 0) return { open: j, close: matchBracket(toks, j) };
      else if (u.v === ';' && d === 0) break;
    }
  }
  return null;
}

function nextCode(toks: Tok[], i: number): number {
  for (let j = i + 1; j < toks.length; j++) if (toks[j].k !== 'com') return j;
  return -1;
}
function prevCode(toks: Tok[], i: number): number {
  for (let j = i - 1; j >= 0; j--) if (toks[j].k !== 'com') return j;
  return -1;
}

/** Body of a JVM class name (Outer$Inner$Deeper) in a file.  `simpleChain` = ['Outer', 'Inner', 'Deeper']. */
export function findClassChain(toks: Tok[], simpleChain: string[]): Body | null {
  let body: Body | null = null;
  for (const name of simpleChain) {
    if (/^\d/.test(name)) return null; // anonymous class
    body = body ? findTypeBody(toks, body.open + 1, body.close, name) : findTypeBody(toks, 0, toks.length, name);
    if (!body) return null;
  }
  return body;
}

const MODIFIERS = new Set([
  'public', 'private', 'protected', 'static', 'final', 'transient', 'volatile', 'abstract', 'synchronized', 'native',
  'strictfp', 'default', 'sealed', 'non-sealed',
]);

export interface FieldDecl {
  name: string;
  nameTok: number;
  stmtStart: number; // token index of the first token of the declaration statement (modifier/annotation/type)
  stmtEnd: number; // token index of the ';'
  modifiers: string[];
  type: string; // e.g. "double[][]", "ShotCountMode", "String"
  eqTok: number; // '=' token index, -1 if no initializer
  initStart: number; // first token of the initializer
  initEnd: number; // token index of the ',' or ';' ending the initializer
}

/** All field declarations directly inside a class body (not in nested types, methods or initializers). */
export function listFields(toks: Tok[], body: Body): FieldDecl[] {
  const out: FieldDecl[] = [];
  let i = body.open + 1;
  while (i < body.close) {
    if (toks[i].k === 'com') {
      i++;
      continue;
    }
    const s = i;
    let depth = 0;
    let sawEq = false;
    let end = -1;
    for (; i < body.close; i++) {
      const t = toks[i];
      if (t.k !== 'op') continue;
      if (t.v === '(' || t.v === '[') depth++;
      else if (t.v === ')' || t.v === ']') depth--;
      else if (t.v === '{') {
        if (depth === 0 && !sawEq) {
          // nested type, method / constructor body, initializer block or enum constant body: not a field
          i = matchBracket(toks, i);
          break;
        }
        depth++;
      } else if (t.v === '}') depth--;
      else if (depth === 0 && t.v === '=') sawEq = true;
      else if (depth === 0 && t.v === ';') {
        end = i;
        break;
      }
    }
    i++;
    if (end >= 0) out.push(...parseFieldStatement(toks, s, end));
  }
  return out;
}

/** Parses `[annotations] [modifiers] Type name [= init] (, name [= init])* ;` between s and end (the ';'). */
function parseFieldStatement(toks: Tok[], s: number, end: number): FieldDecl[] {
  const next = (j: number) => {
    const n = nextCode(toks, j);
    return n < 0 || n > end ? end : n;
  };
  const mods: string[] = [];
  let j = s;
  while (j < end) {
    const t = toks[j];
    if (t.k === 'com') {
      j++;
      continue;
    }
    if (t.v === '@') {
      j = next(j); // annotation name
      while (toks[next(j)].v === '.') j = next(next(j));
      const a = next(j);
      j = toks[a].v === '(' ? next(matchBracket(toks, a)) : a;
      continue;
    }
    if (t.k === 'id' && MODIFIERS.has(t.v)) {
      mods.push(t.v);
      j = next(j);
      continue;
    }
    break;
  }
  // Type: Name(.Name)* [<...>] ([])*
  const typeStart = j;
  if (toks[j].k !== 'id') return [];
  j = next(j);
  for (;;) {
    const v = toks[j].v;
    if (v === '.' && toks[next(j)].k === 'id') j = next(next(j));
    else if (v === '<') {
      let a = 0;
      for (; j < end; j = next(j)) {
        const w = toks[j].v;
        if (w === '<') a++;
        else if (w === '>') a--;
        else if (w === '>>') a -= 2;
        else if (w === '>>>') a -= 3;
        if (a <= 0) break;
      }
      j = next(j);
    } else if (v === '[' && toks[next(j)].v === ']') j = next(next(j));
    else break;
  }
  const type = typeText(toks, typeStart, j);
  if (!type) return [];
  const out: FieldDecl[] = [];
  while (j < end) {
    if (toks[j].k !== 'id') return out;
    const nameTok = j;
    j = next(j);
    let dims = '';
    while (toks[j].v === '[' && toks[next(j)].v === ']') {
      dims += '[]';
      j = next(next(j));
    }
    const decl: FieldDecl = {
      name: toks[nameTok].v, nameTok, stmtStart: s, stmtEnd: end, modifiers: mods, type: type + dims,
      eqTok: -1, initStart: -1, initEnd: -1,
    };
    if (toks[j].v === '=') {
      decl.eqTok = j;
      decl.initStart = next(j);
      let d = 0;
      let k = decl.initStart;
      for (; k < end; k++) {
        const t = toks[k];
        if (t.k !== 'op') continue;
        if (t.v === '(' || t.v === '[' || t.v === '{') d++;
        else if (t.v === ')' || t.v === ']' || t.v === '}') d--;
        else if (d === 0 && t.v === ',') {
          // Only a new declarator if `, name =|,|;|[` follows (not a comma inside generics).
          const a = next(k);
          const b = next(a);
          if (toks[a].k === 'id' && ['=', ',', ';', '['].includes(toks[b].v)) break;
        }
      }
      decl.initEnd = k;
      j = k;
    }
    out.push(decl);
    if (toks[j].v === ',') {
      j = next(j);
      continue;
    }
    break;
  }
  return out;
}

function typeText(toks: Tok[], from: number, to: number): string {
  if (from < 0 || from >= to) return '';
  let s = '';
  for (let j = from; j < to; j++) {
    const t = toks[j];
    if (t.k === 'com') continue;
    if (t.k !== 'id' && !['.', '<', '>', '[', ']', ',', '?', '>>', '>>>', '&'].includes(t.v)) return '';
    s += t.v === ',' ? ', ' : t.v;
  }
  return s;
}

// ------------------------------------------------------------------------------------------------
// Literal formatting
// ------------------------------------------------------------------------------------------------

type Base = 'double' | 'float' | 'int' | 'long' | 'short' | 'byte' | 'boolean' | 'char' | 'string' | 'enum';

const BOXED: Record<string, Base> = {
  double: 'double', Double: 'double', float: 'float', Float: 'float', int: 'int', Integer: 'int', long: 'long',
  Long: 'long', short: 'short', Short: 'short', byte: 'byte', Byte: 'byte', boolean: 'boolean', Boolean: 'boolean',
  char: 'char', Character: 'char', String: 'string', 'java.lang.String': 'string',
};

/** Element base type + number of array dims for a declared Java type (falls back to the TunableType). */
export function classifyType(declared: string, tunableType?: string): { base: Base; dims: number; typeName: string } {
  const decl = declared.replace(/\s+/g, '');
  const dims = (decl.match(/\[\]/g) || []).length;
  const typeName = decl.replace(/\[\]/g, '').replace(/<.*>$/, '');
  let base: Base | undefined = BOXED[typeName];
  if (!base && tunableType) {
    const tt = tunableType.replace(/\[\]/g, '');
    base = (tt === 'string' ? 'string' : tt) as Base;
  }
  return { base: base ?? 'enum', dims, typeName };
}

/** Parses a Java numeric literal (possibly with a leading sign); NaN if it is not one. */
export function parseJavaNumber(text: string): number {
  let t = text.replace(/\s+/g, '').replace(/_/g, '');
  let sign = 1;
  while (t.startsWith('-') || t.startsWith('+')) {
    if (t[0] === '-') sign = -sign;
    t = t.slice(1);
  }
  if (/^0[xX][0-9a-fA-F]+[lL]?$/.test(t)) return sign * parseInt(t.replace(/[lL]$/, ''), 16);
  if (/^0[bB][01]+[lL]?$/.test(t)) return sign * parseInt(t.slice(2).replace(/[lL]$/, ''), 2);
  if (/^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?[fFdDlL]?$/.test(t)) {
    const isOctal = /^0\d+$/.test(t);
    return sign * (isOctal ? parseInt(t, 8) : parseFloat(t.replace(/[fFdDlL]$/, '')));
  }
  return NaN;
}

function addPoint(s: string): string {
  // "1200" -> "1200.0", "1e-7" -> "1.0E-7", "1.5e+21" -> "1.5E21"
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(s);
  if (!m) return s;
  const [, sign, int, frac, exp] = m;
  const mant = `${sign}${int}.${frac ?? '0'}`;
  return exp != null ? `${mant}E${exp.replace('+', '')}` : mant;
}

export function formatDouble(v: number, orig?: string): string {
  if (Number.isNaN(v)) return 'Double.NaN';
  if (v === Infinity) return 'Double.POSITIVE_INFINITY';
  if (v === -Infinity) return 'Double.NEGATIVE_INFINITY';
  const s = Object.is(v, -0) ? '-0.0' : addPoint(String(v));
  const suffix = orig && /[dD]\s*$/.test(orig) && !/^\s*-?0[xX]/.test(orig) ? orig.trim().slice(-1) : '';
  return s + suffix;
}

export function formatFloat(v: number, orig?: string): string {
  if (Number.isNaN(v)) return 'Float.NaN';
  if (v === Infinity) return 'Float.POSITIVE_INFINITY';
  if (v === -Infinity) return 'Float.NEGATIVE_INFINITY';
  const f = Math.fround(v);
  let s = String(f);
  for (let p = 1; p <= 9; p++) {
    const c = Number(f.toPrecision(p));
    if (Math.fround(c) === f) {
      s = String(c);
      break;
    }
  }
  if (Object.is(f, -0)) s = '-0';
  const suffix = orig && /[fF]\s*$/.test(orig) ? orig.trim().slice(-1) : 'f';
  return addPoint(s) + suffix;
}

const INT_RANGE: Record<string, [number, number]> = {
  int: [-2147483648, 2147483647],
  short: [-32768, 32767],
  byte: [-128, 127],
  long: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
};

export function formatInteger(v: unknown, base: 'int' | 'long' | 'short' | 'byte', orig?: string): string {
  let text: string;
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) text = v.trim();
  else if (typeof v === 'bigint') text = v.toString();
  else {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${JSON.stringify(v)} is not a number`);
    if (Math.abs(n - Math.round(n)) > 1e-9) throw new Error(`${n} is not a whole number (the field is ${base})`);
    const r = Math.round(n);
    const [lo, hi] = INT_RANGE[base];
    if (r < lo || r > hi) throw new Error(`${r} does not fit in a ${base}`);
    text = String(r);
    if (orig && /^\s*0[xX]/.test(orig) && r >= 0) text = '0x' + r.toString(16).toUpperCase();
  }
  if (base === 'long') text += orig && /l\s*$/.test(orig) ? 'l' : 'L';
  return text;
}

export function javaString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || c === 0x7f) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}

export function javaChar(v: unknown): string {
  const s = typeof v === 'number' ? String.fromCharCode(v) : String(v ?? '');
  if (s.length !== 1) throw new Error(`${JSON.stringify(v)} is not a single character`);
  if (s === "'") return "'\\''";
  if (s === '\\') return "'\\\\'";
  return "'" + javaString(s).slice(1, -1).replace(/\\"/g, '"') + "'";
}

/** Value already equal to what the original literal says? (keeps the original spelling: 40.0 vs 40.00, 1e3...) */
function sameValue(base: Base, v: unknown, orig: string): boolean {
  const o = orig.trim();
  switch (base) {
    case 'double':
    case 'int':
    case 'long':
    case 'short':
    case 'byte': {
      const n = parseJavaNumber(o);
      return !Number.isNaN(n) && Number(v) === n && typeof v !== 'boolean';
    }
    case 'float': {
      const n = parseJavaNumber(o);
      return !Number.isNaN(n) && Math.fround(Number(v)) === Math.fround(n);
    }
    case 'boolean':
      return o === String(v);
    case 'string':
      return v === null ? o === 'null' : typeof v === 'string' && o === javaString(v);
    case 'enum': {
      if (typeof v !== 'string') return false;
      const m = /(?:^|\.)\s*([A-Za-z_$][\w$]*)$/.exec(o);
      return !!m && m[1] === v;
    }
    default:
      return false;
  }
}

/** Is `text` a plain literal of this type (so replacing it loses nothing)? */
export function isLiteral(base: Base, text: string): boolean {
  const t = text.trim();
  switch (base) {
    case 'double':
    case 'float':
    case 'int':
    case 'long':
    case 'short':
    case 'byte':
      return !Number.isNaN(parseJavaNumber(t)) || /^(Double|Float)\.(NaN|POSITIVE_INFINITY|NEGATIVE_INFINITY)$/.test(t);
    case 'boolean':
      return t === 'true' || t === 'false';
    case 'char':
      return /^'(?:[^'\\]|\\.|\\u[0-9a-fA-F]{4})'$/.test(t);
    case 'string':
      return t === 'null' || /^"(?:[^"\\]|\\.)*"$/.test(t);
    case 'enum':
      return t === 'null' || /^(?:[A-Za-z_$][\w$]*\s*\.\s*)*[A-Za-z_$][\w$]*$/.test(t);
  }
}

/** Formats one scalar value as a Java literal for the given base type, imitating `orig` when given. */
export function formatScalar(base: Base, v: unknown, orig: string | undefined, typeName: string): string {
  if (orig != null && sameValue(base, v, orig)) return orig.trim();
  switch (base) {
    case 'double': {
      const n = typeof v === 'string' ? Number(v) : (v as number);
      if (typeof n !== 'number' || (typeof v === 'string' && v.trim() === '')) throw new Error(`${JSON.stringify(v)} is not a number`);
      return formatDouble(n, orig);
    }
    case 'float': {
      const n = Number(v);
      if (typeof v === 'boolean' || v === null || (typeof v === 'string' && v.trim() === '')) throw new Error(`${JSON.stringify(v)} is not a number`);
      return formatFloat(n, orig);
    }
    case 'int':
    case 'long':
    case 'short':
    case 'byte':
      if (typeof v === 'boolean' || v === null) throw new Error(`${JSON.stringify(v)} is not a number`);
      return formatInteger(v, base, orig);
    case 'boolean':
      if (v === true || v === 'true') return 'true';
      if (v === false || v === 'false') return 'false';
      throw new Error(`${JSON.stringify(v)} is not true/false`);
    case 'char':
      return javaChar(v);
    case 'string':
      if (v === null) return 'null';
      return javaString(String(v));
    case 'enum': {
      const name = String(v);
      if (!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error(`${JSON.stringify(v)} is not an enum constant name`);
      const o = (orig ?? '').trim();
      const m = /^((?:[A-Za-z_$][\w$]*\s*\.\s*)*)([A-Za-z_$][\w$]*)$/.exec(o);
      if (m && o !== 'null') return m[1] + name; // keep the qualifier used in the original (ShotCountMode.HYBRID -> ShotCountMode.TIMED)
      return `${typeName}.${name}`;
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Array initializers
// ------------------------------------------------------------------------------------------------

export interface ArrItem {
  s: number; // offset of the item's first char
  e: number; // offset after the item's last char
  firstTok: number;
  lastTok: number;
  node?: ArrNode; // nested {...}
}
export interface ArrNode {
  openTok: number;
  closeTok: number;
  open: number; // offset of '{'
  close: number; // offset of '}'
  items: ArrItem[];
  trailingComma: boolean;
  comments: number[]; // token indexes of comments directly inside this node (not in nested nodes)
}

/** Parses an array initializer starting at the '{' token. */
export function parseArray(toks: Tok[], openTok: number): ArrNode {
  const closeTok = matchBracket(toks, openTok);
  const node: ArrNode = {
    openTok,
    closeTok,
    open: toks[openTok].s,
    close: toks[closeTok].s,
    items: [],
    trailingComma: false,
    comments: [],
  };
  let itemStart = -1;
  let itemLast = -1;
  let depth = 0;
  let nested: ArrNode | undefined;
  const flush = () => {
    if (itemStart >= 0) node.items.push({ s: toks[itemStart].s, e: toks[itemLast].e, firstTok: itemStart, lastTok: itemLast, node: nested });
    itemStart = -1;
    itemLast = -1;
    nested = undefined;
  };
  for (let i = openTok + 1; i < closeTok; i++) {
    const t = toks[i];
    if (t.k === 'com') {
      if (depth === 0) node.comments.push(i);
      continue;
    }
    if (depth === 0 && t.v === ',') {
      if (itemStart < 0) continue;
      flush();
      node.trailingComma = true;
      continue;
    }
    if (depth === 0) node.trailingComma = false;
    if (itemStart < 0) itemStart = i;
    if (t.k === 'op' && t.v === '{' && depth === 0) {
      const child = parseArray(toks, i);
      if (!nested) nested = child;
      i = child.closeTok;
      itemLast = i;
      continue;
    }
    if (t.k === 'op' && (t.v === '(' || t.v === '[' || t.v === '{')) depth++;
    else if (t.k === 'op' && (t.v === ')' || t.v === ']' || t.v === '}')) depth--;
    itemLast = i;
  }
  flush();
  if (node.items.length === 0) node.trailingComma = false;
  return node;
}

interface Repl {
  s: number;
  e: number;
  text: string;
}

function asArray(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${what}: expected an array, got ${JSON.stringify(v)}`);
  return v;
}

/** Separator style between items of a single-line node: ", " (default) or ",". */
function sepStyle(src: string, node: ArrNode): string {
  if (node.items.length >= 2) {
    const between = src.slice(node.items[0].e, node.items[1].s);
    if (/^,\S/.test(between.replace(/\/\*.*?\*\//g, ''))) return ',';
  }
  return ', ';
}
function innerPad(src: string, node: ArrNode): [string, string] {
  if (!node.items.length) return ['', ''];
  const leading = src.slice(node.open + 1, node.items[0].s);
  const trailing = src.slice(node.items[node.items.length - 1].e, node.close).replace(/^,/, '');
  return [/^ +$/.test(leading) ? ' ' : '', /^ +$/.test(trailing) ? ' ' : ''];
}

/** One-line `{a, b, c}` in the style of `like` (when given). */
function rebuildFlat(src: string, items: string[], like?: ArrNode): string {
  const sep = like ? sepStyle(src, like) : ', ';
  const [l, r] = like ? innerPad(src, like) : ['', ''];
  return items.length ? `{${l}${items.join(sep)}${r}}` : '{}';
}

function itemText(src: string, it: ArrItem | undefined): string | undefined {
  return it ? src.slice(it.s, it.e) : undefined;
}

/** 1-D array edit: in place when the length is unchanged, else rebuilt (multi-line kept multi-line). */
function edit1D(
  src: string, node: ArrNode, values: unknown[], base: Base, typeName: string, eol: string,
  repl: Repl[], warnings: string[],
) {
  if (values.length === node.items.length) {
    values.forEach((v, i) => {
      const it = node.items[i];
      const orig = itemText(src, it)!;
      const text = formatScalar(base, v, it.node ? undefined : orig, typeName);
      if (text !== orig) repl.push({ s: it.s, e: it.e, text });
    });
    return;
  }
  const texts = values.map((v, i) => {
    const it = node.items[i];
    return formatScalar(base, v, it && !it.node ? itemText(src, it) : undefined, typeName);
  });
  if (node.comments.length) warnings.push(`${plural(node.comments.length, 'comment')} inside the array ${node.comments.length === 1 ? 'was' : 'were'} dropped because its length changed`);
  const multiLine = node.items.length > 0 && src.slice(node.open, node.items[0].s).includes('\n');
  if (!multiLine) {
    repl.push({ s: node.open, e: node.close + 1, text: rebuildFlat(src, texts, node) });
    return;
  }
  const indent = indentAt(src, node.items[0].s);
  const closeOwnLine = firstOnLine(src, node.close);
  const closeIndent = indentAt(src, node.close);
  let text = '{' + texts.map((t) => eol + indent + t).join(',');
  if (node.trailingComma) text += ',';
  text += closeOwnLine ? eol + closeIndent + '}' : '}';
  repl.push({ s: node.open, e: node.close + 1, text });
}

/** 2-D array edit.  Same row count: rows edited in place (comments and line breaks kept).  Else rebuilt one row per line. */
function edit2D(
  src: string, toks: Tok[], node: ArrNode, values: unknown[], base: Base, typeName: string, eol: string,
  repl: Repl[], warnings: string[],
) {
  const rows = values.map((r, i) => asArray(r, `row ${i}`));
  const rowText = (row: unknown[], old: ArrItem | undefined): string => {
    const oldNode = old?.node;
    const items = row.map((v, j) => {
      const oi = oldNode?.items[j];
      return formatScalar(base, v, oi && !oi.node ? itemText(src, oi) : undefined, typeName);
    });
    return rebuildFlat(src, items, oldNode);
  };

  if (rows.length === node.items.length) {
    rows.forEach((row, i) => {
      const it = node.items[i];
      if (it.node && it.node.items.length === row.length) {
        edit1D(src, it.node, row, base, typeName, eol, repl, warnings);
      } else {
        const text = rowText(row, it);
        if (text !== itemText(src, it)) repl.push({ s: it.s, e: it.e, text });
      }
    });
    return;
  }

  // Row count changed: rebuild, one row per line.  Comments travel with the row they belong to, matched by the
  // first column (the key of a lookup table such as {distance, velocity}), else by position.
  const leading: string[][] = node.items.map(() => []);
  const trailing: (string | null)[] = node.items.map(() => null);
  const endComments: string[] = [];
  for (const ci of node.comments) {
    const c = toks[ci];
    const prevIdx = node.items.findIndex((it, k) => it.e <= c.s && (k === node.items.length - 1 || node.items[k + 1].s > c.s));
    const prev = prevIdx >= 0 ? node.items[prevIdx] : undefined;
    const nextIdx = node.items.findIndex((it) => it.s >= c.e);
    if (prev && lineOf(src, prev.e) === lineOf(src, c.s)) {
      trailing[prevIdx] = trailing[prevIdx] ? trailing[prevIdx] + ' ' + c.v : c.v;
    } else if (nextIdx >= 0) leading[nextIdx].push(c.v);
    else endComments.push(c.v);
  }
  const key = (it: ArrItem | undefined) => {
    const first = it?.node?.items[0];
    return first ? parseJavaNumber(itemText(src, first)!) : NaN;
  };
  const used = new Set<number>();
  const match: (number | -1)[] = rows.map((row) => {
    const k = Number(row[0]);
    const idx = node.items.findIndex((it, j) => !used.has(j) && key(it) === k);
    if (idx >= 0) used.add(idx);
    return idx;
  });
  match.forEach((m, i) => {
    if (m < 0 && i < node.items.length && !used.has(i)) {
      match[i] = i;
      used.add(i);
    }
  });
  let dropped = 0;
  node.items.forEach((_, j) => {
    if (!used.has(j)) dropped += leading[j].length + (trailing[j] ? 1 : 0);
  });
  if (dropped) warnings.push(`${plural(dropped, 'comment')} between rows ${dropped === 1 ? 'was' : 'were'} dropped (their rows were removed)`);

  const multiLine = node.items.length > 0 ? src.slice(node.open, node.items[0].s).includes('\n') || node.comments.length > 0 : rows.length > 1;
  if (!multiLine) {
    const texts = rows.map((row, i) => rowText(row, match[i] >= 0 ? node.items[match[i]] : undefined));
    repl.push({ s: node.open, e: node.close + 1, text: rebuildFlat(src, texts, node) });
    return;
  }
  const declIndent = indentAt(src, node.open);
  const indent = node.items.length ? indentAt(src, node.items[0].s) || declIndent + '        ' : declIndent + '        ';
  const closeOwnLine = node.items.length ? firstOnLine(src, node.close) : false;
  const closeIndent = indentAt(src, node.close);
  let text = '{';
  rows.forEach((row, i) => {
    const old = match[i] >= 0 ? node.items[match[i]] : undefined;
    for (const c of old ? leading[match[i]] : []) text += eol + indent + c;
    text += eol + indent + rowText(row, old);
    const isLast = i === rows.length - 1;
    if (!isLast || node.trailingComma) text += ',';
    const tc = old ? trailing[match[i]] : null;
    if (tc) text += ' ' + tc;
  });
  for (const c of endComments) text += eol + indent + c;
  const lastOld = rows.length ? match[rows.length - 1] : -1;
  const lastHasLineComment = (lastOld >= 0 && !!trailing[lastOld]?.includes('//')) || endComments.some((c) => c.startsWith('//'));
  text += closeOwnLine || lastHasLineComment || endComments.length ? eol + (closeOwnLine ? closeIndent : declIndent) + '}' : '}';
  repl.push({ s: node.open, e: node.close + 1, text });
}

// ------------------------------------------------------------------------------------------------
// writeTunables (pure part)
// ------------------------------------------------------------------------------------------------

export interface FileEditResult {
  text: string; // the new file content
  edits: SourceEdit[];
}

/** Splits a JVM class name into its package and the '$' chain: a.b.Outer$Inner -> ['a.b', ['Outer', 'Inner']]. */
export function splitClassName(className: string): { pkg: string; chain: string[] } {
  const dot = className.lastIndexOf('.');
  const pkg = dot >= 0 ? className.slice(0, dot) : '';
  const chain = className.slice(dot + 1).split('$').filter(Boolean);
  return { pkg, chain };
}

/**
 * Applies tunable changes to one Java file's text.  Every change must belong to a class in this file.
 * Only initializer text is replaced; everything else (comments, line endings, formatting) is kept.
 */
export function applyTunablesToSource(src: string, file: string, changes: TunableChange[]): FileEditResult {
  const toks = tokenize(src);
  const eol = detectEol(src);
  const edits: SourceEdit[] = [];
  const allRepl: { repl: Repl[]; edit: SourceEdit; region: [number, number] }[] = [];
  // Last change wins for a repeated field.
  const unique = new Map<string, TunableChange>();
  for (const c of changes) unique.set(`${c.className}#${c.field}`, c);

  for (const c of unique.values()) {
    const edit: SourceEdit = { file, field: c.field, className: c.className, line: 0, before: '', after: '', ok: false };
    edits.push(edit);
    try {
      const { chain } = splitClassName(c.className);
      const body = findClassChain(toks, chain);
      if (!body) throw new Error(`class ${chain.join('.')} not found in ${file}`);
      const field = listFields(toks, body).find((f) => f.name === c.field);
      if (!field) throw new Error(`field ${c.field} not found in class ${chain.join('.')}`);
      if (field.eqTok < 0) throw new Error(`${c.field} has no initializer (= value) to replace`);
      if (!field.modifiers.includes('static')) throw new Error(`${c.field} is not static`);
      edit.line = lineOf(src, toks[field.nameTok].s);
      const region: [number, number] = [lineStart(src, toks[field.stmtStart].s), lineEnd(src, toks[field.stmtEnd].e)];
      edit.before = src.slice(region[0], region[1]);

      const initS = toks[field.initStart].s;
      const initE = toks[prevCode(toks, field.initEnd)].e;
      const initText = src.slice(initS, initE);
      const { base, dims, typeName } = classifyType(field.type, c.type);
      const repl: Repl[] = [];
      const warnings: string[] = [];
      if (dims === 0) {
        const text = formatScalar(base, c.value, initText, typeName);
        if (text !== initText.trim()) {
          if (!isLiteral(base, initText)) warnings.push(`the expression "${initText.trim()}" was replaced by a literal`);
          repl.push({ s: initS, e: initE, text });
        }
      } else {
        // Find the outer '{' of the initializer (after an optional `new double[][]`).
        let open = -1;
        for (let j = field.initStart; j < field.initEnd; j++) if (toks[j].v === '{') { open = j; break; }
        const values = c.value === null ? null : asArray(c.value, c.field);
        if (values === null) {
          if (initText.trim() !== 'null') repl.push({ s: initS, e: initE, text: 'null' });
        } else if (open < 0) {
          // e.g. `= null` or `= OTHER_ARRAY`: write a fresh initializer
          const flat = (v: unknown[], d: number): string =>
            '{' + v.map((x) => (d > 1 ? flat(asArray(x, c.field), d - 1) : formatScalar(base, x, undefined, typeName))).join(', ') + '}';
          repl.push({ s: initS, e: initE, text: flat(values, dims) });
          warnings.push(`"${initText.trim()}" was replaced by an array literal`);
        } else {
          const node = parseArray(toks, open);
          if (dims === 1) edit1D(src, node, values, base, typeName, eol, repl, warnings);
          else if (dims === 2) edit2D(src, toks, node, values, base, typeName, eol, repl, warnings);
          else throw new Error(`${dims}-D arrays are not supported`);
        }
      }
      edit.ok = true;
      if (warnings.length) edit.warning = warnings.join('; ');
      if (!repl.length) edit.unchanged = true;
      allRepl.push({ repl, edit, region });
    } catch (e) {
      edit.ok = false;
      edit.error = e instanceof Error ? e.message : String(e);
    }
  }

  // Apply all replacements, last first, then compute each edit's "after" text.
  const flat = allRepl.flatMap((r) => r.repl.map((x) => ({ ...x, owner: r })));
  flat.sort((a, b) => b.s - a.s);
  for (let k = 1; k < flat.length; k++) {
    if (flat[k].e > flat[k - 1].s) throw new Error('overlapping edits (the same declaration changed twice?)');
  }
  let out = src;
  for (const r of flat) out = out.slice(0, r.s) + r.text + out.slice(r.e);
  for (const r of allRepl) {
    // Shift the region by the size changes of replacements before / inside it.
    let [a, b] = r.region;
    let da = 0;
    let db = 0;
    for (const x of flat) {
      const delta = x.text.length - (x.e - x.s);
      if (x.e <= a) da += delta;
      if (x.e <= b) db += delta;
    }
    a += da;
    b += db;
    r.edit.after = out.slice(a, b);
  }
  return { text: out, edits };
}

// ------------------------------------------------------------------------------------------------
// Field docs
// ------------------------------------------------------------------------------------------------

export const DOC_MARKERS = ['FIXED', 'ADD', 'VERIFY', 'TUNE'];

/** Javadoc / comment text without the comment syntax; {@link #X} -> X, {@code x} -> x. */
export function cleanDoc(comment: string): string {
  let t = comment;
  if (t.startsWith('/*')) {
    t = t.replace(/^\/\*\*?/, '').replace(/\*\/$/, '');
    t = t
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*\*( ?)/, ''))
      .join('\n');
  } else {
    t = t
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*\/\/+ ?/, ''))
      .join('\n');
  }
  t = t.replace(/\{@(?:link|linkplain)\s+#?([^}\s]+)(?:\s+([^}]*))?\}/g, (_m, a: string, b?: string) => (b ? b : a.replace(/#/, '.')));
  t = t.replace(/\{@(?:code|literal)\s+([^}]*)\}/g, '$1');
  return t
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .trim();
}

export function docMarker(doc: string): string | undefined {
  const m = /^[^A-Za-z]*([A-Z]+)\b/.exec(doc);
  return m && DOC_MARKERS.includes(m[1]) ? m[1] : undefined;
}

/** Docs of the static fields of one class (by '$' chain) in a file's text. */
export function fieldDocsInSource(src: string, file: string, className: string): FieldDoc[] {
  const toks = tokenize(src);
  const { chain } = splitClassName(className);
  const body = findClassChain(toks, chain);
  if (!body) return [];
  const fields = listFields(toks, body);
  const out: FieldDoc[] = [];
  let prevDoc: string | null = null;
  let prevEndLine = -10;
  let prevStmt = -1;
  for (const f of fields) {
    const startLine = lineOf(src, toks[f.stmtStart].s);
    let doc: string | null = null;
    if (f.stmtStart === prevStmt) {
      doc = prevDoc; // `double A = 1, B = 2;` share the comment
    } else {
      // Comments right before the statement (no code between them and the statement).
      const comments: Tok[] = [];
      for (let j = f.stmtStart - 1; j > body.open && toks[j].k === 'com'; j--) comments.unshift(toks[j]);
      const javadoc = [...comments].reverse().find((c) => c.doc);
      if (javadoc) doc = cleanDoc(javadoc.v);
      else if (comments.length) {
        // A block of // line comments directly above (no blank line between).
        const block: Tok[] = [];
        let expectLine = startLine - 1;
        for (let j = comments.length - 1; j >= 0; j--) {
          const c = comments[j];
          if (!c.v.startsWith('//') || lineOf(src, c.s) !== expectLine) break;
          block.unshift(c);
          expectLine--;
        }
        if (block.length) doc = cleanDoc(block.map((c) => c.v).join('\n'));
      }
      if (doc == null && !comments.length && startLine === prevEndLine + 1) doc = prevDoc; // grouped fields
    }
    if (f.stmtStart !== prevStmt) prevEndLine = lineOf(src, toks[f.stmtEnd].s);
    prevStmt = f.stmtStart;
    prevDoc = doc;
    if (!f.modifiers.includes('static') || !doc) continue;
    out.push({ className, field: f.name, doc, marker: docMarker(doc), file, line: lineOf(src, toks[f.nameTok].s) });
  }
  return out;
}
