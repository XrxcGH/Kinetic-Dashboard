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
import type { ChangeSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { FTC_API, OBJECT_MEMBERS, apiImport, apiType } from './ftcApi.ts';
import type { IndexedClass, ProjectIndex } from './projectIndex.ts';
import { importEdits, importFacts, packageForPath, needsImport } from './javaImports.ts';
import { treeOf, inCommentOrString } from './javaTree.ts';
import { type MemberInfo, Env, parseTypeRef, skipWsBack, receiverChain, resolveChain, unmatchedOpen, scopeVars } from './javaResolve.ts';

export interface JavaCompletionOptions {
  /** Path of the open file: names the class in the OpMode templates and derives a missing package line. */
  getPath?: () => string | null;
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
  { label: 'for', detail: 'For loop with a counter', template: 'for (int ${i} = 0; ${i} < ${count}; ${i}++) {\n\t${}\n}' },
  { label: 'fori', detail: 'For loop with a counter', template: 'for (int ${i} = 0; ${i} < ${count}; ${i}++) {\n\t${}\n}' },
  { label: 'foreach', detail: 'For each element', template: 'for (${Type} ${item} : ${items}) {\n\t${}\n}' },
  { label: 'if', detail: 'If block', template: 'if (${condition}) {\n\t${}\n}' },
  { label: 'ifelse', detail: 'If/else block', template: 'if (${condition}) {\n\t${}\n} else {\n\t${}\n}' },
  { label: 'while', detail: 'While loop', template: 'while (${condition}) {\n\t${}\n}' },
  { label: 'whileactive', detail: 'Loop until STOP', template: 'while (opModeIsActive()) {\n\t${}\n\ttelemetry.update();\n}' },
  { label: 'try', detail: 'Try/catch block', template: 'try {\n\t${}\n} catch (${Exception} ${e}) {\n\t${}\n}' },
  { label: 'tad', detail: 'telemetry.addData', template: 'telemetry.addData("${caption}", ${value});' },
  {
    label: 'hwmotor', detail: 'Look up a DcMotorEx', imports: [`${HW}.DcMotorEx`],
    template: 'DcMotorEx ${motor} = hardwareMap.get(DcMotorEx.class, "${motor}");',
  },
  {
    label: 'hwservo', detail: 'Look up a Servo', imports: [`${HW}.Servo`],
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
    label: 'auto', detail: 'LinearOpMode autonomous class', file: true,
    imports: [`${OPMODE}.Autonomous`, `${OPMODE}.LinearOpMode`],
    template: (cls) => `@Autonomous(name = "\${${cls}}", group = "\${Autonomous}", preselectTeleOp = "\${}")\n` +
      `public class ${cls} extends LinearOpMode {\n` +
      '\t@Override\n\tpublic void runOpMode() {\n\t\t${}\n\n\t\ttelemetry.addData("Status", "Initialized");\n\t\ttelemetry.update();\n\n' +
      '\t\twaitForStart();\n\t\tif (isStopRequested()) return;\n\n\t\t${}\n\t}\n}',
  },
  {
    label: 'iterative', detail: 'Iterative OpMode TeleOp class', file: true,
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
