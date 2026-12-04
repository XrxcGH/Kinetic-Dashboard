// Ownership rules of the Mechanisms Save step (MECHANISM-TOOLS-SPEC §4.2.5, rules 1 to 10; item 7a plan A4b), as pure
// decisions the Save step (pages/mechanisms/SaveStep.tsx) shows and acts on.  The writes themselves go through the
// desktop app's guarded channels: native.source.createFile (exclusive create, rule 2), native.source.writeTargets (the
// shared writer engine: only values, a backup copy of the file first, and a re-check that the file has not changed since
// the preview; rules 3, 4, 7), and native.git.status (the uncommitted-changes warning, rule 7).  Kinetic never commits
// and never regenerates a whole file.  Pure and test-importable (node --test): no React, no IPC.
import type { CreateFileResult, GitFileStatus, TargetEdit, TargetEditResult } from '../../shared/ipc.ts';
import type { CatalogMotor } from '../../shared/motorCatalog.ts';
import { DEFAULT_FOLDER, constantValues, generateMechanism, javaNumber, mechanismClassName, packageForPath } from './codegen.ts';
import { GAIN_KEYS, isPositionType } from './types.ts';
import type { AnyKineticMechanism, GainKey, HomingKind, MechOutput } from './types.ts';
import { isJavaIdentifier } from './validate.ts';

// ------------------------------------------------------------------------------------------------ paths

/** Forward slashes, no doubled or trailing slash. */
export function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/\/$/, '');
}

/**
 * A path relative to the project folder (forward slashes), or null when it is outside it.  Windows paths compare
 * without regard to case.  The project folder itself gives ''.
 */
export function relativeToProject(projectDir: string, abs: string): string | null {
  const root = normalizePath(projectDir);
  const p = normalizePath(abs);
  const win = /^[a-z]:\//i.test(root);
  const a = win ? root.toLowerCase() : root;
  const b = win ? p.toLowerCase() : p;
  if (b === a) return '';
  if (!b.startsWith(`${a}/`)) return null;
  const rel = p.slice(root.length + 1);
  return rel.split('/').some((s) => s === '..') ? null : rel;
}

/** The project folder joined with a relative path, with the folder's own separator. */
export function projectPath(projectDir: string, rel: string): string {
  const sep = projectDir.includes('\\') && !projectDir.includes('/') ? '\\' : '/';
  const root = projectDir.replace(/[\\/]+$/, '');
  return `${root}${sep}${normalizePath(rel).split('/').filter(Boolean).join(sep)}`;
}

/** The folder a new class goes to (relative, ending in "/"): the one picked, else the default (§4.2.4). */
export function folderOrDefault(folder: string | null | undefined): string {
  const f = normalizePath(folder ?? '');
  return f ? `${f}/` : DEFAULT_FOLDER;
}

/** Why a picked folder cannot hold a generated class (inside the project, under a .../java/ source root), or null. */
export function folderProblem(rel: string | null): string | null {
  if (rel === null) return 'Pick a folder inside your project folder, so Kinetic can update the values later.';
  if (packageForPath(`${normalizePath(rel)}/X.java`) === null) {
    return 'Pick a folder under TeamCode/src/main/java (Java code needs a package folder there).';
  }
  return null;
}

/** The class name a file holds: its name without ".java". */
export function classOfFile(file: string): string {
  const base = normalizePath(file).split('/').pop() ?? '';
  return base.replace(/\.java$/i, '');
}

// ------------------------------------------------------------------------------------------------ homing

/** Homing the Save step starts with: a limit switch when there is one, else stall homing (never zero-here by default). */
export function defaultHoming(m: Pick<AnyKineticMechanism, 'type' | 'limitSwitch'>): HomingKind | null {
  if (!isPositionType(m.type)) return null;
  return m.limitSwitch ? 'limitSwitch' : 'stall';
}

/** The mechanism with its homing filled in (the choice shown is the one written). */
export function withHoming<T extends AnyKineticMechanism>(m: T): T {
  if (!isPositionType(m.type) || m.homing) return m;
  return { ...m, homing: defaultHoming(m) };
}

// ------------------------------------------------------------------------------------------------ output (rules 1, 4, 5)

/**
 * The Save step's `output` object: MechOutput plus two optional keys the project keeps (parseKinetic keeps unknown keys):
 * `bindings` (rule 5: a Kinetic constant the student bound to another field of the class) and `replaceable` (rule 4:
 * expressions the student let Kinetic replace with the number, per constant).
 */
export interface SaveOutput extends MechOutput {
  bindings?: Record<string, string>;
  replaceable?: Record<string, string[]>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The valid bindings of an output (Java identifiers only). */
export function bindingsOf(o: MechOutput | null | undefined): Record<string, string> {
  const raw = (o as SaveOutput | null | undefined)?.bindings;
  const out: Record<string, string> = {};
  if (isObj(raw)) for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && isJavaIdentifier(v)) out[k] = v;
  return out;
}

/** The accepted replaceable defaults of an output (non-empty strings only). */
export function replaceableOf(o: MechOutput | null | undefined): Record<string, string[]> {
  const raw = (o as SaveOutput | null | undefined)?.replaceable;
  const out: Record<string, string[]> = {};
  if (isObj(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
      if (list.length) out[k] = list;
    }
  }
  return out;
}

/**
 * Rule 1: the values Kinetic owns in a generated class: every constant the generator writes (its constants block),
 * by Java constant name, rounded as the file holds them.  Hardware names, homing contract constants, and anything else
 * in the file are never edited.
 */
export function ownedValues(m: AnyKineticMechanism): Record<string, number> {
  return constantValues(m);
}

/** Rule 4: what a value expression in the code is. */
export type ExpressionKind = 'literal' | 'replaceable' | 'reference' | 'expression';
export function classifyExpression(expr: string, replaceable: readonly string[] = []): ExpressionKind {
  const e = expr.trim();
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?[dDfF]?$/.test(e)) return 'literal';
  const squash = (s: string) => s.replace(/\s+/g, '');
  if (replaceable.some((r) => squash(r) === squash(e))) return 'replaceable';
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(e)) return 'reference';
  return 'expression';
}

/** "You changed this in code" choices, per constant (default: keep yours). */
export type OwnershipChoice = 'keepYours' | 'useKinetic';

/**
 * The value edits of a later save into the class Kinetic generated (rules 1, 3, 4, 5): one staticField edit per owned
 * constant, scoped by file and class, with the value Kinetic wrote last (rule 3), the student's choice (default keep
 * yours), the accepted replaceable defaults (rule 4), and the bound field name (rule 5).
 */
export function valueEdits(
  m: AnyKineticMechanism,
  output: MechOutput,
  choices: Readonly<Record<string, OwnershipChoice>> = {},
): TargetEdit[] {
  if (!output.file) return [];
  const cls = classOfFile(output.file);
  const bindings = bindingsOf(output);
  const replaceable = replaceableOf(output);
  const out: TargetEdit[] = [];
  for (const [k, v] of Object.entries(ownedValues(m))) {
    const e: TargetEdit = {
      id: k,
      file: output.file,
      classChain: [cls],
      member: bindings[k] ?? k,
      shape: { kind: 'staticField' },
      value: v,
      ownership: choices[k] ?? 'keepYours',
    };
    if (Object.prototype.hasOwnProperty.call(output.lastWritten, k)) e.lastWritten = output.lastWritten[k];
    if (replaceable[k]) e.replaceableDefaults = replaceable[k];
    out.push(e);
  }
  return out;
}

/** One row of the Save step's diff card. */
export interface ValueRow {
  constant: string;
  field: string;
  /** What the code has now (the expression), when the preview could read it. */
  current: string | null;
  next: number;
  status: TargetEditResult['status'];
  /** What the row offers: nothing, the keep-yours / use-Kinetic's choice, a rebind, or letting Kinetic replace an expression. */
  offer: 'none' | 'ownership' | 'rebind' | 'replace';
  message: string;
  /** The exact text to type for a manual or missing value. */
  manualText: string | null;
  before: string;
  after: string;
}

/** Turns the preview of valueEdits into the diff card's rows, in the edits' order. */
export function previewRows(edits: readonly TargetEdit[], results: readonly TargetEditResult[]): ValueRow[] {
  return edits.map((e, i) => {
    const r = results.find((x) => x.id === e.id) ?? results[i];
    const next = e.value as number;
    const field = e.member;
    const constant = e.id ?? field;
    const current = r?.current ?? null;
    const status = r?.status ?? 'missing';
    const text = `public static double ${field} = ${javaNumber(next)};`;
    const row: ValueRow = {
      constant, field, current, next, status, offer: 'none', message: '', manualText: r?.manualText ?? null,
      before: r?.before ?? '', after: r?.after ?? '',
    };
    switch (status) {
      case 'ok':
        row.message = current !== null && classifyExpression(current) !== 'literal'
          ? `Kinetic replaces ${current} with ${javaNumber(next)} (you allowed it).`
          : `${current ?? '—'} becomes ${javaNumber(next)}.`;
        break;
      case 'unchanged':
        row.message = 'Already this value.';
        break;
      case 'yoursChanged':
        row.offer = 'ownership';
        row.message = `You changed this in code (Kinetic wrote ${e.lastWritten ?? '—'}; the code has ${current ?? '—'}).`;
        break;
      case 'reference':
        row.message = `The code uses another constant (${current ?? 'an expression'}), so Kinetic never writes it. Change it by hand if you want ${javaNumber(next)}.`;
        row.manualText = row.manualText ?? text;
        break;
      case 'manual': {
        const kind = current !== null ? classifyExpression(current) : 'expression';
        row.offer = kind === 'expression' && current !== null ? 'replace' : 'none';
        row.message = r?.error ?? 'Kinetic cannot write this one: type the value yourself.';
        row.manualText = row.manualText ?? text;
        break;
      }
      case 'missing':
        row.offer = 'rebind';
        row.message = `${field} is not in ${classOfFile(e.file)} (renamed, removed, or made before this value existed). Bind it to another field, or add the line yourself.`;
        row.manualText = row.manualText ?? text;
        break;
      case 'stale':
        row.message = r?.error ?? 'The file changed since the preview. Preview the changes again.';
        break;
    }
    return row;
  });
}

/** True when the preview found no file at all (every value missing and nothing read): rule 2 may create it again. */
export function fileMissing(results: readonly TargetEditResult[]): boolean {
  return results.length > 0 && results.every((r) => r.status === 'missing' && !r.baseHash);
}

/** Rule 5: a field name the student typed to bind a constant to, or why it cannot be used. */
export function bindingProblem(field: string): string | null {
  const f = field.trim();
  if (!f) return 'Type the field name your class uses.';
  if (!isJavaIdentifier(f)) return `"${f}" is not a Java field name.`;
  return null;
}

/** The output with one constant bound to another field (rule 5), or the binding removed when field is null. */
export function withBinding(o: MechOutput, constant: string, field: string | null): SaveOutput {
  const bindings = { ...bindingsOf(o) };
  if (field === null || field === constant) delete bindings[constant];
  else bindings[constant] = field.trim();
  const next: SaveOutput = { ...(o as SaveOutput), bindings };
  if (!Object.keys(bindings).length) delete next.bindings;
  return next;
}

/** The output with one expression accepted as a replaceable default of a constant (rule 4). */
export function withReplaceable(o: MechOutput, constant: string, expr: string): SaveOutput {
  const replaceable = replaceableOf(o);
  const list = replaceable[constant] ?? [];
  if (!list.includes(expr.trim())) replaceable[constant] = [...list, expr.trim()];
  return { ...(o as SaveOutput), replaceable };
}

/** The base hashes of a preview, by file (rule 7: the real write re-checks that nothing changed since). */
export function baseHashesOf(results: readonly TargetEditResult[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of results) if (r.file && r.baseHash) out[r.file] = r.baseHash;
  return out;
}

/** What a real write did, and the `lastWritten` to keep (rule 3: a kept value of yours keeps the old record). */
export interface WriteOutcome {
  written: string[];
  unchanged: string[];
  kept: string[];
  needsYou: string[];
  stale: boolean;
  backups: string[];
  lastWritten: Record<string, number>;
}

export function writeOutcome(
  edits: readonly TargetEdit[],
  results: readonly TargetEditResult[],
  lastWritten: Readonly<Record<string, number>>,
): WriteOutcome {
  const out: WriteOutcome = { written: [], unchanged: [], kept: [], needsYou: [], stale: false, backups: [], lastWritten: { ...lastWritten } };
  edits.forEach((e, i) => {
    const r = results.find((x) => x.id === e.id) ?? results[i];
    const k = e.id ?? e.member;
    if (!r) return;
    if (r.status === 'ok' || r.status === 'unchanged') {
      out.lastWritten[k] = e.value as number;
      (r.status === 'ok' ? out.written : out.unchanged).push(k);
    } else if (r.status === 'yoursChanged') out.kept.push(k);
    else if (r.status === 'stale') out.stale = true;
    else out.needsYou.push(k);
    const b = r.backupInfo?.backup ?? r.backup;
    if (b && !out.backups.includes(b)) out.backups.push(b);
  });
  if (out.stale) out.lastWritten = { ...lastWritten }; // nothing was written to a stale file
  return out;
}

// ------------------------------------------------------------------------------------------------ create (rules 2, 7, 8)

export type CreatePlan =
  | { ok: true; file: string; className: string; packageName: string; text: string; values: Record<string, number> }
  | { ok: false; errors: string[] };

/**
 * Path B for a new file in a folder relative to the project (rule 8: the dated header comes from the generator).
 * `motors` (the parsed motor catalog) lets the homing timeout use the motor's free speed when kV is not known yet.
 */
export function planCreate(
  name: string,
  m: AnyKineticMechanism,
  folder: string | null | undefined,
  date?: string,
  motors?: readonly CatalogMotor[],
): CreatePlan {
  const dir = folderOrDefault(folder);
  const problem = folderProblem(dir);
  if (problem) return { ok: false, errors: [problem] };
  const className = mechanismClassName(name);
  const file = `${dir}${className}.java`;
  const packageName = packageForPath(file) as string;
  const r = generateMechanism(name, withHoming(m), { packageName, ...(date ? { date } : {}), ...(motors ? { motors } : {}) });
  if (!r.ok) return { ok: false, errors: r.errors };
  return { ok: true, file, className, packageName, text: r.text, values: r.values };
}

/** Rule 2: what an exclusive create answered, in words. */
export function createOutcome(res: CreateFileResult, file: string): { ok: true } | { ok: false; message: string } {
  if (res.created) return { ok: true };
  return {
    ok: false,
    message: `${classOfFile(file)}.java already exists in that folder. Kinetic never replaces a file: pick another folder, or update the values in that file instead.`,
  };
}

/** The diff of a new file: every line added. */
export function addedLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Rule 7: the warning about uncommitted changes before Kinetic edits a file (null when there is nothing to say). */
export function gitWarning(status: GitFileStatus | null, file: string): string | null {
  if (!status || !status.repo || !status.dirty) return null;
  const base = normalizePath(file).split('/').pop() ?? file;
  return `${base} has changes that are not committed. Kinetic copies it to ${base}.kinetic-bak before writing, but commit first if you want git to keep your version.`;
}

// ------------------------------------------------------------------------------------------------ read-back (rule 9)

/** Rule 9: compare what the robot holds now with what Kinetic applied, before an applied value is written to code. */
export type ReadBack = 'same' | 'changed' | 'unread';
export function readBackDecision(applied: number, readBack: unknown): ReadBack {
  if (typeof readBack !== 'number' || !Number.isFinite(readBack)) return 'unread';
  return Math.abs(readBack - applied) <= 1e-9 * Math.max(1, Math.abs(applied)) ? 'same' : 'changed';
}

/** The robot target of a mechanism gain for testRead (the tuning OpMode answers "<mechanism>/<gain>" topics). */
export function gainTarget(mechanism: string, gain: GainKey) {
  return { id: gain, path: `${mechanism}/${gain}`, kind: 'topic' as const, applies: 'immediate' as const };
}

/** The applied gains of a session, in the library's order. */
export function appliedGains(applied: Partial<Record<GainKey, number>>): GainKey[] {
  return GAIN_KEYS.filter((k) => typeof applied[k] === 'number');
}

// ------------------------------------------------------------------------------------------------ removing (rule 6)

/** Rule 6: removing a mechanism never deletes code; this lists the file and the lines to remove by hand. */
export function removalNotice(name: string, m: AnyKineticMechanism | null): { files: string[]; text: string } {
  const file = m?.output?.file ?? null;
  const cls = file ? classOfFile(file) : mechanismClassName(name);
  const v = cls.charAt(0).toLowerCase() + cls.slice(1).replace(/Mechanism$/, '');
  const lines = `new ${cls}(), ${v}.init(hardwareMap), and ${v}.update()`;
  return {
    files: file ? [file] : [],
    text: file
      ? `Kinetic does not delete code. To remove ${name} from your robot code, delete ${file} and the lines that use it (such as ${lines}).`
      : `Kinetic did not write code for ${name}, so there is nothing to remove from your robot code.`,
  };
}

// ------------------------------------------------------------------------------------------------ not saved (rule 10)

/** Mechanisms with gains applied on the robot this session and not saved yet, with those gains. */
export function unsavedApplied(
  entries: readonly { name: string; session: { applied: Partial<Record<GainKey, number>> } }[],
): { name: string; gains: GainKey[] }[] {
  return entries.map((e) => ({ name: e.name, gains: appliedGains(e.session.applied) })).filter((x) => x.gains.length > 0);
}

export const MECHANISMS_PAGE = 'mechanisms';
export const LEAVE_UNSAVED_TITLE = 'Leave with values not saved?';
export const LEAVE_UNSAVED_OK = 'Leave without saving';

/** True when a navigation from `from` to `to` must ask first: it leaves Mechanisms with applied values not saved. */
export function leaveUnsavedNeedsConfirm(from: string, to: string, unsavedCount: number): boolean {
  return unsavedCount > 0 && from === MECHANISMS_PAGE && to !== MECHANISMS_PAGE;
}

const list = (xs: readonly string[]): string =>
  xs.length <= 1 ? (xs[0] ?? '') : xs.length === 2 ? `${xs[0]} and ${xs[1]}` : `${xs.slice(0, -1).join(', ')}, and ${xs[xs.length - 1]}`;

/** The leave confirmation's message: which values of which mechanisms are only on the robot. */
export function leaveUnsavedMessage(unsaved: readonly { name: string; gains: readonly string[] }[]): string {
  const parts = unsaved.map((u) => `${list(u.gains)} of ${u.name}`);
  return `${list(parts)} ${unsaved.length === 1 && unsaved[0].gains.length === 1 ? 'was' : 'were'} applied on the robot but not saved. They are lost when the robot restarts. Save them in the Save step first, or leave without saving.`;
}
