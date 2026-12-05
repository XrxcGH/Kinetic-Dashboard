// Project index for the Code Editor: every class, interface, enum, and annotation type in the team's Java files, with
// their members, supertypes, and OpMode annotations, parsed with @lezer/java (the same grammar CodeMirror highlights
// with).  The completion source reads it for members of the team's own classes, the editor reads it for go-to-definition
// and OpMode names, and `outline` gives one document's class > member tree for the Outline panel and go-to-symbol.
//
// Also exports the small tree helpers the other language modules share (type text, line numbers, annotation reading).
// Pure: no CodeMirror view, no React, no I/O.

import { parser } from '@lezer/java';
import type { SyntaxNode, Tree } from '@lezer/common';
import { mapBack, moduleWordMask, moduleWordUnmasker, splitGenericClosers } from './javaGenerics.ts';

// ---------------- public types ----------------

export type ClassKind = 'class' | 'interface' | 'enum' | 'annotation';
export type MemberKind = 'method' | 'constructor' | 'field' | 'enumConstant';

export interface IndexedParam {
  name: string;
  type: string;
}

export interface IndexedAnnotation {
  /** Simple name: "TeleOp". */
  name: string;
  /** Element values; string literals unquoted ("name" -> "Drive"), anything else as source text. A single unnamed value
   *  is stored as "value". */
  args: Record<string, string>;
}

export interface IndexedMember {
  name: string;
  kind: MemberKind;
  /** Field type or method return type ("void"); the class name for constructors and enum constants. */
  type: string;
  params: IndexedParam[];
  modifiers: string[];
  annotations: IndexedAnnotation[];
  /** Declaration range (offsets into the file). */
  from: number;
  to: number;
  /** Range of the member's name. */
  nameFrom: number;
  nameTo: number;
  /** 1-based line of the name. */
  line: number;
}

export interface OpModeInfo {
  /** Utility: registered with @Utility (FTC SDK 12), listed with the Driver Station's utilities. */
  kind: 'TeleOp' | 'Autonomous' | 'Utility';
  /** Driver Station name: the annotation's name, or the class name when it has none. */
  name: string;
  group: string;
  preselectTeleOp?: string;
  disabled: boolean;
}

export interface IndexedClass {
  name: string;
  kind: ClassKind;
  path: string;
  package: string;
  /** "org.firstinspires.ftc.teamcode.Robot"; nested types are "pkg.Outer.Inner". */
  qualifiedName: string;
  /** Simple name of the enclosing type, for nested types. */
  outer: string | null;
  /** Superclass simple name without type arguments (interfaces: the first extended interface). */
  extends: string | null;
  implements: string[];
  typeParams: string[];
  modifiers: string[];
  annotations: IndexedAnnotation[];
  opMode: OpModeInfo | null;
  members: IndexedMember[];
  from: number;
  to: number;
  nameFrom: number;
  nameTo: number;
  line: number;
}

export interface IndexedFile {
  path: string;
  package: string;
  /** Imported names as written: "com.qualcomm.robotcore.hardware.DcMotor", "java.util.*", "static java.lang.Math.abs". */
  imports: string[];
  classes: IndexedClass[];
}

export interface ProjectIndex {
  files: IndexedFile[];
  /** Every type in every file (nested ones included). */
  classes: IndexedClass[];
  /** Types by simple name (several files may declare the same name). */
  byName: Record<string, IndexedClass[]>;
}

export interface DefinitionLocation {
  path: string;
  name: string;
  kind: ClassKind | MemberKind;
  /** The declaring type for members. */
  container: string | null;
  line: number;
  /** Range of the name. */
  from: number;
  to: number;
}

export interface OutlineItem {
  name: string;
  kind: ClassKind | MemberKind;
  /** Short signature: "setPower(double): void", "DcMotorEx", "extends LinearOpMode". */
  detail: string;
  from: number;
  to: number;
  nameFrom: number;
  line: number;
  children: OutlineItem[];
}

// ---------------- shared tree helpers ----------------

/** Node names that hold a type in declarations. */
export const TYPE_NODES = new Set(['TypeName', 'GenericType', 'ArrayType', 'PrimitiveType', 'ScopedTypeName', 'void']);

const TYPE_DECLS: Record<string, ClassKind> = {
  ClassDeclaration: 'class',
  InterfaceDeclaration: 'interface',
  EnumDeclaration: 'enum',
  AnnotationTypeDeclaration: 'annotation',
};

/** True for a class, interface, enum, or annotation type declaration node. */
export function isTypeDecl(name: string): boolean {
  return name in TYPE_DECLS;
}

/** Source text of a node with whitespace collapsed ("Map<String, Integer>"). */
export function nodeText(text: string, node: SyntaxNode): string {
  return text.slice(node.from, node.to).replace(/\s+/g, ' ').replace(/\s*([<>,\[\]])\s*/g, (_m, c) => (c === ',' ? ', ' : c)).trim();
}

/** The direct children of a node. */
export function children(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
}

/** The first direct child with one of these names. */
export function child(node: SyntaxNode, ...names: string[]): SyntaxNode | null {
  for (let c = node.firstChild; c; c = c.nextSibling) if (names.includes(c.name)) return c;
  return null;
}

/** The type node of a declaration (the first direct child that is a type). */
export function declType(node: SyntaxNode): SyntaxNode | null {
  for (let c = node.firstChild; c; c = c.nextSibling) if (TYPE_NODES.has(c.name)) return c;
  return null;
}

/** "List<DcMotorEx>" -> "List"; "DcMotor.RunMode[]" -> "DcMotor.RunMode". */
export function baseTypeName(type: string): string {
  return type.replace(/<.*$/s, '').replace(/\[\]|\.\.\./g, '').trim();
}

/** Precomputed line starts for fast offset -> 1-based line lookups. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

/** 1-based line number of an offset. */
export function lineOf(starts: number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** Unquotes a Java string literal ("\"Drive\"" -> "Drive"). */
export function unquote(lit: string): string {
  if (!/^".*"$/s.test(lit)) return lit;
  return lit.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_m, c: string) => {
    if (c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
    return ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '0': '\0' } as Record<string, string>)[c] ?? c;
  });
}

/** Annotations in a Modifiers node. */
export function readAnnotations(text: string, modifiers: SyntaxNode | null): IndexedAnnotation[] {
  const out: IndexedAnnotation[] = [];
  if (!modifiers) return out;
  for (const c of children(modifiers)) {
    if (c.name !== 'Annotation' && c.name !== 'MarkerAnnotation') continue;
    const id = child(c, 'Identifier', 'ScopedIdentifier', 'TypeName');
    const name = id ? text.slice(id.from, id.to).split('.').pop()!.trim() : '';
    const args: Record<string, string> = {};
    const list = child(c, 'AnnotationArgumentList');
    if (list) {
      for (const a of children(list)) {
        if (a.name === 'ElementValuePair') {
          const key = child(a, 'Identifier');
          const value = key?.nextSibling?.nextSibling; // Identifier, AssignOp, value
          if (key && value) args[text.slice(key.from, key.to)] = valueText(text, value);
        } else if (!['(', ')', ','].includes(a.name) && !a.type.isError) {
          args.value = valueText(text, a);
        }
      }
    }
    out.push({ name, args });
  }
  return out;
}

function valueText(text: string, node: SyntaxNode): string {
  const raw = text.slice(node.from, node.to).trim();
  // Fix: `name = "Left " + "Side"` used to be stored as its source text (quotes and all), so the OpMode list showed
  // that instead of the Driver Station name.  Literal-only concatenations are joined; anything else stays source text.
  return stringValue(text, node) ?? raw;
}

/** The value of a string literal or a "+" chain of string literals; null for anything else. */
function stringValue(text: string, node: SyntaxNode): string | null {
  if (node.name === 'StringLiteral') return unquote(text.slice(node.from, node.to).trim());
  if (node.name === 'ParenthesizedExpression') {
    const inner = children(node).find((c) => c.name !== '(' && c.name !== ')');
    return inner ? stringValue(text, inner) : null;
  }
  if (node.name !== 'BinaryExpression') return null;
  const [l, op, r, ...extra] = children(node);
  if (!l || !op || !r || extra.length || text.slice(op.from, op.to) !== '+') return null;
  const a = stringValue(text, l);
  const b = a === null ? null : stringValue(text, r);
  return a === null || b === null ? null : a + b;
}

/** Modifier keywords in a Modifiers node ("public", "static", ...). */
export function readModifiers(text: string, modifiers: SyntaxNode | null): string[] {
  if (!modifiers) return [];
  return children(modifiers)
    .filter((c) => c.name !== 'Annotation' && c.name !== 'MarkerAnnotation')
    .map((c) => text.slice(c.from, c.to));
}

/** Simple name of a supertype node ("GenericType B<T>" -> "B", "ScopedTypeName a.B" -> "a.B"). */
function superName(text: string, node: SyntaxNode | null): string | null {
  if (!node) return null;
  const t = node.name === 'GenericType' ? child(node, 'TypeName', 'ScopedTypeName') ?? node : node;
  return baseTypeName(nodeText(text, t));
}

/** Parameters of a FormalParameters node. */
export function readParams(text: string, params: SyntaxNode | null): IndexedParam[] {
  const out: IndexedParam[] = [];
  if (!params) return out;
  for (const p of children(params)) {
    if (p.name === 'FormalParameter') {
      const t = declType(p);
      const d = child(p, 'Definition');
      if (t && d) out.push({ type: nodeText(text, t), name: text.slice(d.from, d.to) });
    } else if (p.name === 'SpreadParameter') {
      const t = declType(p);
      const d = child(p, 'VariableDeclarator') ? child(child(p, 'VariableDeclarator')!, 'Definition') : child(p, 'Definition');
      if (t && d) out.push({ type: `${nodeText(text, t)}...`, name: text.slice(d.from, d.to) });
    }
  }
  return out;
}

/** OpMode facts from a class's annotations. */
export function opModeOf(className: string, annotations: IndexedAnnotation[]): OpModeInfo | null {
  const a = annotations.find((x) => x.name === 'TeleOp' || x.name === 'Autonomous' || x.name === 'Utility');
  if (!a) return null;
  return {
    kind: a.name as OpModeInfo['kind'],
    name: a.args.name ?? className,
    group: a.args.group ?? '',
    ...(a.args.preselectTeleOp !== undefined ? { preselectTeleOp: a.args.preselectTeleOp } : {}),
    disabled: annotations.some((x) => x.name === 'Disabled'),
  };
}

// ---------------- file indexing ----------------

/** Every string in an indexed file (but its path) with the module words moduleWordMask masked written back. */
function unmaskDeep<T>(v: T, unmask: (s: string) => string): T {
  if (typeof v === 'string') return unmask(v) as T;
  if (Array.isArray(v)) return v.map((x) => unmaskDeep(x, unmask)) as T;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) if (k !== 'path') o[k] = unmaskDeep(o[k], unmask);
  }
  return v;
}

/** Indexes one file. Pass the tree when you already have it (the editor's own parse); otherwise the text is parsed. */
export function indexFile(path: string, source: string, tree?: Tree): IndexedFile {
  // Parsed here: nested generics' closing >> split first (javaGenerics.ts), or the members after such a declaration
  // can be lost to the parser's error recovery.  Only spaces are added, so lines stay the same, and nodeText drops
  // the spaces from type text.  A module word used as a name (`Pose2 to`) is masked first for the same reason, and the
  // names read are written back below (only the spellings this file's mask wrote, so a name really spelled `t$`
  // stays).  A tree passed in is read against the text as it is (a same-length masked parse, as javaComplete's, works).
  const mask = tree ? null : moduleWordMask(source);
  const masked = mask ? mask.text : source;
  const split = tree ? null : splitGenericClosers(masked);
  const text = split ? split.text : masked;
  const t = tree ?? parser.parse(text);
  const starts = lineStarts(text);
  const top = t.topNode;
  let pkg = '';
  const imports: string[] = [];
  for (const c of children(top)) {
    if (c.name === 'PackageDeclaration') {
      const id = child(c, 'ScopedIdentifier', 'Identifier');
      if (id) pkg = text.slice(id.from, id.to).replace(/\s+/g, '');
    } else if (c.name === 'ImportDeclaration') {
      const body = text.slice(c.from, c.to).replace(/^import\s+/, '').replace(/;\s*$/, '').replace(/\s+/g, ' ');
      imports.push(body.replace(/\s*\.\s*/g, '.'));
    }
  }
  const classes: IndexedClass[] = [];
  const visit = (node: SyntaxNode, outer: IndexedClass | null) => {
    for (const c of children(node)) {
      if (isTypeDecl(c.name)) {
        const cls = readClass(path, pkg, text, starts, c, outer);
        if (cls) {
          classes.push(cls);
          const body = child(c, 'ClassBody', 'InterfaceBody', 'EnumBody', 'AnnotationTypeBody');
          if (body) {
            visit(body, cls);
            const extra = child(body, 'EnumBodyDeclarations');
            if (extra) visit(extra, cls);
          }
        }
      }
    }
  };
  visit(top, null);
  // Offsets back into the original text (line numbers need nothing).
  if (split?.spaces.length) {
    const back = <R extends { from: number; to: number; nameFrom: number; nameTo: number }>(r: R) => {
      r.from = mapBack(r.from, split.spaces);
      r.to = mapBack(r.to, split.spaces);
      r.nameFrom = mapBack(r.nameFrom, split.spaces);
      r.nameTo = mapBack(r.nameTo, split.spaces);
    };
    for (const c of classes) {
      back(c);
      c.members.forEach(back);
    }
  }
  const file = { path, package: pkg, imports, classes };
  return mask && masked !== source ? unmaskDeep(file, moduleWordUnmasker(mask.spellings)) : file;
}

function readClass(
  path: string, pkg: string, text: string, starts: number[], node: SyntaxNode, outer: IndexedClass | null,
): IndexedClass | null {
  const def = child(node, 'Definition', 'Identifier');
  if (!def) return null;
  const name = text.slice(def.from, def.to);
  const mods = child(node, 'Modifiers');
  const annotations = readAnnotations(text, mods);
  let ext: string | null = null;
  const impl: string[] = [];
  const sup = child(node, 'Superclass');
  if (sup) ext = superName(text, declType(sup));
  const ifaces = child(node, 'SuperInterfaces', 'ExtendsInterfaces');
  if (ifaces) {
    const list = child(ifaces, 'InterfaceTypeList') ?? ifaces;
    for (const t of children(list)) if (TYPE_NODES.has(t.name)) impl.push(superName(text, t)!);
    if (node.name === 'InterfaceDeclaration' && ifaces.name === 'ExtendsInterfaces' && impl.length) ext = impl.shift()!;
  }
  const typeParams: string[] = [];
  const tps = child(node, 'TypeParameters');
  if (tps) for (const tp of children(tps)) if (tp.name === 'TypeParameter') {
    const d = child(tp, 'Definition', 'Identifier');
    if (d) typeParams.push(text.slice(d.from, d.to));
  }
  const cls: IndexedClass = {
    name,
    kind: TYPE_DECLS[node.name],
    path,
    package: pkg,
    qualifiedName: [pkg, outer ? outer.qualifiedName.slice(pkg ? pkg.length + 1 : 0) : '', name].filter(Boolean).join('.'),
    outer: outer ? outer.name : null,
    extends: ext,
    implements: impl,
    typeParams,
    modifiers: readModifiers(text, mods),
    annotations,
    opMode: opModeOf(name, annotations),
    members: [],
    from: node.from,
    to: node.to,
    nameFrom: def.from,
    nameTo: def.to,
    line: lineOf(starts, def.from),
  };
  const body = child(node, 'ClassBody', 'InterfaceBody', 'EnumBody', 'AnnotationTypeBody');
  if (body) {
    readMembers(cls, text, starts, body);
    const extra = child(body, 'EnumBodyDeclarations');
    if (extra) readMembers(cls, text, starts, extra);
  }
  return cls;
}

function readMembers(cls: IndexedClass, text: string, starts: number[], body: SyntaxNode): void {
  for (const c of children(body)) {
    const mods = child(c, 'Modifiers');
    const base = { modifiers: readModifiers(text, mods), annotations: readAnnotations(text, mods), from: c.from, to: c.to };
    if (c.name === 'FieldDeclaration' || c.name === 'ConstantDeclaration') {
      const t = declType(c);
      const type = t ? nodeText(text, t) : '';
      for (const v of children(c)) {
        if (v.name !== 'VariableDeclarator') continue;
        const d = child(v, 'Definition');
        if (!d) continue;
        const dims = child(v, 'Dimension') ? '[]' : '';
        cls.members.push({
          ...base, name: text.slice(d.from, d.to), kind: 'field', type: type + dims, params: [],
          nameFrom: d.from, nameTo: d.to, line: lineOf(starts, d.from),
        });
      }
    } else if (c.name === 'MethodDeclaration' || c.name === 'AnnotationTypeElementDeclaration') {
      const d = child(c, 'Definition', 'Identifier');
      if (!d) continue;
      const t = declType(c);
      cls.members.push({
        ...base, name: text.slice(d.from, d.to), kind: 'method', type: t ? nodeText(text, t) : 'void',
        params: readParams(text, child(c, 'FormalParameters')), nameFrom: d.from, nameTo: d.to, line: lineOf(starts, d.from),
      });
    } else if (c.name === 'ConstructorDeclaration') {
      const d = child(c, 'Definition', 'Identifier');
      if (!d) continue;
      cls.members.push({
        ...base, name: text.slice(d.from, d.to), kind: 'constructor', type: cls.name,
        params: readParams(text, child(c, 'FormalParameters')), nameFrom: d.from, nameTo: d.to, line: lineOf(starts, d.from),
      });
    } else if (c.name === 'EnumConstant') {
      const d = child(c, 'Definition', 'Identifier');
      if (!d) continue;
      cls.members.push({
        ...base, name: text.slice(d.from, d.to), kind: 'enumConstant', type: cls.name, params: [],
        nameFrom: d.from, nameTo: d.to, line: lineOf(starts, d.from),
      });
    }
  }
}

// ---------------- project index ----------------

function assemble(files: IndexedFile[]): ProjectIndex {
  const classes = files.flatMap((f) => f.classes);
  const byName: Record<string, IndexedClass[]> = {};
  for (const c of classes) (byName[c.name] ??= []).push(c);
  return { files, classes, byName };
}

/** Indexes every Java file (others are skipped). Files that do not parse cleanly still index what the parser recovered. */
export function buildProjectIndex(files: { path: string; text: string }[]): ProjectIndex {
  return assemble(files.filter((f) => /\.java$/i.test(f.path)).map((f) => indexFile(f.path, f.text)));
}

/** A new index with one file replaced (or added); text null removes it. */
export function updateProjectIndex(index: ProjectIndex, path: string, text: string | null, tree?: Tree): ProjectIndex {
  const files = index.files.filter((f) => f.path !== path);
  if (text !== null && /\.java$/i.test(path)) files.push(indexFile(path, text, tree));
  return assemble(files);
}

/** Every OpMode in the project, with its Driver Station name. */
export function opModes(index: ProjectIndex): { cls: IndexedClass; opMode: OpModeInfo }[] {
  return index.classes.filter((c) => c.opMode).map((c) => ({ cls: c, opMode: c.opMode! }));
}

/** "LinearOpMode" or "OpMode" when the class extends one (directly or through the team's own base classes). */
export function opModeBase(index: ProjectIndex | null, cls: { extends: string | null }): 'LinearOpMode' | 'OpMode' | null {
  let ext = cls.extends;
  const seen = new Set<string>();
  while (ext && !seen.has(ext)) {
    const simple = ext.split('.').pop()!;
    if (simple === 'LinearOpMode' || simple === 'OpMode') return simple;
    seen.add(ext);
    ext = index?.byName[simple]?.[0]?.extends ?? null;
  }
  return null;
}

/**
 * Where `name` is declared: types with that name first, then members, each sorted so the file `fromPath` comes first.
 * `inClass` limits members to one declaring type (for `robot.drive` once the receiver type is known).
 */
export function findDefinition(index: ProjectIndex, name: string, fromPath?: string, inClass?: string): DefinitionLocation[] {
  const types: DefinitionLocation[] = [];
  const members: DefinitionLocation[] = [];
  for (const c of index.classes) {
    if (c.name === name && !inClass) {
      types.push({ path: c.path, name, kind: c.kind, container: c.outer, line: c.line, from: c.nameFrom, to: c.nameTo });
    }
    if (inClass && c.name !== inClass) continue;
    for (const m of c.members) {
      if (m.name === name && m.kind !== 'constructor') {
        members.push({ path: c.path, name, kind: m.kind, container: c.name, line: m.line, from: m.nameFrom, to: m.nameTo });
      }
    }
  }
  const local = (a: DefinitionLocation, b: DefinitionLocation) =>
    (a.path === fromPath ? 0 : 1) - (b.path === fromPath ? 0 : 1) || a.path.localeCompare(b.path) || a.from - b.from;
  return [...types.sort(local), ...members.sort(local)];
}

// ---------------- outline ----------------

function memberDetail(m: IndexedMember): string {
  if (m.kind === 'field') return m.type;
  if (m.kind === 'enumConstant') return '';
  const params = `(${m.params.map((p) => p.type).join(', ')})`;
  return m.kind === 'constructor' ? params : `${params}: ${m.type}`;
}

/** One document's types and members as a tree (types > members and nested types), in source order. */
export function outline(text: string, tree?: Tree): OutlineItem[] {
  const file = indexFile('', text, tree);
  const items = new Map<IndexedClass, OutlineItem>();
  const roots: OutlineItem[] = [];
  for (const c of file.classes) {
    const detail = c.opMode ? `@${c.opMode.kind} "${c.opMode.name}"` : c.extends ? `extends ${c.extends}` : '';
    const item: OutlineItem = {
      name: c.name, kind: c.kind, detail, from: c.from, to: c.to, nameFrom: c.nameFrom, line: c.line,
      children: c.members.map((m) => ({
        name: m.name, kind: m.kind, detail: memberDetail(m), from: m.from, to: m.to, nameFrom: m.nameFrom, line: m.line,
        children: [],
      })),
    };
    items.set(c, item);
    const parent = c.outer ? [...items.entries()].reverse().find(([k]) => k.name === c.outer && k.from <= c.from && k.to >= c.to) : undefined;
    if (parent) {
      parent[1].children.push(item);
      parent[1].children.sort((a, b) => a.from - b.from);
    } else roots.push(item);
  }
  return roots;
}
