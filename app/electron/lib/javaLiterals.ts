// Java literals: reads them, and writes a value in the style of the one it replaces.

export type Base = 'double' | 'float' | 'int' | 'long' | 'short' | 'byte' | 'boolean' | 'char' | 'string' | 'enum';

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
      if (m && o !== 'null') return m[1] + name; // keep the qualifier used in the original (FeedMode.ONE_AT_A_TIME -> FeedMode.CONTINUOUS)
      return `${typeName}.${name}`;
    }
  }
}
