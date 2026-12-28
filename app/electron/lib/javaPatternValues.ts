// What to write over a value expression (javaPatterns.ts): the new text, or why the code is left as it is.
import type { TargetShape } from '../../shared/ipc';
import { classifyType, formatScalar, isLiteral } from './javaLiterals.ts';
import { tokenize } from './javaTokens.ts';
import { formatKotlinScalar, hasKotlinTemplate, kotlinString } from './kotlinSource.ts';
import { IDENT, type Value } from './javaPatternShapes.ts';
import {
  type Ctx,
  formatUntyped,
  kindOf,
  literalValue,
  qualifiedAt,
  rangeText,
  squash,
  staticallyImported,
  suffixMatch,
} from './javaPatternTokens.ts';
import type { Loc } from './javaPatternSites.ts';

type Base = ReturnType<typeof classifyType>['base'];

export type Mode = { m: 'typed'; base: Base; typeName: string } | { m: 'literal' } | { m: 'enum'; enumType: string } | { m: 'encoder' } | { m: 'code' };

/** What to put at loc.a..loc.b: new text, or why not.  `cur` = the code's value (for lastWritten). */
export type Decision =
  | { kind: 'write'; text: string; cur: Value | null; warning?: string; code?: boolean }
  | { kind: 'reference' | 'manual'; error: string; manualText?: string };

export function enumName(v: Value, what: string): string {
  if (typeof v !== 'string' || !IDENT.test(v)) throw new Error(`${what}: the value must be an enum constant name`);
  return v;
}

export function encoderName(v: Value): string {
  if (v === 1 || v === 'FORWARD') return 'FORWARD';
  if (v === -1 || v === 'REVERSE') return 'REVERSE';
  throw new Error('Encoder direction: the value must be FORWARD, REVERSE, 1, or -1');
}

export function decide(ctx: Ctx, loc: Loc, mode: Mode, value: Value, defaults: string[] | undefined): Decision {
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

export function modeFor(shape: TargetShape, loc: Loc): Mode {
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
