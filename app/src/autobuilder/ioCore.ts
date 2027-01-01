// Auto Builder shell IO, the pure part: turning loaded file texts into store entries, robot
// sync states (hash compare), the files an auto needs on the robot, a line diff for the conflict view, browser
// grouping and search, copy names, and a first project.  Pure and test-importable (node --test): type-only imports
// from @shared, runtime imports with the .ts extension.  The side effects (IPC, HTTP, dialogs) live in files/.
import type { AutoFrame, KAuto, KCommandNode, KPath, KProject, RobotAutoFile, RobotAutoList } from '@shared/protocol';
import { AUTO_PROJECT_FILE, autoFileHash } from '../../shared/protocol.ts';
import { defaultProject, parseRelPath, relPathFor, sameButCapitals } from './model.ts';
import { parseAutoText, parseDocText, parsePathText, parseProjectText } from './modelParse.ts';
import { serializeDoc, serializeProject } from './modelSerialize.ts';
import { keepOutsForProject, presetFlip } from './presets.ts';
import { baseName } from '../lib/paths.ts';
import type { FileKind } from './model';

/** The store's RobotSync and DocOrigin (defined here, so this module stays free of zustand; the store re-exports them). */
export type RobotSyncState = 'unknown' | 'same' | 'differs' | 'robot-only' | 'local-only';
export type DocOriginKind = 'project' | 'robot' | 'new' | 'import';

export interface LoadedText {
  /** Relative path ("paths/x.kpath", "autos/x.kauto", "kinetic.project.json"). */
  path: string;
  text: string;
}

export interface LoadedEntry {
  kind: FileKind;
  name: string;
  doc: KPath | KAuto;
  /** Canonical text of the parsed document (the store's dirty check compares serialize(doc) with it). */
  savedJson: string;
  /** autoFileHash of the bytes actually stored at the location (robot sync compares this). */
  hash: string;
  origin: DocOriginKind;
}

export interface LoadError {
  path: string;
  error: string;
}

export interface LoadResult {
  project: KProject | null;
  projectSavedJson: string | null;
  projectHash: string | null;
  entries: LoadedEntry[];
  errors: LoadError[];
  /** Parse warnings (unknown keys dropped, name mismatch...), "path: message". */
  warnings: string[];
}

/** Parses every loaded text.  Broken files are reported in `errors` and left out (they stay untouched on disk). */
export function parseLoaded(texts: LoadedText[], origin: DocOriginKind): LoadResult {
  const out: LoadResult = { project: null, projectSavedJson: null, projectHash: null, entries: [], errors: [], warnings: [] };
  for (const { path, text } of texts) {
    const rel = parseRelPath(path);
    if (!rel) {
      out.errors.push({ path, error: 'Not an Auto Builder file name' });
      continue;
    }
    if (rel === 'project') {
      const r = parseProjectText(text);
      if (!r.ok) {
        out.errors.push({ path, error: r.error });
        continue;
      }
      out.project = r.value;
      out.projectSavedJson = serializeProject(r.value);
      out.projectHash = autoFileHash(text);
      for (const w of r.warnings) out.warnings.push(`${path}: ${w}`);
      continue;
    }
    const r = parseDocText(rel.kind, text, rel.name);
    if (!r.ok) {
      out.errors.push({ path, error: r.error });
      continue;
    }
    for (const w of r.warnings) out.warnings.push(`${path}: ${w}`);
    const doc = r.value;
    out.entries.push({
      kind: rel.kind,
      name: rel.name,
      doc,
      savedJson: serializeDoc(rel.kind, doc),
      hash: autoFileHash(text),
      origin,
    });
  }
  out.entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'path' ? -1 : 1));
  return out;
}

/** Parses one imported file by its extension (.kpath, .kauto, or kinetic.project.json / .json). */
export function parseImported(fileName: string, text: string): { kind: FileKind | 'project'; doc: KPath | KAuto | KProject } | { error: string } {
  const base = baseName(fileName);
  const lower = base.toLowerCase();
  const stem = base.replace(/\.[^.]+$/, '');
  if (lower.endsWith('.kpath')) {
    const r = parsePathText(text);
    return r.ok ? { kind: 'path', doc: r.value } : { error: r.error };
  }
  if (lower.endsWith('.kauto')) {
    const r = parseAutoText(text);
    return r.ok ? { kind: 'auto', doc: r.value } : { error: r.error };
  }
  if (lower.endsWith('.json')) {
    const r = parseProjectText(text);
    return r.ok ? { kind: 'project', doc: r.value } : { error: r.error };
  }
  return { error: `${stem || base} is not a .kpath, .kauto, or kinetic.project.json file` };
}

// ------------------------------------------------------------------------------------------------ robot sync

export interface LocalFileState {
  rel: string;
  /** Hash of the copy at the location, null = never saved there. */
  hash: string | null;
}

/**
 * Compares the local saved copies with the robot's list.  'same' / 'differs' when both exist, 'local-only' when the
 * robot has no copy, 'differs' for a never-saved local file the robot has.  robotOnly = robot files with no local file.
 */
export function compareWithRobot(local: LocalFileState[], robot: RobotAutoList): { sync: Record<string, RobotSyncState>; robotOnly: RobotAutoFile[] } {
  const byPath = new Map(robot.files.map((f) => [f.path, f]));
  const sync: Record<string, RobotSyncState> = {};
  const seen = new Set<string>();
  for (const l of local) {
    seen.add(l.rel);
    const r = byPath.get(l.rel);
    if (!r) sync[l.rel] = 'local-only';
    else if (l.hash === null) sync[l.rel] = 'differs';
    else sync[l.rel] = r.hash === l.hash ? 'same' : 'differs';
  }
  const robotOnly = robot.files.filter((f) => !seen.has(f.path) && parseRelPath(f.path) !== null);
  return { sync, robotOnly };
}

/**
 * The robot's list without second names of one file.  A name built into the robot app also finds the SD card file whose
 * name differs only by capitals, so after such a rename the robot lists that file under both names.
 */
export function withoutSecondNames(files: RobotAutoFile[]): RobotAutoFile[] {
  return files.filter(
    (f) => !(f.apk && f.source === 'sdcard' && files.some((x) => sameButCapitals(x.path, f.path) && x.sdcard && !x.apk && x.hash === f.hash && x.mtime === f.mtime)),
  );
}

/** Path names an auto uses (each once, in DFS order). */
export function autoPathNames(root: KCommandNode): string[] {
  const out: string[] = [];
  const visit = (n: KCommandNode) => {
    if (n.type === 'path') {
      if (!out.includes(n.path)) out.push(n.path);
    } else if (n.type !== 'named' && n.type !== 'wait' && n.type !== 'pathfind') n.children.forEach(visit);
  };
  visit(root);
  return out;
}

/**
 * Relative paths "Send to robot" uploads for a file: the project file, the file itself, and for an auto every path it
 * uses.  `missing` = path names the auto uses that are not loaded.
 */
export function filesForSend(kind: FileKind, name: string, doc: KPath | KAuto, loadedPaths: Set<string>): { rels: string[]; missing: string[] } {
  const rels = [AUTO_PROJECT_FILE, relPathFor(kind, name)];
  const missing: string[] = [];
  if (kind === 'auto') {
    for (const p of autoPathNames((doc as KAuto).command)) {
      if (loadedPaths.has(p)) rels.push(relPathFor('path', p));
      else missing.push(p);
    }
  }
  return { rels, missing };
}

/** Autos (by name) whose command tree uses a path. */
export function autosUsingPath(autos: { name: string; doc: KAuto }[], pathName: string): string[] {
  return autos.filter((a) => autoPathNames(a.doc.command).includes(pathName)).map((a) => a.name);
}

// ------------------------------------------------------------------------------------------------ line diff

export type DiffOp = { type: 'same' | 'add' | 'del'; text: string; a: number | null; b: number | null };

/** Line diff (LCS) from a to b.  Returns null when the texts are too long to compare line by line (> maxLines). */
export function lineDiff(a: string, b: string, maxLines = 4000): DiffOp[] | null {
  const A = a.replace(/\r\n/g, '\n').split('\n');
  const B = b.replace(/\r\n/g, '\n').split('\n');
  if (A.length > maxLines || B.length > maxLines) return null;
  // Trim the common head and tail first (most edits are small).
  let head = 0;
  while (head < A.length && head < B.length && A[head] === B[head]) head++;
  let tail = 0;
  while (tail < A.length - head && tail < B.length - head && A[A.length - 1 - tail] === B[B.length - 1 - tail]) tail++;
  const a2 = A.slice(head, A.length - tail);
  const b2 = B.slice(head, B.length - tail);
  const n = a2.length;
  const m = b2.length;
  // lcs[i][j] = LCS length of a2[i..] and b2[j..], flat array.
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i * w + j] = a2[i] === b2[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
  const ops: DiffOp[] = [];
  for (let k = 0; k < head; k++) ops.push({ type: 'same', text: A[k], a: k + 1, b: k + 1 });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a2[i] === b2[j]) {
      ops.push({ type: 'same', text: a2[i], a: head + i + 1, b: head + j + 1 });
      i++;
      j++;
    } else if (i < n && (j >= m || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) {
      ops.push({ type: 'del', text: a2[i], a: head + i + 1, b: null });
      i++;
    } else {
      ops.push({ type: 'add', text: b2[j], a: null, b: head + j + 1 });
      j++;
    }
  }
  for (let k = 0; k < tail; k++) {
    const ai = A.length - tail + k;
    const bi = B.length - tail + k;
    ops.push({ type: 'same', text: A[ai], a: ai + 1, b: bi + 1 });
  }
  return ops;
}

export type DiffRow = DiffOp | { type: 'skip'; count: number };

/** Collapses runs of unchanged lines longer than 2·context + 1 into one "skip" row. */
export function collapseDiff(ops: DiffOp[], context = 3): DiffRow[] {
  const rows: DiffRow[] = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type !== 'same') {
      rows.push(ops[i++]);
      continue;
    }
    let j = i;
    while (j < ops.length && ops[j].type === 'same') j++;
    const run = j - i;
    const atStart = i === 0;
    const atEnd = j === ops.length;
    const keepBefore = atStart ? 0 : context;
    const keepAfter = atEnd ? 0 : context;
    if (run > keepBefore + keepAfter + 1) {
      for (let k = i; k < i + keepBefore; k++) rows.push(ops[k]);
      rows.push({ type: 'skip', count: run - keepBefore - keepAfter });
      for (let k = j - keepAfter; k < j; k++) rows.push(ops[k]);
    } else for (let k = i; k < j; k++) rows.push(ops[k]);
    i = j;
  }
  return rows;
}

// ------------------------------------------------------------------------------------------------ browser

export interface BrowserItem {
  key: string;
  name: string;
  folder: string | null;
}

export interface BrowserGroup<T extends BrowserItem> {
  /** null = no folder (listed first). */
  folder: string | null;
  items: T[];
}

/** Case-insensitive match on the name or the folder; every word of the query must match. */
export function matchesQuery(item: BrowserItem, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${item.name} ${item.folder ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Filters by the query and groups by folder: items without a folder first, then folders A to Z, names A to Z. */
export function groupByFolder<T extends BrowserItem>(items: T[], query = ''): BrowserGroup<T>[] {
  const groups = new Map<string | null, T[]>();
  for (const it of items) {
    if (!matchesQuery(it, query)) continue;
    const f = it.folder && it.folder.trim() ? it.folder.trim() : null;
    let g = groups.get(f);
    if (!g) groups.set(f, (g = []));
    g.push(it);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b, undefined, { sensitivity: 'base' })));
  return keys.map((folder) => ({
    folder,
    items: (groups.get(folder) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })),
  }));
}

/** The folder to use for a typed name: an existing one that differs only by capitals, else the name as typed; null for none. */
export function folderFor(typed: string | null | undefined, folders: Iterable<string | null | undefined>): string | null {
  const n = typed?.trim();
  if (!n) return null;
  const all = [...folders];
  return all.includes(n) ? n : (all.find((f) => f?.trim().toLowerCase() === n.toLowerCase()) ?? n);
}

/** Why the folder `from` cannot be named `typed` (null: it can).  `folders`: the folders of that kind of file; two are never merged by a rename. */
export function folderNameError(typed: string, from: string, folders: Iterable<string | null | undefined>): string | null {
  const n = typed.trim();
  if (!n) return 'Type a name';
  if (n.length > 64) return 'Use at most 64 characters';
  if (n === from) return null;
  for (const f of folders) {
    const other = f?.trim();
    if (!other || other === from || other.toLowerCase() !== n.toLowerCase()) continue;
    return other === n ? 'A folder with this name already exists' : `“${other}” already exists, and the names differ only by capitals`;
  }
  return null;
}

/** "Name copy", then "Name copy 2", ... (kept a valid file name: at most 64 characters). */
export function copyName(name: string, taken: (n: string) => boolean): string {
  const base = `${name.slice(0, 64 - 5)} copy`;
  if (!taken(base)) return base;
  for (let n = 2; ; n++) {
    const c = `${name.slice(0, 64 - 6 - String(n).length)} copy ${n}`;
    if (!taken(c)) return c;
  }
}

// ------------------------------------------------------------------------------------------------ new project

/** A new project: defaults, the given field preset and frame, and the preset's default no-go areas. */
export function freshProject(opts: { preset?: string; frame?: AutoFrame; robotW?: number; robotL?: number } = {}): KProject {
  const p = defaultProject();
  if (opts.preset) p.fieldPreset = opts.preset;
  p.allianceFlip = presetFlip(p.fieldPreset) ?? p.allianceFlip;
  if (opts.frame) p.frame = opts.frame;
  if (opts.robotW && opts.robotW > 0 && opts.robotW <= 48) p.robot = { ...p.robot, widthIn: opts.robotW };
  if (opts.robotL && opts.robotL > 0 && opts.robotL <= 48) p.robot = { ...p.robot, lengthIn: opts.robotL };
  p.keepOut = keepOutsForProject(p.fieldPreset, p.frame, p.fieldSizeIn);
  return p;
}

/** Seconds as "12.34 s" (never negative zero). */
export function formatClockSeconds(s: number, digits = 2): string {
  const v = Number.isFinite(s) ? Math.max(0, s) : 0;
  return `${v.toFixed(digits)} s`;
}

// ------------------------------------------------------------------------------------------------ unsaved project

/**
 * Project settings that would be lost: saved before and edited since, or never saved and changed from the project as
 * it started (`baseJson`, set when the store loads or resets it).  A fresh default project nobody touched does not
 * count, nor one whose edits put it back as it started (a mechanism set up and removed again on the Mechanisms page).
 */
export function projectUnsaved(
  pe: { dirty: boolean; savedJson: string | null; baseJson: string | null; history: { past: readonly unknown[] } },
  project: KProject,
): boolean {
  if (!pe.dirty) return false;
  if (pe.savedJson !== null) return true;
  return pe.baseJson === null ? pe.history.past.length > 0 : serializeProject(project) !== pe.baseJson;
}

// ------------------------------------------------------------------------------------------------ recovery drafts

/**
 * What the draft keeper does with the stored recovery draft: write the current unsaved work over it, remove it, or
 * keep it.  A draft that was offered (Restore) and not restored yet is kept while nothing is unsaved, so closing the
 * window or dismissing the offer does not lose it; new unsaved work replaces it, and Save or Restore clears it.
 */
export function draftKeeperAction(hasUnsaved: boolean, offeredDraftPending: boolean): 'write' | 'remove' | 'keep' {
  if (hasUnsaved) return 'write';
  return offeredDraftPending ? 'keep' : 'remove';
}

/**
 * The row of each step on an auto's timeline, so steps that run together never cover each other: the drives and waits
 * first, the named commands (`lane` 1) below them, each in the first row that is free.  An instant step is a pin
 * without a name, so it stays in the first row of its lane.
 */
export function laneRows(steps: readonly { t0: number; t1: number; lane: 0 | 1 }[]): { rows: number[]; count: number } {
  const rows = steps.map(() => 0);
  let base = 0;
  for (const lane of [0, 1]) {
    const ends: number[] = [];
    const order = steps.map((_, i) => i).filter((i) => steps[i].lane === lane);
    for (const i of order.sort((a, b) => steps[a].t0 - steps[b].t0)) {
      const { t0, t1 } = steps[i];
      let r = 0;
      if (t1 - t0 >= 1e-6) {
        r = ends.findIndex((end) => end <= t0 + 1e-6);
        if (r < 0) r = ends.length;
        ends[r] = t1;
      }
      rows[i] = base + r;
    }
    base += Math.max(1, ends.length);
  }
  return { rows, count: base };
}
