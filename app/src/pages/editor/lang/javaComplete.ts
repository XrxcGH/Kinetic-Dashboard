// Java completions for the Code Editor, modeled on VS Code and Android Studio and tuned for FTC TeamCode.
//
// After `expr.` the receiver's type is resolved (locals, parameters, fields, implicit OpMode members such as
// `telemetry` and `hardwareMap`, `hardwareMap.get(DcMotorEx.class, "x")` chains, static types like `Range` and
// `DcMotor.RunMode`, the team's own classes from the project index, and chained returns from the FTC dictionary) and its
// members are offered with the signature in `detail` and the doc in `info`.  Elsewhere the list is locals, fields,
// methods, project and dictionary types, Java keywords, and snippets (loops, OpMode templates, hardware lookups); a type
// that is not imported yet brings its `import` line with it.  Nothing is offered inside comments or strings.
//
// Only the CompletionSource lives here; the orchestrator wires it into autocompletion() and the Tab keymap.

import {
  pickedCompletion, snippetCompletion,
  type Completion, type CompletionContext, type CompletionResult, type CompletionSource,
} from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { ChangeSpec, EditorState, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { SyntaxNode, Tree } from '@lezer/common';
import { parser } from '@lezer/java';
import { FTC_API, OBJECT_MEMBERS, apiImport, apiType, type ApiMember } from './ftcApi.ts';
import { maskModuleWords } from './javaGenerics.ts';
import {
  baseTypeName, child, children, declType, indexFile, nodeText,
  type IndexedClass, type IndexedFile, type IndexedMember, type ProjectIndex,
} from './projectIndex.ts';

export interface JavaCompletionOptions {
  /** Path of the open file: names the class in the OpMode templates and derives a missing package line. */
  getPath?: () => string | null;
}

// ---------------- tree access ----------------

/** Masked parses by document (a Text is immutable), so the several reads in one request scan and parse once. */
const maskedTrees = new WeakMap<Text, Tree | null>();

/**
 * The editor's own parse when it covers the document (lang-java uses the same grammar), else a fresh parse.  When the
 * document uses a module word as a name (`Pose2 to`), which the grammar misreads as a keyword (javaGenerics.ts), it is
 * a parse of moduleWordMask's text instead: the same length, so every node's offsets are the document's as they are,
 * and a name read from the document through it comes out as written (`to`, not the masked spelling).
 */
function treeOf(state: EditorState): Tree {
  const doc = state.doc;
  let masked = maskedTrees.get(doc);
  if (masked === undefined) {
    masked = maskedParse(doc.toString());
    maskedTrees.set(doc, masked);
  }
  if (masked) return masked;
  const t = syntaxTree(state);
  if (t.type.name === 'Program' && t.length >= doc.length) return t;
  return parser.parse(doc.toString());
}

/** A parse of `text` with its module-word names masked, or null when it has none (the fast path). */
function maskedParse(text: string): Tree | null {
  const masked = maskModuleWords(text);
  return masked === text ? null : parser.parse(masked);
}

/** `text` parsed, with its module-word names masked (same offsets; see treeOf). */
function parseMasked(text: string): Tree {
  return maskedParse(text) ?? parser.parse(text);
}

const NO_COMPLETE = new Set(['LineComment', 'BlockComment', 'StringLiteral', 'CharacterLiteral', 'TextBlock']);

/** True when pos is inside a comment, string, or character literal. */
function inCommentOrString(tree: Tree, text: string, pos: number): boolean {
  for (let n: SyntaxNode | null = tree.resolveInner(pos, -1); n; n = n.parent) {
    if (!NO_COMPLETE.has(n.name)) continue;
    if (pos > n.from && pos < n.to) return true;
    if (pos === n.to) {
      const body = text.slice(n.from, n.to);
      if (n.name === 'LineComment') return true;
      if (n.name === 'BlockComment') return !(body.length >= 4 && body.endsWith('*/'));
      // An unterminated literal runs to the cursor; a closed one ends before it.
      const q = n.name === 'CharacterLiteral' ? "'" : '"';
      return !(body.length >= 2 && body.endsWith(q) && body[body.length - 2] !== '\\');
    }
  }
  return lineOpenLiteral(tree, text, pos);
}

/**
 * Fix: error recovery splits an unterminated literal (`addData("abc|`) into an error token and identifiers, so no
 * StringLiteral node covers the cursor and the tree walk above misses it.  Scan the line before the cursor instead
 * (Java strings and character literals cannot span lines), starting after any text block or block comment that
 * closes on this line.
 */
function lineOpenLiteral(tree: Tree, text: string, pos: number): boolean {
  let start = text.lastIndexOf('\n', pos - 1) + 1;
  tree.iterate({
    from: start,
    to: pos,
    enter: (n) => {
      if ((n.name === 'TextBlock' || n.name === 'BlockComment') && n.to <= pos && n.to > start) start = n.to;
    },
  });
  let quote: string | null = null;
  for (let i = start; i < pos; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '/' && text[i + 1] === '/') return true;
    else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0 || end + 2 > pos) return true;
      i = end + 1;
    }
  }
  return quote !== null;
}

// ---------------- types and members ----------------

interface TypeRef {
  name: string;
  args: string[];
  array: number;
  /** Accessed through the type name (static members, enum constants, nested types). */
  static: boolean;
}

interface MemberInfo {
  name: string;
  kind: 'method' | 'field' | 'enumConstant' | 'type';
  /** Text after the name: "(double power): void", ": Telemetry". */
  detail: string;
  returns: string;
  doc: string;
  static: boolean;
  private: boolean;
  hasParams: boolean;
  /** Method parameter types, for generic resolution of `Class<T>`. */
  paramTypes: string[];
  /** Declared on the type itself (not inherited). */
  own: boolean;
}

interface TypeEntry {
  name: string;
  kind: 'class' | 'interface' | 'enum' | 'annotation';
  doc: string;
  pkg: string;
  /** Fully qualified import, or null when none is needed (java.lang). */
  importName: string | null;
  supers: string[];
  typeParams: string[];
  members: MemberInfo[];
  /** Simple names of nested types reachable as `Name.Nested`. */
  nested: string[];
  source: 'doc' | 'project' | 'api';
  cls?: IndexedClass;
}

/** Splits "A<B, C<D>>" into its top-level parts. */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '<') depth++;
    if (ch === '>') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Splits call arguments at top-level commas (respecting brackets and string literals). */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < s.length && !(s[j] === ch && s[j - 1] !== '\\')) j++;
      cur += s.slice(i, j + 1);
      i = j;
      continue;
    }
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseTypeRef(type: string, isStatic = false): TypeRef | null {
  let t = type.trim().replace(/^(final|@\w+)\s+/, '');
  if (!t || t === 'void') return null;
  let array = 0;
  while (/(\[\]|\.\.\.)$/.test(t)) {
    t = t.replace(/(\[\]|\.\.\.)$/, '').trim();
    array++;
  }
  const lt = t.indexOf('<');
  const name = (lt >= 0 ? t.slice(0, lt) : t).trim();
  const args = lt >= 0 && t.endsWith('>') ? splitTopLevel(t.slice(lt + 1, -1)) : [];
  return { name, args, array, static: isStatic };
}

function apiMemberInfo(m: ApiMember, own: boolean): MemberInfo {
  const paren = m.signature.indexOf('(');
  const close = m.signature.lastIndexOf(')');
  const params = paren >= 0 ? m.signature.slice(paren + 1, close) : '';
  return {
    name: m.name,
    kind: m.kind,
    detail: m.kind === 'method' ? m.signature.slice(m.name.length) : m.kind === 'field' ? `: ${m.returns}` : '',
    returns: m.returns,
    doc: m.doc,
    static: !!m.static,
    private: false,
    hasParams: params.trim().length > 0,
    paramTypes: params.trim() ? splitTopLevel(params).map((p) => p.replace(/\s+\w+$/, '').trim()) : [],
    own,
  };
}

function indexedMemberInfo(m: IndexedMember, own: boolean): MemberInfo | null {
  if (m.kind === 'constructor') return null;
  const params = m.params.map((p) => `${p.type} ${p.name}`).join(', ');
  return {
    name: m.name,
    kind: m.kind,
    detail: m.kind === 'method' ? `(${params}): ${m.type}` : m.kind === 'field' ? `: ${m.type}` : '',
    returns: m.type,
    doc: '',
    static: m.kind === 'enumConstant' || m.modifiers.includes('static'),
    private: m.modifiers.includes('private'),
    hasParams: m.params.length > 0,
    paramTypes: m.params.map((p) => p.type),
    own,
  };
}

/** Everything the resolver knows about the document and project at the cursor. */
class Env {
  // Plain fields, not constructor parameter properties: Node's type stripping (the unit tests import this file
  // directly) rejects parameter properties as non-erasable syntax.
  readonly text: string;
  readonly tree: Tree;
  readonly pos: number;
  readonly index: ProjectIndex | null;
  readonly path: string | null;
  readonly doc: IndexedFile;
  readonly current: IndexedClass | null;
  private readonly cache = new Map<string, TypeEntry | null>();

  constructor(text: string, tree: Tree, pos: number, index: ProjectIndex | null, path: string | null) {
    this.text = text;
    this.tree = tree;
    this.pos = pos;
    this.index = index;
    this.path = path;
    this.doc = indexFile(path ?? '', text, tree);
    let best: IndexedClass | null = null;
    for (const c of this.doc.classes) {
      if (c.from <= pos && (pos <= c.to) && (!best || c.to - c.from < best.to - best.from)) best = c;
    }
    this.current = best;
  }

  private projectClasses(simple: string): IndexedClass[] {
    const own = this.doc.classes.filter((c) => c.name === simple);
    const other = (this.index?.byName[simple] ?? []).filter((c) => !this.path || c.path !== this.path);
    return [...own, ...other];
  }

  /** A type by simple or dotted name: the document first, then the project, then the dictionary. */
  lookupType(name: string): TypeEntry | null {
    const key = baseTypeName(name);
    if (this.cache.has(key)) return this.cache.get(key)!;
    this.cache.set(key, null); // guards recursion
    const result = this.findType(key);
    this.cache.set(key, result);
    return result;
  }

  private findType(key: string): TypeEntry | null {
    const parts = key.split('.');
    const simple = parts[parts.length - 1];
    const outer = parts.length > 1 ? parts[parts.length - 2] : null;
    const cls = this.projectClasses(simple).find((c) => !outer || c.outer === outer);
    if (cls && (parts.length === 1 || cls.outer === outer)) {
      const isDoc = this.doc.classes.includes(cls);
      const members = cls.members.map((m) => indexedMemberInfo(m, true)).filter((m): m is MemberInfo => !!m);
      const fileClasses = isDoc ? this.doc.classes : this.index?.files.find((f) => f.path === cls.path)?.classes ?? [];
      return {
        name: cls.name, kind: cls.kind, doc: '', pkg: cls.package,
        importName: cls.outer ? null : cls.qualifiedName.includes('.') ? cls.qualifiedName : null,
        supers: [cls.extends, ...cls.implements].filter((s): s is string => !!s),
        typeParams: cls.typeParams, members,
        nested: fileClasses.filter((c) => c.outer === cls.name).map((c) => c.name),
        source: isDoc ? 'doc' : 'project', cls,
      };
    }
    const api = apiType(key);
    if (!api) return null;
    const prefix = `${api.name}.`;
    return {
      name: api.name, kind: api.kind, doc: api.doc, pkg: api.package, importName: apiImport(api),
      supers: api.extends ?? [], typeParams: api.name === 'Map' || api.name === 'HashMap' ? ['K', 'V'] : ['T'],
      members: api.members.map((m) => apiMemberInfo(m, true)),
      nested: FTC_API.filter((t) => t.name.startsWith(prefix) && !t.name.slice(prefix.length).includes('.'))
        .map((t) => t.name.slice(prefix.length)),
      source: 'api',
    };
  }

  /** Members of a type with inherited ones (own first); nested types for static access. */
  members(ref: TypeRef): MemberInfo[] {
    if (ref.array > 0) {
      return [{ name: 'length', kind: 'field', detail: ': int', returns: 'int', doc: 'Number of elements.', static: false, private: false, hasParams: false, paramTypes: [], own: true }];
    }
    const out: MemberInfo[] = [];
    const seenTypes = new Set<string>();
    const seenNested = new Set<string>();
    const insideCurrent = (e: TypeEntry) => !!this.current && e.cls === this.current;
    const walk = (name: string, own: boolean) => {
      const e = this.lookupType(name);
      if (!e || seenTypes.has(e.name)) return;
      seenTypes.add(e.name);
      for (const m of e.members) {
        if (m.private && !insideCurrent(e)) continue;
        out.push({ ...m, own });
      }
      if (ref.static) {
        for (const n of e.nested) {
          if (seenNested.has(n)) continue;
          seenNested.add(n);
          const ne = this.lookupType(`${e.name}.${n}`);
          out.push({
            name: n, kind: 'type', detail: ne ? ` ${ne.kind}` : '', returns: `${e.name}.${n}`, doc: ne?.doc ?? '',
            static: true, private: false, hasParams: false, paramTypes: [], own,
          });
        }
      }
      for (const s of e.supers) walk(s, false);
    };
    walk(ref.name, true);
    if (!this.lookupType(ref.name)) return [];
    if (ref.static) return out.filter((m) => m.static);
    const instance = out.filter((m) => !m.static);
    const names = new Set(instance.map((m) => m.name + m.detail));
    for (const m of OBJECT_MEMBERS) {
      const info = apiMemberInfo(m, false);
      if (!names.has(info.name + info.detail)) instance.push(info);
    }
    return instance;
  }

  /** A member's type, with generics substituted (`get(Class<T>, String): T` with `DcMotorEx.class` -> DcMotorEx). */
  memberType(owner: TypeRef, m: MemberInfo, callArgs: string | undefined): TypeRef | null {
    if (m.kind === 'type') return parseTypeRef(m.returns, true);
    let returns = m.returns;
    const e = this.lookupType(owner.name);
    const params = e?.typeParams ?? [];
    const classIdx = m.paramTypes.findIndex((p) => /^Class<\s*(\w+)\s*>$/.test(p));
    const binds: Record<string, string> = {};
    if (classIdx >= 0 && callArgs !== undefined) {
      const tv = /^Class<\s*(\w+)\s*>$/.exec(m.paramTypes[classIdx])![1];
      const arg = splitArgs(callArgs)[classIdx] ?? '';
      const lit = /^([\w.]+)\s*\.\s*class$/.exec(arg.trim());
      if (lit) binds[tv] = lit[1];
    }
    params.forEach((p, i) => {
      if (!(p in binds) && owner.args[i]) binds[p] = owner.args[i];
    });
    returns = returns.replace(/\b([A-Z])\b/g, (v) => binds[v] ?? v);
    if (/^[A-Z]$/.test(baseTypeName(returns))) return null;
    return parseTypeRef(returns);
  }

  /** Type of a variable visible at the cursor: locals, parameters, fields of the enclosing classes. */
  variableType(name: string): string | null {
    const local = scopeVars(this.tree, this.text, this.pos).find((v) => v.name === name);
    if (local?.type) return local.type;
    for (let c: IndexedClass | null = this.current; c; c = this.outerOf(c)) {
      const f = c.members.find((m) => m.kind === 'field' && m.name === name);
      if (f) return f.type;
    }
    // Error recovery can hide a declaration from the tree: fall back to the nearest "Type name" before the cursor.
    const re = new RegExp(`\\b([A-Za-z_][\\w.]*(?:<[^;(){}=]*>)?(?:\\[\\])*)\\s+${name.replace(/\$/g, '\\$')}\\s*[=;,):]`, 'g');
    let found: string | null = null;
    const before = this.text.slice(0, this.pos);
    for (let mm = re.exec(before); mm; mm = re.exec(before)) {
      if (!/^(return|new|else|case|throw|import|package|instanceof)$/.test(mm[1])) found = mm[1];
    }
    return found;
  }

  outerOf(c: IndexedClass): IndexedClass | null {
    if (!c.outer) return null;
    return this.doc.classes.find((o) => o.name === c.outer && o.from <= c.from && o.to >= c.to) ?? null;
  }

  /** The current class's members plus everything it inherits (OpMode's telemetry, gamepad1, waitForStart, ...). */
  inherited(): MemberInfo[] {
    if (!this.current) return [];
    return this.members({ name: this.current.name, args: [], array: 0, static: false });
  }
}

// ---------------- scope ----------------

interface VarInfo {
  name: string;
  type: string;
  kind: 'local' | 'param';
}

function inside(n: SyntaxNode, pos: number): boolean {
  if (pos <= n.from) return false;
  if (pos < n.to) return true;
  let last = n.lastChild;
  while (last && last.lastChild) last = last.lastChild;
  return !last || last.type.isError || (last.name !== '}' && last.name !== ';');
}

function declVars(text: string, decl: SyntaxNode, pos: number, kind: VarInfo['kind'], out: VarInfo[]): void {
  const t = declType(decl);
  const type = t ? nodeText(text, t) : '';
  for (const v of children(decl)) {
    if (v.name !== 'VariableDeclarator') continue;
    const d = child(v, 'Definition');
    if (!d || d.to > pos || (v.from < pos && pos <= v.to)) continue;
    out.push({ name: text.slice(d.from, d.to), type: type + (child(v, 'Dimension') ? '[]' : ''), kind });
  }
}

/** Locals and parameters visible at pos, innermost first. */
function scopeVars(tree: Tree, text: string, pos: number): VarInfo[] {
  const out: VarInfo[] = [];
  for (let n: SyntaxNode | null = tree.resolveInner(pos, -1); n; n = n.parent) {
    switch (n.name) {
      case 'Block':
      case 'ConstructorBody':
      case 'SwitchBlock':
      case 'SwitchBlockStatementGroup':
        if (!inside(n, pos)) break;
        for (const c of children(n).reverse()) {
          if (c.from >= pos) continue;
          if (c.name === 'LocalVariableDeclaration') declVars(text, c, pos, 'local', out);
        }
        break;
      case 'MethodDeclaration':
      case 'ConstructorDeclaration':
      case 'LambdaExpression': {
        const ps = child(n, 'FormalParameters');
        if (ps) {
          for (const p of children(ps)) {
            if (p.name === 'FormalParameter') {
              const t = declType(p);
              const d = child(p, 'Definition');
              if (d) out.push({ name: text.slice(d.from, d.to), type: t ? nodeText(text, t) : '', kind: 'param' });
            } else if (p.name === 'SpreadParameter') {
              const t = declType(p);
              const v = child(p, 'VariableDeclarator');
              const d = v ? child(v, 'Definition') : null;
              if (d) out.push({ name: text.slice(d.from, d.to), type: t ? `${nodeText(text, t)}[]` : '', kind: 'param' });
            }
          }
        }
        const inferred = child(n, 'InferredParameters');
        if (inferred) for (const d of children(inferred)) {
          if (d.name === 'Definition' || d.name === 'Identifier') out.push({ name: text.slice(d.from, d.to), type: '', kind: 'param' });
        }
        if (n.name === 'LambdaExpression') {
          const d = child(n, 'Definition', 'Identifier');
          if (d) out.push({ name: text.slice(d.from, d.to), type: '', kind: 'param' });
        }
        break;
      }
      case 'ForStatement': {
        const spec = child(n, 'ForSpec');
        const decl = spec && child(spec, 'LocalVariableDeclaration');
        if (decl && inside(n, pos)) declVars(text, decl, pos, 'local', out);
        break;
      }
      case 'EnhancedForStatement': {
        const spec = child(n, 'ForSpec');
        if (spec && inside(n, pos)) {
          const t = declType(spec);
          const d = child(spec, 'Definition');
          if (d && d.to <= pos) out.push({ name: text.slice(d.from, d.to), type: t ? nodeText(text, t) : '', kind: 'local' });
        }
        break;
      }
      case 'CatchClause': {
        const p = child(n, 'CatchFormalParameter');
        const d = p && child(p, 'Definition');
        const t = p && child(p, 'CatchType');
        if (d) out.push({ name: text.slice(d.from, d.to), type: t ? nodeText(text, t).split('|')[0].trim() : 'Exception', kind: 'param' });
        break;
      }
    }
  }
  return out;
}

// ---------------- receiver chains ----------------

type Segment =
  | { kind: 'name'; name: string; call?: string; index: number }
  | { kind: 'type'; type: string; isStatic: boolean }
  | { kind: 'this' }
  | { kind: 'super' };

const IDENT_CHAR = /[\w$]/;
const NOT_CALLS = new Set(['if', 'while', 'for', 'switch', 'catch', 'synchronized', 'return', 'new', 'throw']);

function skipWsBack(text: string, i: number): number {
  while (i >= 0 && /\s/.test(text[i])) i--;
  return i;
}

/** Index of the unmatched "(" at or before position i, skipping literals; -1 if none. */
function unmatchedOpen(text: string, i: number, limit: number): number {
  let depth = 0;
  for (let k = i; k >= limit; k--) {
    const ch = text[k];
    if (ch === '"' || ch === "'") {
      k--;
      while (k >= limit && !(text[k] === ch && text[k - 1] !== '\\')) k--;
      continue;
    }
    if (ch === ')') depth++;
    else if (ch === '(') {
      if (depth === 0) return k;
      depth--;
    }
  }
  return -1;
}

/** Index of the opener matching the closer at i, skipping string and character literals; -1 if none. */
function matchBack(text: string, i: number, open: string, close: string, limit: number): number {
  let depth = 0;
  for (let k = i; k >= limit; k--) {
    const ch = text[k];
    if (ch === '"' || ch === "'") {
      k--;
      while (k >= limit && !(text[k] === ch && text[k - 1] !== '\\')) k--;
      continue;
    }
    if (ch === close) depth++;
    else if (ch === open && --depth === 0) return k;
  }
  return -1;
}

function readIdentBack(text: string, i: number): { name: string; start: number } {
  let s = i;
  while (s >= 0 && IDENT_CHAR.test(text[s])) s--;
  return { name: text.slice(s + 1, i + 1), start: s + 1 };
}

/** The receiver expression ending just before the dot at `dot`, as segments from left to right; null if unknown. */
function receiverChain(text: string, dot: number): Segment[] | null {
  const limit = Math.max(0, dot - 4000);
  const segs: Segment[] = [];
  let i = dot - 1;
  for (;;) {
    i = skipWsBack(text, i);
    let index = 0;
    while (text[i] === ']') {
      const j = matchBack(text, i, '[', ']', limit);
      if (j < 0) return null;
      index++;
      i = skipWsBack(text, j - 1);
    }
    if (text[i] === ')') {
      const j = matchBack(text, i, '(', ')', limit);
      if (j < 0) return null;
      const inner = text.slice(j + 1, i);
      const k = skipWsBack(text, j - 1);
      const id = readIdentBack(text, k);
      if (id.name && !NOT_CALLS.has(id.name) && !/^\d/.test(id.name)) {
        segs.push({ kind: 'name', name: id.name, call: inner, index });
        i = id.start - 1;
      } else {
        // A cast "((Type) expr)" or a parenthesized expression.
        const cast = /^\s*\(\s*([A-Za-z_][\w.]*(?:<[^()]*>)?(?:\[\])*)\s*\)/.exec(inner);
        if (cast) segs.push({ kind: 'type', type: cast[1], isStatic: false });
        else {
          const sub = receiverChain(`${inner.trimEnd()}.`, inner.trimEnd().length);
          if (!sub) return null;
          segs.push(...sub.reverse());
        }
        break;
      }
    } else if (text[i] === '"') {
      segs.push({ kind: 'type', type: 'String', isStatic: false });
      break;
    } else {
      const id = readIdentBack(text, i);
      if (!id.name || /^\d/.test(id.name)) return null;
      if (id.name === 'this') segs.push({ kind: 'this' });
      else if (id.name === 'super') segs.push({ kind: 'super' });
      else segs.push({ kind: 'name', name: id.name, index });
      i = id.start - 1;
    }
    const j = skipWsBack(text, i);
    if (text[j] === '.') {
      i = j - 1;
      continue;
    }
    // "new Foo(...)." or "new a.Foo(...).": the chain so far is a constructor call.
    const before = readIdentBack(text, j);
    if (before.name === 'new' && segs.length > 0) {
      const names = segs.slice().reverse();
      const last = names[names.length - 1];
      if (names.every((s) => s.kind === 'name') && last.kind === 'name' && last.call !== undefined) {
        return [{ kind: 'type', type: names.map((s) => (s as { name: string }).name).join('.'), isStatic: false }];
      }
    }
    break;
  }
  return segs.reverse();
}

function stripIndex(ref: TypeRef, index: number): TypeRef {
  return index > 0 ? { ...ref, array: Math.max(0, ref.array - index) } : ref;
}

/** Resolves a receiver chain to a type. */
function resolveChain(env: Env, segs: Segment[]): TypeRef | null {
  if (!segs.length) return null;
  let cur: TypeRef | null = null;
  const first = segs[0];
  let rest = segs.slice(1);
  if (first.kind === 'this') {
    cur = env.current ? { name: env.current.name, args: [], array: 0, static: false } : null;
  } else if (first.kind === 'super') {
    cur = env.current?.extends ? parseTypeRef(env.current.extends) : null;
  } else if (first.kind === 'type') {
    cur = parseTypeRef(first.type, first.isStatic);
  } else if (first.call !== undefined) {
    const m = env.inherited().find((x) => x.kind === 'method' && x.name === first.name);
    cur = m && env.current ? env.memberType({ name: env.current.name, args: [], array: 0, static: false }, m, first.call) : null;
    if (cur) cur = stripIndex(cur, first.index);
  } else {
    const vt = env.variableType(first.name);
    if (vt) cur = parseTypeRef(vt);
    else {
      const m = env.inherited().find((x) => x.kind === 'field' && x.name === first.name);
      if (m && env.current) cur = env.memberType({ name: env.current.name, args: [], array: 0, static: false }, m, undefined);
      else {
        // A type name, possibly dotted ("DcMotor.RunMode", "Kinetic.Units").
        let name = first.name;
        if (!env.lookupType(name)) return null;
        while (rest.length) {
          const r = rest[0];
          if (r.kind !== 'name' || r.call !== undefined || !env.lookupType(`${name}.${r.name}`)) break;
          name = `${name}.${r.name}`;
          rest = rest.slice(1);
        }
        cur = { name, args: [], array: 0, static: true };
      }
    }
    if (cur) cur = stripIndex(cur, first.index);
  }
  for (const seg of rest) {
    if (!cur || seg.kind !== 'name') return null;
    const isCall = seg.call !== undefined;
    const m = env.members(cur).find((x) => x.name === seg.name && (isCall ? x.kind === 'method' : x.kind !== 'method'));
    if (!m) return null;
    cur = env.memberType(cur, m, seg.call);
    if (cur) cur = stripIndex(cur, seg.index);
  }
  return cur;
}

/**
 * The type of the expression before the dot at `dotPos` ("DcMotorEx", "Telemetry.Item", "DcMotor.RunMode"), or null.
 * Useful for hover and signature help as well as completion.
 */
export function resolveReceiverType(state: EditorState, dotPos: number, index: ProjectIndex | null, path: string | null = null): string | null {
  const text = state.doc.toString();
  const segs = receiverChain(text, dotPos);
  if (!segs) return null;
  const ref = resolveChain(new Env(text, treeOf(state), dotPos, index, path), segs);
  return ref ? ref.name + (ref.args.length ? `<${ref.args.join(', ')}>` : '') + '[]'.repeat(ref.array) : null;
}

// ---------------- imports ----------------

interface ImportFacts {
  pkg: string;
  pkgEnd: number;
  imports: { name: string; isStatic: boolean; from: number; to: number }[];
}

function importFacts(text: string, tree?: Tree): ImportFacts {
  const t = tree ?? parseMasked(text);
  const facts: ImportFacts = { pkg: '', pkgEnd: -1, imports: [] };
  for (const c of children(t.topNode)) {
    if (c.name === 'PackageDeclaration') {
      const id = child(c, 'ScopedIdentifier', 'Identifier');
      facts.pkg = id ? text.slice(id.from, id.to).replace(/\s+/g, '') : '';
      facts.pkgEnd = c.to;
    } else if (c.name === 'ImportDeclaration') {
      const body = text.slice(c.from, c.to).replace(/^import\s+/, '').replace(/;\s*$/, '').replace(/\s+/g, ' ').trim();
      const isStatic = body.startsWith('static ');
      facts.imports.push({ name: body.replace(/^static\s+/, '').replace(/\s*\.\s*/g, '.'), isStatic, from: c.from, to: c.to });
    }
  }
  return facts;
}

/** True when `fq` must be imported for its simple name to work in this file. */
function needsImport(facts: ImportFacts, fq: string): boolean {
  const dot = fq.lastIndexOf('.');
  if (dot < 0) return false;
  const pkg = fq.slice(0, dot);
  const simple = fq.slice(dot + 1);
  if (pkg === 'java.lang' || pkg === facts.pkg) return false;
  return !facts.imports.some((i) => !i.isStatic && (i.name === fq || i.name === `${pkg}.*` || i.name.endsWith(`.${simple}`)));
}

/**
 * The edits that add `import X;` lines for the names that need them: sorted among the existing imports, after the
 * package line when there are none, never duplicated.  Positions refer to `text` as given.
 */
export function importEdits(text: string, names: string[], tree?: Tree, packageLine?: string): { from: number; insert: string }[] {
  const facts = importFacts(text, tree);
  const wanted = [...new Set(names)].filter((n) => needsImport(facts, n)).sort();
  const edits: { from: number; insert: string }[] = [];
  const plain = facts.imports.filter((i) => !i.isStatic);
  if (plain.length) {
    for (const fq of wanted) {
      const next = plain.find((i) => i.name > fq);
      if (next) edits.push({ from: lineStartOf(text, next.from), insert: `import ${fq};\n` });
      else edits.push({ from: lineEndOf(text, plain[plain.length - 1].to), insert: `\nimport ${fq};` });
    }
    return edits;
  }
  const block = wanted.map((fq) => `import ${fq};`).join('\n');
  if (facts.imports.length) {
    // Only static imports: put ours above them.
    if (block) edits.push({ from: lineStartOf(text, facts.imports[0].from), insert: `${block}\n` });
  } else if (facts.pkgEnd >= 0) {
    if (block) edits.push({ from: facts.pkgEnd, insert: `\n\n${block}` });
  } else if (packageLine) {
    edits.push({ from: 0, insert: `package ${packageLine};\n\n${block ? `${block}\n\n` : ''}` });
  } else if (block) {
    edits.push({ from: 0, insert: `${block}\n\n` });
  }
  return edits;
}

function lineStartOf(text: string, pos: number): number {
  return text.lastIndexOf('\n', pos - 1) + 1;
}

function lineEndOf(text: string, pos: number): number {
  const nl = text.indexOf('\n', pos);
  return nl < 0 ? text.length : nl;
}

/** Package for a file under src/main/java (or any java/ folder): ".../java/org/firstinspires/ftc/teamcode/A.java". */
export function packageForPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const parts = path.replace(/\\/g, '/').split('/');
  const j = parts.lastIndexOf('java');
  if (j < 0 || j >= parts.length - 2) return null;
  const segs = parts.slice(j + 1, -1);
  return segs.every((s) => /^[A-Za-z_]\w*$/.test(s)) ? segs.join('.') : null;
}

// ---------------- completion builders ----------------

function insertWithImport(label: string, importName: string | null) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const text = view.state.doc.toString();
    const changes: ChangeSpec[] = [{ from, to, insert: label }];
    const imp = importName ? importEdits(text, [importName], treeOf(view.state)) : [];
    changes.push(...imp);
    const shift = imp.filter((e) => e.from <= from).reduce((n, e) => n + e.insert.length, 0);
    view.dispatch({
      changes,
      selection: { anchor: from + shift + label.length },
      annotations: pickedCompletion.of(completion),
      userEvent: 'input.complete',
      scrollIntoView: true,
    });
  };
}

function insertCall(name: string, hasParams: boolean) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const next = view.state.sliceDoc(to, to + 1);
    const insert = next === '(' ? name : `${name}()`;
    const cursor = from + name.length + (next === '(' ? 0 : hasParams ? 1 : 2);
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: cursor },
      annotations: pickedCompletion.of(completion),
      userEvent: 'input.complete',
      scrollIntoView: true,
    });
  };
}

/** Wraps a snippet so its imports (and a missing package line) are added first. */
function withImports(c: Completion, imports: string[], packageLine: () => string | null): Completion {
  const inner = c.apply as (view: EditorView, completion: Completion, from: number, to: number) => void;
  return {
    ...c,
    apply(view, completion, from, to) {
      const text = view.state.doc.toString();
      const facts = importFacts(text, treeOf(view.state));
      const edits = importEdits(text, imports, treeOf(view.state), facts.pkgEnd < 0 ? packageLine() ?? undefined : undefined);
      if (edits.length) {
        const cs = view.state.changes(edits);
        view.dispatch({ changes: cs, userEvent: 'input.complete' });
        from = cs.mapPos(from, 1);
        to = cs.mapPos(to, 1);
      }
      inner(view, completion, from, to);
    },
  };
}

function memberCompletion(m: MemberInfo): Completion {
  const type = m.kind === 'method' ? 'method' : m.kind === 'enumConstant' ? 'enum' : m.kind === 'type' ? 'class'
    : m.static && /^[A-Z0-9_]+$/.test(m.name) ? 'constant' : 'property';
  const boost = m.own ? 2 : OBJECT_MEMBERS.some((o) => o.name === m.name) ? -5 : 0;
  return {
    label: m.name,
    type,
    detail: m.detail.trim() || undefined,
    info: m.doc || undefined,
    boost,
    ...(m.kind === 'method' ? { apply: insertCall(m.name, m.hasParams) } : {}),
  };
}

const KEYWORDS = [
  'abstract', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'continue', 'default', 'do', 'double',
  'else', 'enum', 'extends', 'false', 'final', 'finally', 'float', 'implements', 'import', 'instanceof', 'int',
  'interface', 'long', 'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'super',
  'switch', 'synchronized', 'this', 'throw', 'throws', 'true', 'void', 'volatile',
];

const OPMODE = 'com.qualcomm.robotcore.eventloop.opmode';
const HW = 'com.qualcomm.robotcore.hardware';

interface SnippetDef {
  label: string;
  detail: string;
  template: string | ((className: string) => string);
  imports?: string[];
  /** Templates that start a file. */
  file?: boolean;
}

const SNIPPETS: SnippetDef[] = [
  { label: 'for', detail: 'for loop with a counter', template: 'for (int ${i} = 0; ${i} < ${count}; ${i}++) {\n\t${}\n}' },
  { label: 'fori', detail: 'for loop with a counter', template: 'for (int ${i} = 0; ${i} < ${count}; ${i}++) {\n\t${}\n}' },
  { label: 'foreach', detail: 'for each element', template: 'for (${Type} ${item} : ${items}) {\n\t${}\n}' },
  { label: 'if', detail: 'if block', template: 'if (${condition}) {\n\t${}\n}' },
  { label: 'ifelse', detail: 'if/else block', template: 'if (${condition}) {\n\t${}\n} else {\n\t${}\n}' },
  { label: 'while', detail: 'while loop', template: 'while (${condition}) {\n\t${}\n}' },
  { label: 'whileactive', detail: 'loop until STOP', template: 'while (opModeIsActive()) {\n\t${}\n\ttelemetry.update();\n}' },
  { label: 'try', detail: 'try/catch block', template: 'try {\n\t${}\n} catch (${Exception} ${e}) {\n\t${}\n}' },
  { label: 'tad', detail: 'telemetry.addData', template: 'telemetry.addData("${caption}", ${value});' },
  {
    label: 'hwmotor', detail: 'look up a DcMotorEx', imports: [`${HW}.DcMotorEx`],
    template: 'DcMotorEx ${motor} = hardwareMap.get(DcMotorEx.class, "${motor}");',
  },
  {
    label: 'hwservo', detail: 'look up a Servo', imports: [`${HW}.Servo`],
    template: 'Servo ${servo} = hardwareMap.get(Servo.class, "${servo}");',
  },
  {
    label: 'teleop', detail: 'LinearOpMode TeleOp class', file: true,
    imports: [`${OPMODE}.LinearOpMode`, `${OPMODE}.TeleOp`],
    template: (cls) => `@TeleOp(name = "\${${cls}}", group = "\${TeleOp}")\npublic class ${cls} extends LinearOpMode {\n` +
      '\t@Override\n\tpublic void runOpMode() {\n\t\t${}\n\n\t\ttelemetry.addData("Status", "Initialized");\n\t\ttelemetry.update();\n\n' +
      '\t\twaitForStart();\n\n\t\twhile (opModeIsActive()) {\n\t\t\t${}\n\n\t\t\ttelemetry.update();\n\t\t}\n\t}\n}',
  },
  {
    label: 'auto', detail: 'LinearOpMode Autonomous class', file: true,
    imports: [`${OPMODE}.Autonomous`, `${OPMODE}.LinearOpMode`],
    template: (cls) => `@Autonomous(name = "\${${cls}}", group = "\${Autonomous}", preselectTeleOp = "\${}")\n` +
      `public class ${cls} extends LinearOpMode {\n` +
      '\t@Override\n\tpublic void runOpMode() {\n\t\t${}\n\n\t\ttelemetry.addData("Status", "Initialized");\n\t\ttelemetry.update();\n\n' +
      '\t\twaitForStart();\n\t\tif (isStopRequested()) return;\n\n\t\t${}\n\t}\n}',
  },
  {
    label: 'iterative', detail: 'iterative OpMode TeleOp class', file: true,
    imports: [`${OPMODE}.OpMode`, `${OPMODE}.TeleOp`],
    template: (cls) => `@TeleOp(name = "\${${cls}}", group = "\${TeleOp}")\npublic class ${cls} extends OpMode {\n` +
      '\t@Override\n\tpublic void init() {\n\t\t${}\n\t}\n\n\t@Override\n\tpublic void loop() {\n\t\t${}\n\n\t\ttelemetry.update();\n\t}\n}',
  },
];

/** Labels of the built-in snippets (for tests and docs). */
export const JAVA_SNIPPET_LABELS = SNIPPETS.map((s) => s.label);

function snippetCompletions(path: string | null): Completion[] {
  const base = path ? path.replace(/\\/g, '/').split('/').pop()!.replace(/\.java$/i, '') : '';
  const cls = /^[A-Za-z_]\w*$/.test(base) ? base : 'MyOpMode';
  return SNIPPETS.map((s) => {
    const template = typeof s.template === 'function' ? s.template(cls) : s.template;
    const c = snippetCompletion(template, { label: s.label, detail: s.detail, type: 'text', boost: 1, info: template.replace(/\$\{(\d+:)?([^}]*)\}/g, '$2') });
    return s.imports?.length ? withImports(c, s.imports, () => packageForPath(path)) : c;
  });
}

/** Type names: the team's classes and the dictionary's top-level types. */
function typeCompletions(env: Env): Completion[] {
  const out: Completion[] = [];
  const seen = new Set<string>();
  const facts = importFacts(env.text, env.tree);
  const add = (c: Completion) => {
    if (seen.has(c.label)) return;
    seen.add(c.label);
    out.push(c);
  };
  for (const c of env.doc.classes) add({ label: c.name, type: c.kind === 'interface' ? 'interface' : c.kind === 'enum' ? 'enum' : 'class', boost: 2 });
  for (const c of env.index?.classes ?? []) {
    if (c.outer || (env.path && c.path === env.path)) continue;
    const imp = c.package ? `${c.package}.${c.name}` : null;
    add({
      label: c.name, type: c.kind === 'interface' ? 'interface' : c.kind === 'enum' ? 'enum' : 'class', detail: c.package || undefined,
      boost: 1, apply: imp && needsImport(facts, imp) ? insertWithImport(c.name, imp) : undefined,
    });
  }
  for (const t of FTC_API) {
    if (t.name.includes('.')) continue;
    const imp = apiImport(t);
    add({
      label: t.name, type: t.kind === 'interface' ? 'interface' : t.kind === 'enum' ? 'enum' : 'class', detail: t.package,
      info: t.doc, boost: 0, apply: imp && needsImport(facts, imp) ? insertWithImport(t.name, imp) : undefined,
    });
  }
  return out;
}

/** "DcMotorEx" -> ["dcMotorEx", "motorEx", "ex"]; arrays and lists get an "s". */
function nameSuggestions(type: string): string[] {
  const ref = parseTypeRef(type);
  if (!ref) return [];
  const simple = ref.name.split('.').pop()!;
  const words = simple.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).filter(Boolean);
  const plural = ref.array > 0 || /^(List|ArrayList|Set|Collection)$/.test(simple);
  const elem = plural && ref.args[0] ? parseTypeRef(ref.args[0])?.name.split('.').pop() : null;
  const pick = elem ? elem.split(/(?<=[a-z0-9])(?=[A-Z])/) : words;
  const out: string[] = [];
  for (let i = 0; i < pick.length; i++) {
    const rest = pick.slice(i);
    const n = rest[0].toLowerCase() + rest.slice(1).join('');
    out.push(plural ? `${n}s` : n);
  }
  return [...new Set(out)].filter((n) => !KEYWORDS.includes(n));
}

// ---------------- the source ----------------

/**
 * The Java completion source. `getIndex` returns the current project index (or null while it builds); it is read on
 * every request, so the caller can swap the index without reconfiguring the editor.
 */
export function javaCompletionSource(getIndex: () => ProjectIndex | null, config: JavaCompletionOptions = {}): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const { state, pos } = context;
    const text = state.doc.toString();
    const tree = treeOf(state);
    if (inCommentOrString(tree, text, pos)) return null;
    const word = context.matchBefore(/[\w$]*/);
    const from = word ? word.from : pos;
    const lineStart = state.doc.lineAt(pos).from;
    const lineBefore = text.slice(lineStart, from);
    const path = config.getPath?.() ?? null;
    const validFor = /^[\w$]*$/;

    // import a.b.C
    const imp = /^\s*import\s+(?:static\s+)?([\w.]*)$/.exec(text.slice(lineStart, pos));
    if (imp) {
      const start = pos - imp[1].length;
      const seen = new Set<string>();
      const opts: Completion[] = [];
      for (const t of FTC_API) {
        const fq = apiImport(t);
        if (fq && !seen.has(fq)) {
          seen.add(fq);
          opts.push({ label: fq, type: 'class', info: t.doc });
        }
      }
      for (const c of getIndex()?.classes ?? []) {
        if (!c.outer && c.package && !seen.has(c.qualifiedName)) {
          seen.add(c.qualifiedName);
          opts.push({ label: c.qualifiedName, type: 'class' });
        }
      }
      return { from: start, options: opts, validFor: /^[\w.]*$/ };
    }

    const before = skipWsBack(text, from - 1);
    const env = new Env(text, tree, pos, getIndex(), path);

    // expr.member
    if (before >= 0 && text[before] === '.') {
      const segs = receiverChain(text, before);
      if (!segs) return null;
      const ref = resolveChain(env, segs);
      if (!ref) return null;
      const members = env.members(ref);
      if (!members.length) return null;
      return { from, options: members.map(memberCompletion), validFor };
    }

    // @Annotation
    if (before >= 0 && text[before] === '@' && before === from - 1) {
      const facts = importFacts(text, tree);
      const names: { label: string; fq: string | null; info: string }[] = [
        ...FTC_API.filter((t) => t.kind === 'annotation').map((t) => ({ label: t.name, fq: apiImport(t), info: t.doc })),
        { label: 'Override', fq: null, info: 'This method replaces one from the superclass.' },
        { label: 'SuppressWarnings', fq: null, info: 'Silences compiler warnings here.' },
        { label: 'Deprecated', fq: null, info: 'Marks this as outdated.' },
      ];
      return {
        from,
        options: names.map((n) => ({
          label: n.label, type: 'type', info: n.info,
          apply: n.fq && needsImport(facts, n.fq) ? insertWithImport(n.label, n.fq) : undefined,
        })),
        validFor,
      };
    }

    // @TeleOp(name = ..., group = ...)
    if (before >= 0 && (text[before] === '(' || text[before] === ',')) {
      const open = unmatchedOpen(text, before, Math.max(0, before - 2000));
      const ann = open >= 0 ? /@(\w+)\s*$/.exec(text.slice(Math.max(0, open - 100), open)) : null;
      const t = ann ? apiType(ann[1]) : undefined;
      if (t?.kind === 'annotation') {
        return {
          from,
          options: t.members.map((m) => snippetCompletion(m.returns === 'String' ? `${m.name} = "\${}"` : `${m.name} = \${}`, {
            label: m.name, type: 'property', detail: m.returns, info: m.doc, boost: 5,
          })),
          validFor,
        };
      }
    }

    // A declaration's name: "DcMotorEx |" suggests dcMotorEx, motorEx.
    const decl = /([A-Z][\w.]*(?:<[^;{}()=]*>)?(?:\[\])*)\s+$/.exec(lineBefore);
    if (decl) {
      const pre = lineBefore.slice(0, decl.index);
      const blocked = /[\w.@$]$/.test(pre) || /\b(new|class|interface|enum|instanceof|return|case|throw)\s*$/.test(pre)
        || /\b(extends|implements|throws)\b[^{;]*$/.test(pre);
      const names = blocked ? [] : nameSuggestions(decl[1]);
      if (names.length) return { from, options: names.map((n, i) => ({ label: n, type: 'variable', boost: -i })), validFor };
    }

    if (!word || (word.from === word.to && !context.explicit)) return null;

    const options: Completion[] = [];
    const seen = new Set<string>();
    const add = (c: Completion) => {
      if (seen.has(c.label)) return;
      seen.add(c.label);
      options.push(c);
    };
    for (const v of scopeVars(tree, text, pos)) add({ label: v.name, type: 'variable', detail: v.type || undefined, boost: 8 });
    for (let c: IndexedClass | null = env.current; c; c = env.outerOf(c)) {
      for (const m of c.members) {
        if (m.kind === 'field') add({ label: m.name, type: 'property', detail: m.type, boost: 6 });
        else if (m.kind === 'method') {
          add({ label: m.name, type: 'method', detail: `(${m.params.map((p) => `${p.type} ${p.name}`).join(', ')}): ${m.type}`, boost: 5, apply: insertCall(m.name, m.params.length > 0) });
        }
      }
    }
    if (env.current) {
      const inherited = env.inherited().filter((m) => !m.own && m.kind !== 'type' && !OBJECT_MEMBERS.some((o) => o.name === m.name));
      for (const m of inherited) add({ ...memberCompletion(m), boost: 4 });
    }
    for (const s of snippetCompletions(path)) add(s);
    for (const k of KEYWORDS) add({ label: k, type: 'keyword', boost: -1 });
    for (const t of typeCompletions(env)) add(t);
    return { from, options, validFor };
  };
}
