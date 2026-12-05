// Live lint for the Code Editor's Java files: syntax errors from the @lezer/java tree plus a handful of FTC-specific
// checks (OpModes that will not show on the Driver Station, hardware lookups and sleeps in loops, loops the stop button
// cannot end, telemetry that is never shown, string == comparisons, empty catch blocks, and unused imports).
//
// Runs on every keystroke (debounced), so it parses once, walks the tree once for the file-wide checks, and only
// revisits the bodies of OpMode classes.  Pure: no CodeMirror view, no React, no I/O.  Never throws.

import { parser } from '@lezer/java';
import type { SyntaxNode, Tree } from '@lezer/common';
import { child, children, readAnnotations, readModifiers } from './projectIndex.ts';
import { mapBack, maskTextBlockEscapes, moduleWordMask, moduleWordUnmasker, splitGenericClosers } from './javaGenerics.ts';

export interface LintFinding {
  from: number;
  to: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  source: string;
}

// ---------------- messages and sources ----------------

const MSG = {
  syntax: 'Syntax error',
  semicolon: "Syntax error: expected ';'",
  brace: "Syntax error: missing '}'",
  noAnnotation: 'This OpMode will not show on the Driver Station: add @TeleOp or @Autonomous.',
  duplicateName: (name: string) => `Another OpMode in this file is also named "${name}": give each OpMode a unique name.`,
  hardwareInLoop: 'Look up hardware once in init, not every loop.',
  sleepInLoop: 'Sleeping in loop() freezes the robot: use a timer (ElapsedTime) instead.',
  stringCompare: 'Compare strings with .equals(), not ==.',
  emptyCatch: 'Empty catch: the error is hidden. At least report it with telemetry.',
  stopButton: 'The stop button cannot end this loop: add opModeIsActive() to its condition.',
  telemetry: 'Telemetry is added but never shown: call telemetry.update() in this loop.',
  unusedImport: 'Unused import.',
} as const;

const SRC = {
  syntax: 'kinetic: syntax',
  opMode: 'kinetic: opmode',
  hardware: 'kinetic: hardware lookup',
  sleep: 'kinetic: sleep in loop',
  strings: 'kinetic: string compare',
  emptyCatch: 'kinetic: empty catch',
  stopButton: 'kinetic: stop button',
  telemetry: 'kinetic: telemetry',
  unusedImport: 'kinetic: unused import',
} as const;

/** Cap on syntax findings, so pasting garbage does not flood the Problems panel. */
const MAX_SYNTAX = 100;

/** Statement-like nodes that end with a semicolon. */
const SEMI_PARENTS = new Set([
  'ExpressionStatement', 'LocalVariableDeclaration', 'FieldDeclaration', 'ConstantDeclaration', 'ReturnStatement',
  'BreakStatement', 'ContinueStatement', 'ThrowStatement', 'DoStatement', 'AssertStatement', 'YieldStatement',
  'ImportDeclaration', 'PackageDeclaration', 'AnnotationTypeElementDeclaration',
]);

const LOOPS = new Set(['WhileStatement', 'DoStatement', 'ForStatement', 'EnhancedForStatement']);
const WHILE_LOOPS = new Set(['WhileStatement', 'DoStatement']);
const COMMENTS = new Set(['LineComment', 'BlockComment']);

// ---------------- entry point ----------------

/** Lints one Java file. Findings are sorted by position; an internal failure yields an empty list. */
export function lintJava(text: string): LintFinding[] {
  try {
    // Nested generics' closing >> / >>> parse as a shift without this (javaGenerics.ts): lint the split text and map
    // the findings back.  An escaped """ in a text block, and a module word used as a name (`Pose2 to`), are masked first
    // (same length; parser bugs, javaGenerics.ts).  Names compared with comments are written back with `unmask`.
    const mask = moduleWordMask(maskTextBlockEscapes(text));
    const masked = mask.text;
    const unmask = moduleWordUnmasker(mask.spellings);
    let split = splitGenericClosers(masked);
    if (!split.spaces.length) return lint(masked, undefined, unmask);
    // The split can be wrong: `g(a < b, c < d, e >> f)` is two comparisons and a shift, which the scanner cannot tell
    // from a type by syntax alone.  The split text is linted only when the text as written has errors and the split
    // has fewer.
    const rawTree = parser.parse(masked);
    const rawErrors = countErrors(rawTree);
    if (rawErrors === 0) return lint(masked, rawTree, unmask);
    let splitTree = parser.parse(split.text);
    let splitErrors = countErrors(splitTree);
    // Both have errors (a real nested generic and such a call in one file): each split list on a line with an error
    // in the split text is tried as written, and stays that way when that removes errors.  First all of them in one
    // parse (a real generic's line has no error in the split text, so any number of such calls are put back at once),
    // then one at a time, at most a few parses.
    if (splitErrors > 0) {
      const leave = new Set<number>();
      const bulk = split.groups.filter((g) => errorOnLines(splitTree, split.spaces, masked, g)).map((g) => g.from);
      if (bulk.length > 1) {
        const trial = splitGenericClosers(masked, new Set(bulk));
        const trialTree = parser.parse(trial.text);
        const n = countErrors(trialTree);
        if (n < splitErrors) {
          for (const b of bulk) leave.add(b);
          split = trial;
          splitTree = trialTree;
          splitErrors = n;
        }
      }
      let tries = 0;
      for (const g of split.groups) {
        if (tries >= 8 || splitErrors === 0) break;
        if (leave.has(g.from) || !errorOnLines(splitTree, split.spaces, masked, g)) continue;
        tries++;
        const trial = splitGenericClosers(masked, new Set([...leave, g.from]));
        const trialTree = parser.parse(trial.text);
        const n = countErrors(trialTree);
        if (n < splitErrors) {
          leave.add(g.from);
          split = trial;
          splitTree = trialTree;
          splitErrors = n;
        }
      }
    }
    if (rawErrors < splitErrors) return lint(masked, rawTree, unmask);
    if (!split.spaces.length) return lint(masked, undefined, unmask);
    const found = lint(split.text, splitTree, unmask);
    const len = text.length;
    return found.map((f) => {
      const from = Math.min(mapBack(f.from, split.spaces), Math.max(0, len - 1));
      const to = Math.min(Math.max(mapBack(f.to, split.spaces), from + 1), len);
      return { ...f, from, to };
    });
  } catch {
    return [];
  }
}

/** True when the split text's tree has an error on a line of the list `g` (positions in the original text). */
function errorOnLines(tree: Tree, spaces: number[], text: string, g: { from: number; to: number }): boolean {
  const start = text.lastIndexOf('\n', g.from - 1) + 1;
  const nl = text.indexOf('\n', g.to);
  const end = nl < 0 ? text.length : nl;
  let hit = false;
  tree.iterate({
    enter(node) {
      if (hit) return false;
      if (node.type.isError) {
        const at = mapBack(node.from, spaces);
        if (at >= start && at <= end) hit = true;
      }
    },
  });
  return hit;
}

function countErrors(tree: Tree): number {
  let n = 0;
  tree.iterate({
    enter(node) {
      if (node.type.isError) n++;
    },
  });
  return n;
}

/** `unmask` writes back the module words lintJava masked in a name (comments are never masked). */
function lint(text: string, parsed?: Tree, unmask: (s: string) => string = (s) => s): LintFinding[] {
  if (typeof text !== 'string' || text.length === 0) return [];
  const tree = parsed ?? parser.parse(text);
  const out: LintFinding[] = [];

  const errors: SyntaxNode[] = [];
  const classes: SyntaxNode[] = [];
  const comments: string[] = [];
  const imports: { name: string; from: number; to: number }[] = [];
  const importNames = new Set<string>();
  const used = new Set<string>();
  let open = 0;
  let close = 0;
  let skipTo = 0;

  tree.iterate({
    enter(n) {
      if (n.type.isError) {
        errors.push(n.node);
        return;
      }
      switch (n.name) {
        case '{':
          open++;
          return;
        case '}':
          close++;
          return;
        case 'Identifier':
        case 'TypeName':
          // Names inside import and package declarations are not uses.
          if (importNames.size && n.from >= skipTo) {
            const word = text.slice(n.from, n.to);
            if (importNames.has(word)) used.add(word);
          }
          return;
        case 'ImportDeclaration':
          readImport(text, n.node, imports, importNames);
          skipTo = n.to;
          return;
        case 'PackageDeclaration':
          skipTo = n.to;
          return;
        case 'LineComment':
        case 'BlockComment':
          comments.push(text.slice(n.from, n.to));
          return;
        case 'BinaryExpression':
          checkStringCompare(text, n.node, out);
          return;
        case 'CatchClause':
          checkEmptyCatch(n.node, out);
          return;
        case 'ClassDeclaration':
          classes.push(n.node);
          return;
      }
      return;
    },
  });

  out.push(...syntaxFindings(text, errors, open > close));
  checkOpModes(text, classes, out);
  checkUnusedImports(imports, used, comments, out, unmask);

  const len = text.length;
  const clean: LintFinding[] = [];
  for (const f of out) {
    let from = Math.max(0, Math.min(f.from, len));
    let to = Math.max(from, Math.min(f.to, len));
    if (to === from) {
      if (from >= len) from = len - 1;
      to = from + 1;
    }
    clean.push({ ...f, from, to });
  }
  return clean.sort((a, b) => a.from - b.from || a.to - b.to);
}

// ---------------- syntax errors ----------------

function syntaxFindings(text: string, errors: SyntaxNode[], unbalanced: boolean): LintFinding[] {
  if (!errors.length) return [];
  const end = text.trimEnd().length;
  const found: LintFinding[] = [];
  // tree.iterate visits in document order; skip errors nested inside one already taken.
  let lastTo = -1;
  let lastFrom = -1;
  for (const e of errors) {
    if (e.from >= lastFrom && e.to <= lastTo && e.to > e.from && lastTo > lastFrom) continue;
    lastFrom = e.from;
    lastTo = e.to;
    const f = classifyError(text, e, end, unbalanced);
    const prev = found[found.length - 1];
    if (prev && sameMistake(text, prev, f)) {
      // Keep one finding per mistake; a specific message wins over the generic one.
      if (prev.message === MSG.syntax && f.message !== MSG.syntax) found[found.length - 1] = f;
      continue;
    }
    found.push(f);
    if (found.length >= MAX_SYNTAX) break;
  }
  return found;
}

function classifyError(text: string, e: SyntaxNode, end: number, unbalanced: boolean): LintFinding {
  const make = (from: number, to: number, message: string): LintFinding => ({ from, to, severity: 'error', message, source: SRC.syntax });
  // Unclosed braces: the parser gives up at the end of the file.
  if (unbalanced && e.from >= end && end > 0) return make(end - 1, end, MSG.brace);
  // A statement or declaration that ends without its semicolon.
  const parent = e.parent;
  if (parent && SEMI_PARENTS.has(parent.name) && e.to === e.from && !child(parent, ';') && isLastChild(e)) {
    const leaf = lastLeaf(e.prevSibling);
    if (leaf) {
      const from = leaf.to - leaf.from > 40 ? leaf.to - 1 : leaf.from;
      return make(from, leaf.to, MSG.semicolon);
    }
  }
  if (e.to > e.from) {
    const lineEnd = indexOrEnd(text, '\n', e.from);
    return make(e.from, Math.min(e.to, lineEnd, e.from + 40), MSG.syntax);
  }
  return make(...tokenAt(text, e.from), MSG.syntax);
}

/** True when nothing but comments follows the node inside its parent. */
function isLastChild(node: SyntaxNode): boolean {
  for (let s = node.nextSibling; s; s = s.nextSibling) if (!COMMENTS.has(s.name)) return false;
  return true;
}

/** The last real token of a node (skipping comments and error nodes). */
function lastLeaf(node: SyntaxNode | null): SyntaxNode | null {
  const skip = (x: SyntaxNode) => COMMENTS.has(x.name) || x.type.isError || x.to === x.from;
  let n: SyntaxNode | null = node;
  while (n && skip(n)) n = n.prevSibling;
  if (!n) return null;
  for (;;) {
    let c: SyntaxNode | null = n.lastChild;
    while (c && skip(c)) c = c.prevSibling;
    if (!c) return n;
    n = c;
  }
}

/** A small, non-empty range for a zero-width error: the word at the position, or the last character before it. */
function tokenAt(text: string, pos: number): [number, number] {
  if (pos < text.length && !/\s/.test(text[pos])) {
    let to = pos + 1;
    if (/[\w$]/.test(text[pos])) while (to < text.length && to - pos < 40 && /[\w$]/.test(text[to])) to++;
    return [pos, to];
  }
  let p = Math.min(pos, text.length) - 1;
  while (p > 0 && /\s/.test(text[p])) p--;
  p = Math.max(p, 0);
  return [p, p + 1];
}

function indexOrEnd(text: string, ch: string, from: number): number {
  const i = text.indexOf(ch, from);
  return i < 0 ? text.length : i;
}

/** Two error findings belong to one mistake when they share a line or only whitespace separates them. */
function sameMistake(text: string, a: LintFinding, b: LintFinding): boolean {
  if (b.from <= a.to) return true;
  const between = text.slice(a.to, b.from);
  return !between.includes('\n') || between.trim() === '';
}

// ---------------- file-wide checks ----------------

function readImport(text: string, node: SyntaxNode, imports: { name: string; from: number; to: number }[], names: Set<string>) {
  if (child(node, 'static')) return;
  if (hasErrorNode(node)) return;
  const id = child(node, 'ScopedIdentifier', 'Identifier');
  if (!id) return;
  // Wildcard imports ("import a.b.*;") have an asterisk after the identifier.
  for (let s = id.nextSibling; s; s = s.nextSibling) if (s.name === 'Asterisk' || text.slice(s.from, s.to) === '*') return;
  const path = text.slice(id.from, id.to).replace(/\s+/g, '');
  const name = path.split('.').pop() ?? '';
  if (!name) return;
  imports.push({ name, from: id.from, to: id.to });
  names.add(name);
}

function hasErrorNode(node: SyntaxNode): boolean {
  for (let c = node.firstChild; c; c = c.nextSibling) if (c.type.isError || hasErrorNode(c)) return true;
  return false;
}

function checkUnusedImports(
  imports: { name: string; from: number; to: number }[], used: Set<string>, comments: string[], out: LintFinding[],
  unmask: (s: string) => string,
) {
  const unused = imports.filter((i) => !used.has(i.name));
  if (!unused.length) return;
  // Javadoc references ({@link Foo}, @see Foo) count as uses, as they do in IDEs.  Comments are never masked, so the
  // name is compared as written (`with`, not the masked `wit$`).
  const docs = comments.filter((c) => c.includes('@link') || c.includes('@see') || c.includes('@throws')).join('\n');
  for (const i of unused) {
    const name = unmask(i.name);
    if (docs && new RegExp(`(^|[^\\w$])${name.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(docs)) continue;
    out.push({ from: i.from, to: i.to, severity: 'info', message: MSG.unusedImport, source: SRC.unusedImport });
  }
}

function checkStringCompare(text: string, node: SyntaxNode, out: LintFinding[]) {
  const op = child(node, 'CompareOp');
  if (!op) return;
  const sym = text.slice(op.from, op.to);
  if (sym !== '==' && sym !== '!=') return;
  const left = op.prevSibling;
  const right = op.nextSibling;
  const isString = (n: SyntaxNode | null) => !!n && (n.name === 'StringLiteral' || n.name === 'TextBlock');
  if (isString(left) || isString(right)) {
    out.push({ from: op.from, to: op.to, severity: 'warning', message: MSG.stringCompare, source: SRC.strings });
  }
}

function checkEmptyCatch(node: SyntaxNode, out: LintFinding[]) {
  const block = child(node, 'Block');
  if (!block) return;
  for (const c of children(block)) if (c.name !== '{' && c.name !== '}') return; // statements or a comment
  if (!child(block, '}')) return; // still being typed
  const kw = child(node, 'catch');
  out.push({
    from: kw ? kw.from : node.from, to: kw ? kw.to : node.from + 5,
    severity: 'warning', message: MSG.emptyCatch, source: SRC.emptyCatch,
  });
}

// ---------------- OpMode checks ----------------

interface Call {
  node: SyntaxNode;
  recv: string;
  name: string;
  /** End of the method name: findings underline "receiver.name". */
  nameTo: number;
}

/** The receiver (whitespace removed, "" when there is none) and name of a method invocation. */
function callOf(text: string, node: SyntaxNode): Call | null {
  const mn = child(node, 'MethodName');
  if (!mn) return null;
  const dot = mn.prevSibling;
  const recv = dot && dot.name === '.' ? text.slice(node.from, dot.from).replace(/\s+/g, '') : '';
  return { node, recv, name: text.slice(mn.from, mn.to).trim(), nameTo: mn.to };
}

const isHardwareLookup = (c: Call) => c.name === 'get' && /^(this\.)?hardwareMap(\.[\w$]+)?$/.test(c.recv);
const isSleep = (c: Call) => c.name === 'sleep' && (c.recv === '' || c.recv === 'this' || c.recv === 'Thread' || c.recv === 'SystemClock');
const isOwn = (c: Call) => c.recv === '' || c.recv === 'this';
const isStopCheck = (c: Call) => (c.name === 'opModeIsActive' || c.name === 'isStopRequested') && isOwn(c);
const isTelemetry = (c: Call) => /^(this\.)?telemetry$/.test(c.recv);
const isTelemetryAdd = (c: Call) => (c.name === 'addData' || c.name === 'addLine') && isTelemetry(c);
const isTelemetryUpdate = (c: Call) => c.name === 'update' && isTelemetry(c);
/** True when the call's only argument is the OpMode's telemetry. */
const passesTelemetry = (text: string, c: Call) => {
  const a = child(c.node, 'ArgumentList');
  return !!a && /^(this\.)?telemetry$/.test(text.slice(a.from + 1, a.to - 1).replace(/\s+/g, ''));
};
/**
 * Shows the telemetry: telemetry.update(), the SDK's own updateTelemetry(telemetry), or an update(telemetry) that
 * pushes it (Panels' telemetryM.update(telemetry), common in Pedro Pathing code).
 */
const showsTelemetry = (text: string, c: Call) =>
  isTelemetryUpdate(c) || ((c.name === 'update' || (c.name === 'updateTelemetry' && isOwn(c))) && passesTelemetry(text, c));

/**
 * Visits every method invocation under a node (not inside nested class bodies), with the loops that enclose it.
 * `loops` is shared and mutated; copy it to keep it.
 */
function forEachCall(text: string, root: SyntaxNode, visit: (call: Call, loops: SyntaxNode[]) => void, loops: SyntaxNode[] = []) {
  for (let c = root.firstChild; c; c = c.nextSibling) {
    if (c.name === 'ClassBody') continue;
    const isLoop = LOOPS.has(c.name);
    if (isLoop) loops.push(c);
    if (c.name === 'MethodInvocation') {
      const call = callOf(text, c);
      if (call) visit(call, loops);
    }
    if (c.firstChild) forEachCall(text, c, visit, loops);
    if (isLoop) loops.pop();
  }
}

function hasStopCheck(text: string, node: SyntaxNode | null): boolean {
  if (!node) return false;
  let found = false;
  forEachCall(text, node, (c) => { if (!found && isStopCheck(c)) found = true; });
  return found;
}

function superSimpleName(text: string, cls: SyntaxNode): string | null {
  const sup = child(cls, 'Superclass');
  if (!sup) return null;
  let t = child(sup, 'TypeName', 'ScopedTypeName', 'GenericType');
  if (t && t.name === 'GenericType') t = child(t, 'TypeName', 'ScopedTypeName');
  if (!t) return null;
  return text.slice(t.from, t.to).replace(/\s+/g, '').split('.').pop() ?? null;
}

function methodsOf(text: string, cls: SyntaxNode): { name: string; body: SyntaxNode }[] {
  const body = child(cls, 'ClassBody');
  if (!body) return [];
  const out: { name: string; body: SyntaxNode }[] = [];
  for (const m of children(body)) {
    if (m.name !== 'MethodDeclaration') continue;
    const def = child(m, 'Definition');
    const block = child(m, 'Block');
    if (def && block) out.push({ name: text.slice(def.from, def.to), body: block });
  }
  return out;
}

function warn(out: LintFinding[], from: number, to: number, message: string, source: string) {
  out.push({ from, to, severity: 'warning', message, source });
}

function checkOpModes(text: string, classes: SyntaxNode[], out: LintFinding[]) {
  const seenNames = new Map<string, number>();
  for (const cls of classes) {
    const def = child(cls, 'Definition');
    const className = def ? text.slice(def.from, def.to) : '';
    const modifiers = child(cls, 'Modifiers');
    const anns = readAnnotations(text, modifiers);
    const annNodes = modifiers ? children(modifiers).filter((c) => c.name === 'Annotation' || c.name === 'MarkerAnnotation') : [];

    // Duplicate OpMode names (disabled OpModes are not registered, so they cannot clash).
    const disabled = anns.some((a) => a.name === 'Disabled');
    // @Utility (FTC SDK 12) registers an OpMode too, in the Driver Station's utilities list.
    const opIdx = anns.findIndex((a) => a.name === 'TeleOp' || a.name === 'Autonomous' || a.name === 'Utility');
    if (opIdx >= 0 && !disabled) {
      const name = anns[opIdx].args.name ?? className;
      if (seenNames.has(name)) {
        const [from, to] = annotationNameRange(text, annNodes[opIdx]);
        warn(out, from, to, MSG.duplicateName(name), SRC.opMode);
      } else {
        seenNames.set(name, cls.from);
      }
    }

    const base = superSimpleName(text, cls);
    if (base !== 'LinearOpMode' && base !== 'OpMode') continue;

    if (opIdx < 0 && !disabled && !readModifiers(text, modifiers).includes('abstract') && def) {
      warn(out, def.from, def.to, MSG.noAnnotation, SRC.opMode);
    }

    const methods = methodsOf(text, cls);
    if (base === 'OpMode') checkIterative(text, methods, out);
    else checkLinear(text, methods, showingMethods(text, methods), out);
  }
}

/** The range of an OpMode annotation's name value, or of the annotation's name when it has none. */
function annotationNameRange(text: string, ann: SyntaxNode | undefined): [number, number] {
  if (!ann) return [0, 1];
  const list = child(ann, 'AnnotationArgumentList');
  if (list) {
    for (const p of children(list)) {
      if (p.name !== 'ElementValuePair') continue;
      const key = child(p, 'Identifier');
      const value = key?.nextSibling?.nextSibling;
      if (key && value && text.slice(key.from, key.to) === 'name') return [value.from, value.to];
    }
  }
  const id = child(ann, 'Identifier', 'ScopedIdentifier', 'TypeName');
  return id ? [ann.from, id.to] : [ann.from, ann.to];
}

function checkIterative(text: string, methods: { name: string; body: SyntaxNode }[], out: LintFinding[]) {
  for (const m of methods) {
    if (m.name !== 'loop' && m.name !== 'init_loop') continue;
    forEachCall(text, m.body, (c) => {
      if (isHardwareLookup(c)) warn(out, c.node.from, c.nameTo, MSG.hardwareInLoop, SRC.hardware);
      else if (isSleep(c)) warn(out, c.node.from, c.nameTo, MSG.sleepInLoop, SRC.sleep);
    });
  }
}

/**
 * Names of this class's methods that show the telemetry, directly or through another of them (a loop that calls its own
 * showTelemetry() helper updates every time round).
 */
function showingMethods(text: string, methods: { name: string; body: SyntaxNode }[]): Set<string> {
  const shows = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of methods) {
      if (shows.has(m.name)) continue;
      let s = false;
      forEachCall(text, m.body, (c) => {
        if (showsTelemetry(text, c) || (isOwn(c) && shows.has(c.name))) s = true;
      });
      if (s) {
        shows.add(m.name);
        changed = true;
      }
    }
  }
  return shows;
}

function checkLinear(text: string, methods: { name: string; body: SyntaxNode }[], showers: Set<string>, out: LintFinding[]) {
  for (const m of methods) {
    const adds: { call: Call; loops: SyntaxNode[] }[] = [];
    const updates: number[] = [];
    const isRun = m.name === 'runOpMode';
    let waitEnd = -1;
    const whileLoops: SyntaxNode[] = [];

    forEachCall(text, m.body, (c, loops) => {
      if (isTelemetryAdd(c) && loops.length) adds.push({ call: c, loops: loops.slice() });
      else if (showsTelemetry(text, c) || (isOwn(c) && showers.has(c.name))) updates.push(c.node.from);
      if (!isRun) return;
      if (waitEnd < 0 && c.name === 'waitForStart' && isOwn(c)) waitEnd = c.node.to;
      if (isHardwareLookup(c) && loops.some((l) => WHILE_LOOPS.has(l.name))) {
        warn(out, c.node.from, c.nameTo, MSG.hardwareInLoop, SRC.hardware);
      }
    });

    if (isRun) {
      collectWhileLoops(m.body, whileLoops);
      if (waitEnd >= 0) {
        for (const w of whileLoops) {
          if (w.from < waitEnd) continue;
          const cond = child(w, 'ParenthesizedExpression');
          if (!cond) continue;
          const body = w.name === 'DoStatement' ? child(w, 'do')?.nextSibling ?? null : cond.nextSibling;
          if (hasStopCheck(text, cond) || hasStopCheck(text, body)) continue;
          const kw = child(w, 'while');
          const at = w.name === 'DoStatement' ? child(w, 'do') ?? kw : kw;
          if (at) warn(out, at.from, at.to, MSG.stopButton, SRC.stopButton);
        }
      }
    }

    // Telemetry added in a loop is fine when any enclosing loop also calls telemetry.update(), or when only for loops
    // enclose it (a bounded listing, "one line per motor") and the update follows them.  In a helper method (not
    // runOpMode), for loops alone are fine: the caller updates, as in the SDK's AprilTag samples (telemetryAprilTag()
    // and then telemetry.update() in runOpMode's loop).
    const reported = new Set<number>();
    for (const a of adds) {
      const outer = a.loops[0];
      if (reported.has(outer.from)) continue;
      const shown =
        a.loops.some((l) => updates.some((u) => u >= l.from && u < l.to)) ||
        (!a.loops.some((l) => WHILE_LOOPS.has(l.name)) && (!isRun || updates.some((u) => u >= outer.to)));
      if (shown) continue;
      reported.add(outer.from);
      warn(out, a.call.node.from, a.call.nameTo, MSG.telemetry, SRC.telemetry);
    }
  }
}

function collectWhileLoops(root: SyntaxNode, out: SyntaxNode[]) {
  for (let c = root.firstChild; c; c = c.nextSibling) {
    if (c.name === 'ClassBody') continue;
    if (WHILE_LOOPS.has(c.name)) out.push(c);
    if (c.firstChild) collectWhileLoops(c, out);
  }
}
