// Pure Kotlin-source helpers for Write to code: a small tokenizer that knows Kotlin's nested
// comments and string templates, the object / companion object / class lookup behind a JVM class name, the property
// declarations of a body, and "write a tuned value back into the property" for the Tunables writer
// (electron/ipc/source.ts writeTunables on a .kt file).  Written: `@JvmField var NAME = value` and `var NAME = value`
// in an object, a companion object, or at the top of a file (class `<File>Kt`).  Refused, with the reason: `const val`
// (a compile-time constant), `val` (read-only), and instance properties of a class (not static on the JVM).
// Same rules as javaSource.ts: only the value tokens change; comments, line endings, and indentation are kept; a second
// run changes nothing.  javaPatterns.ts uses the same lookup for its Kotlin mode.  Pure (no fs, no Electron); runtime
// imports carry the .ts suffix, so Node runs this file directly in tests/writeCodeKotlin.test.mjs.
import type { SourceEdit, TunableChange } from '../../shared/ipc';
import { plural } from '../../shared/plural.ts';
import { splitClassName } from './javaSource.ts';
import { classifyType, formatScalar, isLiteral, javaString } from './javaLiterals.ts';
import { lineOf, matchBracket } from './javaTokens.ts';
import type { Body } from './javaSource.ts';
import type { Tok } from './javaTokens.ts';

// ------------------------------------------------------------------------------------------------
// Tokenizer (same Tok shape as javaSource.ts, so matchBracket and the pattern helpers work on it)
// ------------------------------------------------------------------------------------------------

const KT_OPS = [
  '===', '!==', '..<', '?.', '?:', '!!', '::', '->', '..', '++', '--', '&&', '||', '==', '!=', '<=', '>=', '+=', '-=',
  '*=', '/=', '%=',
];
const KT_NUM_RE =
  /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.\d[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[fF]?)(?:[uU][lL]?|[lL])?/;
const ID_START = /[\p{L}_]/u;
const ID_PART = /[\p{L}\p{N}_]/u;

/** End (exclusive) of the string literal starting at src[i] (`"..."` or `"""..."""`), templates `${...}` included. */
function skipString(src: string, i: number): number {
  const n = src.length;
  if (src.startsWith('"""', i)) {
    let j = i + 3;
    while (j < n) {
      if (src.startsWith('"""', j)) {
        j += 3;
        while (src[j] === '"') j++;
        return j;
      }
      j = src[j] === '$' && src[j + 1] === '{' ? skipTemplate(src, j + 1) : j + 1;
    }
    return n;
  }
  let j = i + 1;
  while (j < n && src[j] !== '"' && src[j] !== '\n') {
    if (src[j] === '\\') j += 2;
    else if (src[j] === '$' && src[j + 1] === '{') j = skipTemplate(src, j + 1);
    else j++;
  }
  return Math.min(n, j + 1);
}

/** End (exclusive) of the template expression whose '{' is at src[i]. */
function skipTemplate(src: string, i: number): number {
  const n = src.length;
  let depth = 0;
  let j = i;
  while (j < n) {
    const c = src[j];
    if (c === '"') {
      j = skipString(src, j);
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return j + 1;
    }
    j++;
  }
  return n;
}

export function tokenizeKotlin(src: string): Tok[] {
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
      // Kotlin block comments nest.
      let depth = 0;
      while (i < n) {
        if (src.startsWith('/*', i)) {
          depth++;
          i += 2;
        } else if (src.startsWith('*/', i)) {
          depth--;
          i += 2;
          if (depth === 0) break;
        } else i++;
      }
      const v = src.slice(start, i);
      toks.push({ k: 'com', s: start, e: i, v, doc: v.startsWith('/**') && v !== '/**/' });
      continue;
    }
    if (c === '"') {
      i = skipString(src, i);
      toks.push({ k: src.startsWith('"""', start) ? 'txt' : 'str', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    if (c === "'") {
      i++;
      while (i < n && src[i] !== "'" && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
      i = Math.min(n, i + 1);
      toks.push({ k: 'chr', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    if (c === '`') {
      const end = src.indexOf('`', i + 1);
      i = end < 0 || /[\r\n]/.test(src.slice(i, end)) ? i + 1 : end + 1;
      toks.push({ k: 'id', s: start, e: i, v: src.slice(start, i) });
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9' && src[i - 1] !== '.')) {
      const m = KT_NUM_RE.exec(src.slice(i, i + 80));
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
    const op = KT_OPS.find((o) => src.startsWith(o, i));
    i += op ? op.length : 1;
    toks.push({ k: 'op', s: start, e: i, v: src.slice(start, i) });
  }
  return toks;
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

/** A line break between the code token before toks[i] and toks[i] (Kotlin ends a statement there). */
function newlineBefore(src: string, toks: Tok[], i: number): boolean {
  const p = prevCode(toks, i);
  return p >= 0 && /[\r\n]/.test(src.slice(toks[p].e, toks[i].s));
}

// ------------------------------------------------------------------------------------------------
// Structure: objects, classes, and properties
// ------------------------------------------------------------------------------------------------

/** Where a property lives: `object`, `companion object`, a `class` (or interface), or the top of the file. */
export type KotlinKind = 'object' | 'companion' | 'class' | 'file';

export interface KotlinBody extends Body {
  kind: KotlinKind;
  name: string;
  /** For a class: its companion object, whose @JvmField properties are static fields of the class on the JVM. */
  companion?: KotlinBody;
}

const TYPE_KW = new Set(['class', 'object', 'interface']);
const HEADER_STOP = new Set(['val', 'var', 'fun', 'class', 'object', 'interface', 'init', 'companion']);

/** The object, companion object, class, and interface declarations directly inside a body (depth 0). */
export function listKotlinTypes(toks: Tok[], body: Body): KotlinBody[] {
  const out: KotlinBody[] = [];
  let depth = 0;
  for (let i = body.open + 1; i < body.close; i++) {
    const t = toks[i];
    if (t.k === 'com') continue;
    if (t.k === 'op') {
      if (t.v === '{' || t.v === '(' || t.v === '[') depth++;
      else if (t.v === '}' || t.v === ')' || t.v === ']') depth--;
      continue;
    }
    if (depth !== 0 || t.k !== 'id' || !TYPE_KW.has(t.v)) continue;
    const p = prevCode(toks, i);
    if (tv(toks, p) === '.' || tv(toks, p) === '::') continue; // Foo::class, x.object
    const companion = t.v === 'object' && tv(toks, p) === 'companion';
    const n = nextCode(toks, i);
    let name: string;
    let from: number;
    if (toks[n]?.k === 'id' && !HEADER_STOP.has(toks[n].v)) {
      name = toks[n].v;
      from = n;
    } else if (companion) {
      name = 'Companion';
      from = i;
    } else continue; // an anonymous `object : Runnable { ... }`
    // The body: the next '{' at depth 0 of the header (constructor parameters and supertypes skipped).
    let d = 0;
    for (let j = nextCode(toks, from); j >= 0 && j < body.close; j = nextCode(toks, j)) {
      const u = toks[j];
      if (u.k === 'op') {
        if (u.v === '(' || u.v === '[') d++;
        else if (u.v === ')' || u.v === ']') d--;
        else if (u.v === '{' && d === 0) {
          const close = matchBracket(toks, j);
          out.push({ open: j, close, name, kind: companion ? 'companion' : t.v === 'object' ? 'object' : 'class' });
          i = close;
          break;
        } else if (d === 0 && (u.v === '}' || u.v === ';' || u.v === '=')) break;
        continue;
      }
      if (d === 0 && u.k === 'id' && HEADER_STOP.has(u.v)) break; // a declaration with no body
    }
  }
  return out;
}

/** The whole file as a body (top-level properties: the JVM class `<File>Kt` or the file's @file:JvmName). */
export function kotlinFileBody(toks: Tok[]): KotlinBody {
  return { open: -1, close: toks.length, kind: 'file', name: '' };
}

/** `@file:JvmName("Name")`, when the file sets one. */
export function kotlinJvmName(src: string): string | undefined {
  return /@file\s*:\s*JvmName\s*\(\s*"([^"]+)"\s*\)/.exec(src)?.[1];
}

/** The file's base name without .kt (pure string work: no path module here). */
export function kotlinFileBase(file: string): string {
  return file.replace(/^.*[\\/]/, '').replace(/\.kts?$/i, '');
}

/**
 * The body behind a JVM class name's chain (['Outer', 'Inner']): objects and classes by name, `Companion` for an unnamed
 * companion object, and the top of the file for `<File>Kt` (or the @file:JvmName).  A class gets its companion object.
 */
export function findKotlinChain(toks: Tok[], chain: string[], fileBase = '', jvmName?: string): KotlinBody | null {
  const file = kotlinFileBody(toks);
  let cur: KotlinBody = file;
  for (let k = 0; k < chain.length; k++) {
    const name = chain[k];
    if (/^\d/.test(name)) return null; // anonymous class
    const found = listKotlinTypes(toks, cur).find((b) => b.name === name);
    if (!found) {
      if (k === 0 && chain.length === 1 && (name === `${fileBase}Kt` || (jvmName !== undefined && name === jvmName))) return file;
      return null;
    }
    cur = found;
  }
  if (cur.kind === 'class') {
    const companion = listKotlinTypes(toks, cur).find((b) => b.kind === 'companion');
    if (companion) cur = { ...cur, companion };
  }
  return cur;
}

const KT_MODIFIERS = new Set([
  'public', 'private', 'protected', 'internal', 'const', 'lateinit', 'override', 'open', 'final', 'abstract', 'actual',
  'expect', 'external',
]);

export interface KotlinProp {
  name: string;
  nameTok: number;
  /** First token of the declaration (annotation or modifier, else val / var). */
  stmtStart: number;
  /** Last token of the declaration (the ';' when there is one). */
  stmtEnd: number;
  keyword: 'val' | 'var';
  modifiers: string[];
  /** Annotation names without '@' or the use-site target: ['JvmField']. */
  annotations: string[];
  /** The declared Kotlin type ('' when inferred). */
  declaredType: string;
  /** The type in the form javaSource.classifyType reads (double, int, double[], or a type name); '' when unknown. */
  type: string;
  eqTok: number;
  initStart: number;
  /** The first token after the initializer (prevCode(initEnd) is its last token). */
  initEnd: number;
}

/** An annotation ending at toks[k] (`@JvmField`, `@field:JvmField`, `@Suppress("x")`): its first token and name. */
function annotationBefore(toks: Tok[], k: number): { start: number; name: string } | null {
  let j = k;
  if (tv(toks, j) === ')') {
    let d = 0;
    for (; j >= 0; j--) {
      const v = toks[j].k === 'op' ? toks[j].v : '';
      if (v === ')') d++;
      else if (v === '(' && --d === 0) break;
    }
    j = prevCode(toks, j);
  }
  if (toks[j]?.k !== 'id') return null;
  const name = toks[j].v;
  j = prevCode(toks, j);
  while (tv(toks, j) === '.' && toks[prevCode(toks, j)]?.k === 'id') j = prevCode(toks, prevCode(toks, j));
  if (tv(toks, j) === ':' && toks[prevCode(toks, j)]?.k === 'id') j = prevCode(toks, prevCode(toks, j)); // @field:
  return tv(toks, j) === '@' ? { start: j, name } : null;
}

const CONTINUE_AFTER = new Set([
  '+', '-', '*', '/', '%', '&&', '||', '?:', '.', '?.', '(', '[', '{', ',', '=', '->', '..', '..<', '==', '!=', '===',
  '!==', '<', '>', '<=', '>=', '&', '|', '^', '!', ':',
]);
const CONTINUE_BEFORE = new Set(['.', '?.', '?:', '&&', '||']);

/** The first code token after the expression starting at `start` (a line break ends it unless the code continues). */
function expressionEnd(src: string, toks: Tok[], start: number, limit: number): number {
  let depth = 0;
  let last = start;
  for (let j = start; j < limit; j++) {
    const t = toks[j];
    if (t.k === 'com') continue;
    if (j > start && depth === 0) {
      if (t.v === ';' && t.k === 'op') return j;
      if (newlineBefore(src, toks, j) && !CONTINUE_AFTER.has(toks[last].v) && !CONTINUE_BEFORE.has(t.v)) return j;
    }
    if (t.k === 'op') {
      if (t.v === '(' || t.v === '[' || t.v === '{') depth++;
      else if (t.v === ')' || t.v === ']' || t.v === '}') {
        depth--;
        if (depth < 0) return j;
      }
    }
    last = j;
  }
  return limit;
}

const KT_BASE: Record<string, string> = {
  Double: 'double', Float: 'float', Int: 'int', Long: 'long', Short: 'short', Byte: 'byte', Boolean: 'boolean', Char: 'char',
  String: 'String',
};
const KT_ARRAY: Record<string, string> = {
  DoubleArray: 'double[]', FloatArray: 'float[]', IntArray: 'int[]', LongArray: 'long[]', ShortArray: 'short[]',
  ByteArray: 'byte[]', BooleanArray: 'boolean[]', CharArray: 'char[]',
};
const ARRAY_OF: Record<string, string> = {
  doubleArrayOf: 'double[]', floatArrayOf: 'float[]', intArrayOf: 'int[]', longArrayOf: 'long[]', shortArrayOf: 'short[]',
  byteArrayOf: 'byte[]', booleanArrayOf: 'boolean[]', charArrayOf: 'char[]',
};

/** A Kotlin type in the form classifyType reads: Double -> double, DoubleArray -> double[], Array<Int> -> int[]. */
export function kotlinTypeToJava(type: string): string {
  const t = type.trim().replace(/\?$/, '').replace(/^kotlin\./, '');
  if (!t) return '';
  const arr = /^Array\s*<\s*(?:out\s+)?(.+?)\s*>$/.exec(t);
  if (arr) {
    const inner = kotlinTypeToJava(arr[1]);
    return inner ? inner + '[]' : '';
  }
  const s = t.replace(/\s+/g, '');
  return KT_ARRAY[s] ?? KT_BASE[s] ?? s;
}

/** The type a literal initializer gives an untyped property ('' when the initializer is not a plain literal). */
export function inferKotlinType(init: string): string {
  const t = init.trim();
  if (t === 'true' || t === 'false') return 'boolean';
  if (t.startsWith('"')) return 'String';
  if (t.startsWith("'")) return 'char';
  if (/^Double\s*\.\s*(?:NaN|POSITIVE_INFINITY|NEGATIVE_INFINITY)$/.test(t)) return 'double';
  if (/^Float\s*\.\s*(?:NaN|POSITIVE_INFINITY|NEGATIVE_INFINITY)$/.test(t)) return 'float';
  const num = t.replace(/^[-+]\s*/, '');
  if (/^0[xX][0-9a-fA-F_]+[uU]?[lL]?$|^0[bB][01_]+[uU]?[lL]?$/.test(num)) return /[lL]$/.test(num) ? 'long' : 'int';
  if (/^(?:\d[\d_]*(?:\.\d[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[fF]?(?:[lL])?$/.test(num)) {
    if (/[fF]$/.test(num)) return 'float';
    if (/[lL]$/.test(num)) return 'long';
    return /[.eE]/.test(num) ? 'double' : 'int';
  }
  const call = /^([A-Za-z]+ArrayOf)\s*\(/.exec(t);
  if (call && ARRAY_OF[call[1]]) return ARRAY_OF[call[1]];
  const typed = /^arrayOf\s*<\s*([^>]+?)\s*>\s*\(/.exec(t);
  if (typed) return kotlinTypeToJava(`Array<${typed[1]}>`);
  const items = /^arrayOf\s*\(\s*([^,)]+)/.exec(t);
  if (items) {
    const first = inferKotlinType(items[1]);
    return first && !first.endsWith('[]') ? first + '[]' : '';
  }
  return '';
}

/** The val and var declarations directly in a body (not in functions, init blocks, constructors, or nested types). */
export function listKotlinProps(src: string, toks: Tok[], body: Body): KotlinProp[] {
  const out: KotlinProp[] = [];
  let depth = 0;
  for (let i = body.open + 1; i < body.close; i++) {
    const t = toks[i];
    if (t.k === 'com') continue;
    if (t.k === 'op') {
      if (t.v === '{' || t.v === '(' || t.v === '[') depth++;
      else if (t.v === '}' || t.v === ')' || t.v === ']') depth--;
      continue;
    }
    if (depth !== 0 || t.k !== 'id' || (t.v !== 'val' && t.v !== 'var')) continue;
    const before = prevCode(toks, i);
    if (tv(toks, before) === '.' || tv(toks, before) === '::') continue;
    // Modifiers and annotations before val / var belong to the declaration.
    const modifiers: string[] = [];
    const annotations: string[] = [];
    let stmtStart = i;
    for (let k = prevCode(toks, i); k > body.open; ) {
      const v = toks[k];
      const pk = tv(toks, prevCode(toks, k));
      if (v.k === 'id' && KT_MODIFIERS.has(v.v) && pk !== '.' && pk !== '=' && pk !== '::') {
        modifiers.unshift(v.v);
        stmtStart = k;
        k = prevCode(toks, k);
        continue;
      }
      const a = annotationBefore(toks, k);
      if (!a || a.start <= body.open) break;
      annotations.unshift(a.name);
      stmtStart = a.start;
      k = prevCode(toks, a.start);
    }
    const nameTok = nextCode(toks, i);
    if (nameTok < 0 || nameTok >= body.close || toks[nameTok].k !== 'id') continue; // val (a, b) = ..., val <T> ...
    let j = nextCode(toks, nameTok);
    if (tv(toks, j) === '.') continue; // an extension property
    let declaredType = '';
    if (tv(toks, j) === ':') {
      const typeStart = nextCode(toks, j);
      let a = 0;
      let k = typeStart;
      for (; k >= 0 && k < body.close; k = nextCode(toks, k)) {
        const v = toks[k].v;
        if (k > typeStart && a === 0 && (v === '=' || v === ';' || v === '}' || v === 'by' || v === 'get' || v === 'set' || newlineBefore(src, toks, k))) break;
        if (v === '<') a++;
        else if (v === '>') a--;
        else if (v === '>>') a -= 2;
      }
      if (k < 0) k = body.close;
      declaredType = src.slice(toks[typeStart].s, toks[prevCode(toks, k)].e).trim();
      j = k;
    }
    const prop: KotlinProp = {
      name: toks[nameTok].v, nameTok, stmtStart, stmtEnd: nameTok, keyword: t.v, modifiers, annotations, declaredType,
      type: kotlinTypeToJava(declaredType), eqTok: -1, initStart: -1, initEnd: -1,
    };
    if (tv(toks, j) === '=' && j < body.close) {
      prop.eqTok = j;
      prop.initStart = nextCode(toks, j);
      prop.initEnd = expressionEnd(src, toks, prop.initStart, body.close);
      const last = prevCode(toks, prop.initEnd);
      prop.stmtEnd = tv(toks, prop.initEnd) === ';' ? prop.initEnd : last;
      if (!declaredType) prop.type = inferKotlinType(src.slice(toks[prop.initStart].s, toks[last].e));
      i = prop.stmtEnd;
    } else {
      prop.stmtEnd = j >= 0 && j < body.close ? prevCode(toks, j) : prevCode(toks, body.close);
      if (prop.stmtEnd < nameTok) prop.stmtEnd = nameTok;
    }
    out.push(prop);
  }
  return out;
}

/** Why a `const val` is not written. */
export function constValMessage(name: string): string {
  return `${name} is a const val, a compile-time constant, so Kinetic does not write it. Change it to @JvmField var to tune it.`;
}

/** Why a `val` is not written. */
export function readOnlyValMessage(name: string): string {
  return `${name} is a val (read-only), so Kinetic does not write it. Change it to @JvmField var to tune it.`;
}

/** Why an instance property of a class is not a tunable. */
export function instancePropMessage(name: string, cls: string): string {
  return `${name} is an instance property of class ${cls}. Kinetic writes properties of an object or a companion object.`;
}

/**
 * The property a static JVM field `member` of the chain's class stands for: in the object or at the top of the file,
 * or in a class's companion object.  An instance property of a class comes back with `instance: true`.
 */
export function findStaticProp(src: string, toks: Tok[], body: KotlinBody, member: string): { prop: KotlinProp; instance: boolean } | null {
  if (body.kind !== 'class') {
    const p = listKotlinProps(src, toks, body).find((x) => x.name === member);
    return p ? { prop: p, instance: false } : null;
  }
  const c = body.companion ? listKotlinProps(src, toks, body.companion).find((x) => x.name === member) : undefined;
  if (c) return { prop: c, instance: false };
  const p = listKotlinProps(src, toks, body).find((x) => x.name === member);
  return p ? { prop: p, instance: true } : null;
}

// ------------------------------------------------------------------------------------------------
// Literal formatting
// ------------------------------------------------------------------------------------------------

/** A Kotlin string literal: Java's escapes plus `\$`, so a dollar sign is never read as a template. */
export function kotlinString(s: string): string {
  return javaString(s).replace(/\$/g, '\\$');
}

/** A `"..."` literal holding a template (`$name` or `${...}`): code that computes the text, not a plain value. */
export function hasKotlinTemplate(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith('"')) return false;
  for (let i = 1; i < t.length; i++) {
    if (t[i] === '\\') i++;
    else if (t[i] === '$' && /[\p{L}_{`]/u.test(t[i + 1] ?? '')) return true;
  }
  return false;
}

const KOTLIN_TYPE_NAME: Record<string, string> = { int: 'an Int', long: 'a Long', short: 'a Short', byte: 'a Byte' };

type Base = ReturnType<typeof classifyType>['base'];

/** formatScalar for Kotlin: Kotlin strings, and Kotlin type names in the messages. */
export function formatKotlinScalar(base: Base, v: unknown, orig: string | undefined, typeName: string): string {
  if (base === 'string') {
    if (v === null) return 'null';
    const text = kotlinString(String(v));
    return orig !== undefined && orig.trim() === text ? orig.trim() : text;
  }
  try {
    return formatScalar(base, v, orig, typeName);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(
      msg
        .replace(/\(the field is (int|long|short|byte)\)/, (_m, b: string) => `(the property is ${KOTLIN_TYPE_NAME[b]})`)
        .replace(/does not fit in a (int|long|short|byte)\b/, (_m, b: string) => `does not fit in ${KOTLIN_TYPE_NAME[b]}`),
    );
  }
}

// ------------------------------------------------------------------------------------------------
// writeTunables (pure part, Kotlin)
// ------------------------------------------------------------------------------------------------

const KNOWN_BASES = new Set<string>(['double', 'float', 'int', 'long', 'short', 'byte', 'boolean', 'char', 'string', 'enum']);

interface Repl {
  s: number;
  e: number;
  text: string;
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

/** Comma-separated arguments between the brackets open..close (token ranges). */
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
        if (start >= 0) out.push([start, last]);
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

function asArray(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${what}: the value is not a list`);
  return v;
}

/** One-dimensional `doubleArrayOf(...)` / `arrayOf(...)`: each changed item in place, or one line rebuilt. */
function editKotlinArray(src: string, toks: Tok[], initStart: number, initLast: number, values: unknown[], base: Base, typeName: string, name: string, repl: Repl[]): void {
  const callName = toks[initStart];
  let open = nextCode(toks, initStart);
  if (tv(toks, open) === '<') {
    while (open >= 0 && open <= initLast && tv(toks, open) !== '>') open = nextCode(toks, open);
    open = nextCode(toks, open);
  }
  const isCall = callName.k === 'id' && (ARRAY_OF[callName.v] !== undefined || callName.v === 'arrayOf') && tv(toks, open) === '(' && matchBracket(toks, open) === initLast;
  if (!isCall) throw new Error(`${name} is not written as doubleArrayOf(...) or arrayOf(...); edit it by hand`);
  const items = splitArgs(toks, open, initLast);
  if (items.some(([a]) => tv(toks, a) === 'arrayOf' || /ArrayOf$/.test(tv(toks, a)))) {
    throw new Error(`${name} is a list of lists; Kinetic writes those only in .java files, so edit it by hand`);
  }
  const fmt = (v: unknown, orig?: string) => formatKotlinScalar(base, v, orig, typeName);
  if (items.length === values.length) {
    items.forEach(([a, b], k) => {
      const orig = src.slice(toks[a].s, toks[b].e);
      const text = fmt(values[k], orig);
      if (text !== orig.trim()) repl.push({ s: toks[a].s, e: toks[b].e, text });
    });
    return;
  }
  const inner = src.slice(toks[open].e, toks[initLast].s);
  if (/[\r\n]/.test(inner)) {
    throw new Error(`${name} has ${plural(items.length, 'item')} in the code and ${plural(values.length, 'item')} now; edit the list by hand`);
  }
  const like = items.length ? src.slice(toks[items[0][0]].s, toks[items[0][1]].e) : undefined;
  repl.push({ s: toks[open].e, e: toks[initLast].s, text: values.map((v) => fmt(v, like)).join(', ') });
}

/**
 * Applies tunable changes to one Kotlin file's text (the .kt counterpart of javaSource.applyTunablesToSource, with the
 * same result shape).  Every change must belong to an object, companion object, or the top of this file.
 */
export function applyKotlinTunables(src: string, file: string, changes: TunableChange[]): { text: string; edits: SourceEdit[] } {
  const toks = tokenizeKotlin(src);
  const fileBase = kotlinFileBase(file);
  const jvmName = kotlinJvmName(src);
  const edits: SourceEdit[] = [];
  const all: { repl: Repl[]; edit: SourceEdit; region: [number, number] }[] = [];
  const unique = new Map<string, TunableChange>();
  for (const c of changes) unique.set(`${c.className}#${c.field}`, c);

  for (const c of unique.values()) {
    const edit: SourceEdit = { file, field: c.field, className: c.className, line: 0, before: '', after: '', ok: false };
    edits.push(edit);
    try {
      const { chain } = splitClassName(c.className);
      const cls = chain.join('.');
      const body = findKotlinChain(toks, chain, fileBase, jvmName);
      if (!body) throw new Error(`object or class ${cls} not found in ${file}`);
      const found = findStaticProp(src, toks, body, c.field);
      if (!found) throw new Error(`property ${c.field} not found in ${body.kind === 'file' ? `the top of ${fileBase}.kt` : cls}`);
      const { prop } = found;
      if (prop.modifiers.includes('const')) throw new Error(constValMessage(c.field));
      if (prop.keyword === 'val') throw new Error(readOnlyValMessage(c.field));
      if (found.instance) throw new Error(instancePropMessage(c.field, cls));
      if (prop.eqTok < 0) throw new Error(`${c.field} has no initializer (= value) to replace`);
      edit.line = lineOf(src, toks[prop.nameTok].s);
      const region: [number, number] = [lineStart(src, toks[prop.stmtStart].s), lineEnd(src, toks[prop.stmtEnd].e)];
      edit.before = src.slice(region[0], region[1]);

      const initLast = prevCode(toks, prop.initEnd);
      const initS = toks[prop.initStart].s;
      const initE = toks[initLast].e;
      const initText = src.slice(initS, initE);
      const { base, dims, typeName } = classifyType(prop.type, c.type);
      // No declared type and no literal to infer it from: the tunable's type must name a value kind, and an enum needs
      // a qualified constant to keep (never `.NAME` with no type in front).
      if (!KNOWN_BASES.has(base) || (base === 'enum' && !typeName && (initText.trim() === 'null' || !isLiteral('enum', initText)))) {
        throw new Error(`Kinetic cannot tell the type of ${c.field}. Give it a type (${c.field}: TypeName) or edit it by hand.`);
      }
      const repl: Repl[] = [];
      const warnings: string[] = [];
      if (dims === 0) {
        const text = formatKotlinScalar(base, c.value, initText, typeName);
        if (text !== initText.trim()) {
          if (!isLiteral(base, initText) || hasKotlinTemplate(initText)) warnings.push(`the expression "${initText.trim()}" was replaced by a literal`);
          repl.push({ s: initS, e: initE, text });
        }
      } else if (dims === 1) {
        if (c.value === null) {
          if (initText.trim() !== 'null') repl.push({ s: initS, e: initE, text: 'null' });
        } else editKotlinArray(src, toks, prop.initStart, initLast, asArray(c.value, c.field), base, typeName, c.field, repl);
      } else {
        throw new Error(`${c.field} is a list of lists; Kinetic writes those only in .java files, so edit it by hand`);
      }
      edit.ok = true;
      if (warnings.length) edit.warning = warnings.join('; ');
      if (!repl.length) edit.unchanged = true;
      all.push({ repl, edit, region });
    } catch (e) {
      edit.ok = false;
      edit.error = e instanceof Error ? e.message : String(e);
    }
  }

  const flat = all.flatMap((r) => r.repl);
  flat.sort((a, b) => b.s - a.s);
  for (let k = 1; k < flat.length; k++) {
    if (flat[k].e > flat[k - 1].s) throw new Error('overlapping edits (the same declaration changed twice?)');
  }
  let out = src;
  for (const r of flat) out = out.slice(0, r.s) + r.text + out.slice(r.e);
  for (const r of all) {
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
