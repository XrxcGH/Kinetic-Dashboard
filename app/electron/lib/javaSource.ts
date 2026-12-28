// Pure Java-source helpers (no Electron, no fs): class/field lookup, "write a tuned value back into the declaration" and
// "read the Javadoc of each field".  Tokens are in javaTokens.ts, literals in javaLiterals.ts, arrays in javaArrays.ts.
// Used by electron/ipc/source.ts; unit-tested by tests/javaSource.test.mjs (node --test).
// Runtime imports carry .ts here and in those files, so Node can run them directly with type stripping.
import type { FieldDoc, SourceEdit, TunableChange } from '../../shared/ipc';
import { type Tok, matchBracket, tokenize, detectEol, lineOf, lineStart, lineEnd } from './javaTokens.ts';
import { type Repl, asArray, parseArray, edit1D, edit2D } from './javaArrays.ts';
import { classifyType, formatScalar, isLiteral } from './javaLiterals.ts';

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
  type: string; // e.g. "double[][]", "FeedMode", "String"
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
