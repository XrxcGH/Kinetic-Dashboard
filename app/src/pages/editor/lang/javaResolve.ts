// Which type an expression has: the variables in scope, the types of the project and of the FTC dictionary, and the
// chain of calls and fields before the cursor (`hardwareMap.get(DcMotorEx.class, "x").getVelocity()`).
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, Tree } from '@lezer/common';
import { FTC_API, OBJECT_MEMBERS, apiImport, apiType } from './ftcApi.ts';
import type { ApiMember } from './apiTypes.ts';
import {
  baseTypeName, child, children, declType, indexFile, nodeText, type IndexedClass, type IndexedFile,
  type IndexedMember, type ProjectIndex,
} from './projectIndex.ts';
import { treeOf } from './javaTree.ts';

interface TypeRef {
  name: string;
  args: string[];
  array: number;
  /** Accessed through the type name (static members, enum constants, nested types). */
  static: boolean;
}

export interface MemberInfo {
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

export function parseTypeRef(type: string, isStatic = false): TypeRef | null {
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
export class Env {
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
export function scopeVars(tree: Tree, text: string, pos: number): VarInfo[] {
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

export function skipWsBack(text: string, i: number): number {
  while (i >= 0 && /\s/.test(text[i])) i--;
  return i;
}

/** Index of the unmatched "(" at or before position i, skipping literals; -1 if none. */
export function unmatchedOpen(text: string, i: number, limit: number): number {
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
export function receiverChain(text: string, dot: number): Segment[] | null {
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
export function resolveChain(env: Env, segs: Segment[]): TypeRef | null {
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
