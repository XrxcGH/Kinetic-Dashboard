// Java text: numbers, strings, class names, packages, and declarations.
import { isJavaIdentifier } from '../validate.ts';

/** A Java double literal: at most 6 significant digits, never NaN or infinite (the caller checks). */
export function javaNumber(x: number): string {
  const r = Number(x.toPrecision(6));
  return Object.is(r, -0) ? '0' : String(r);
}

/** A Java double literal that always shows a decimal point (3.0, not 3), for fixed contract constants. */
export const javaFixed = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : javaNumber(x));

/** A Java string literal (quotes, backslashes, and control characters escaped). */
export function javaString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '"' || ch === '\\') out += '\\' + ch;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || (c >= 0x7f && c < 0xa0)) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}

/** The generated class name: the mechanism name with a capital first letter, plus "Mechanism" (unless it ends so). */
export function mechanismClassName(name: string): string {
  const base = name.charAt(0).toUpperCase() + name.slice(1);
  return base.endsWith('Mechanism') ? base : `${base}Mechanism`;
}

/** The Java package of a file under a `.../java/` source root, or null when the path has none. */
export function packageForPath(filePath: string): string | null {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  const i = parts.lastIndexOf('java');
  if (i < 0) return null;
  const dirs = parts.slice(i + 1, parts[parts.length - 1].endsWith('.java') ? -1 : undefined);
  return dirs.length > 0 && dirs.every(isJavaIdentifier) ? dirs.join('.') : null;
}

/** `public static ... A = 1, B = 2;` declarations, as many per line as fit in 120 columns (in order). */
export function declare(prefix: string, pairs: readonly [string, string][], indent = '    '): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  const line = (items: string[]) => `${indent}${prefix} ${items.join(', ')};`;
  for (const [k, v] of pairs) {
    const item = `${k} = ${v}`;
    if (cur.length > 0 && line([...cur, item]).length > 120) {
      out.push(line(cur));
      cur = [];
    }
    cur.push(item);
  }
  if (cur.length > 0) out.push(line(cur));
  return out;
}
