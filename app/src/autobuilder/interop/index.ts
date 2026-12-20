// What an imported file is, and the plan of a PathPlanner import (INTEROP-SPEC §6.7, item 11 S4).  The Auto Builder's
// importFile (io.ts) sorts the picked files with detectImportKind: Kinetic files keep their own import, PathPlanner
// files go to the import dialog (panels/ImportDialog.tsx), which shows planPathPlannerImport's result (the field
// mapping options, then each file's report) before anything changes.  Pure: no DOM, no store, no I/O (node --test runs
// it by type stripping, so erasable TypeScript only).
//
// Taken names: a path or auto whose name is already in the project (or earlier in the same import) gets the existing
// rename treatment of importFile (store.ts uniqueName: "Name 2", "Name 3", ...), never an overwrite, and the autos of the
// same import follow the renamed paths.
import type { KAuto, KKeepOut, KPath, KProject } from '@shared/protocol';
import { baseName } from '../../lib/paths.ts';
import { listText } from '../../lib/text.ts';
import type { FileKind } from '../model.ts';
import { importAuto, importNavgrid, importPath, importSettings, type PPFieldOptions, type PPOriginCorner } from './pathplanner.ts';
import { emptyReport, InteropError, plural, type ImportReport } from './report.ts';

// ------------------------------------------------------------------------------------------------ detection

export type ImportKind =
  | 'kinetic-path'
  | 'kinetic-auto'
  | 'kinetic-project'
  | 'pp-path'
  | 'pp-auto'
  | 'pp-settings'
  | 'pp-navgrid'
  | 'choreo-project'
  | 'choreo-traj'
  | 'unknown';

/** The file picker's filter: Kinetic, PathPlanner (.path, .auto, settings.json, navgrid.json), and JSON. */
export const IMPORT_ACCEPT = '.kpath,.kauto,.path,.auto,.json,application/json';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Keys only a PathPlanner settings.json has (a Kinetic project has none of them at the top level). */
const PP_SETTINGS_KEYS = ['robotWidth', 'robotLength', 'holonomicMode', 'defaultMaxVel', 'defaultMaxAccel', 'robotMass', 'driveWheelRadius', 'driveGearing'];

/**
 * What a picked file is, from its name and (for .json) its parsed content; `json` is undefined when the text is not
 * JSON.  Extensions decide first (.kpath, .kauto, .path, .auto, .chor, .traj).  A .json file is a navgrid when it has
 * nodeSizeMeters and grid, PathPlanner settings when it has PathPlanner's robot keys and no Kinetic project keys, and
 * otherwise a Kinetic project file, as every .json was before (so its own parse error shows).
 */
export function detectImportKind(fileName: string, json: unknown): ImportKind {
  const lower = baseName(fileName).toLowerCase();
  const ext = /\.([a-z0-9]+)$/.exec(lower)?.[1] ?? '';
  switch (ext) {
    case 'kpath':
      return 'kinetic-path';
    case 'kauto':
      return 'kinetic-auto';
    case 'path':
      return 'pp-path';
    case 'auto':
      return 'pp-auto';
    case 'chor':
      return 'choreo-project';
    case 'traj':
      return 'choreo-traj';
    case 'json':
      break;
    default:
      return 'unknown';
  }
  if (isObj(json)) {
    if ('nodeSizeMeters' in json && 'grid' in json) return 'pp-navgrid';
    const kinetic = 'robot' in json || 'fieldPreset' in json || 'fieldSizeIn' in json;
    if (!kinetic && PP_SETTINGS_KEYS.some((k) => k in json)) return 'pp-settings';
  }
  if (lower === 'navgrid.json' && json === undefined) return 'pp-navgrid';
  if (lower === 'settings.json' && json === undefined) return 'pp-settings';
  return 'kinetic-project';
}

export function isKineticKind(kind: ImportKind): kind is 'kinetic-path' | 'kinetic-auto' | 'kinetic-project' {
  return kind === 'kinetic-path' || kind === 'kinetic-auto' || kind === 'kinetic-project';
}

/** True when the dialog must ask how PathPlanner's field sits on the project's (paths, autos, and navgrids). */
export function needsFieldOptions(kinds: readonly ImportKind[]): boolean {
  return kinds.some((k) => k === 'pp-path' || k === 'pp-auto' || k === 'pp-navgrid');
}

// ------------------------------------------------------------------------------------------------ plan

/** One picked file that is not a Kinetic file.  `json` is undefined when its text is not JSON. */
export interface ImportSource {
  /** The file name as picked (no folder). */
  fileName: string;
  kind: ImportKind;
  json: unknown;
}

/** The dialog's two questions; the frame and the project's field size come from the project. */
export interface ImportFieldChoice {
  /** PathPlanner's field side, inches. */
  sourceFieldSizeIn: number;
  originCorner: PPOriginCorner;
}

export interface ImportContext {
  project: KProject;
  /** True when the project already has a path or auto of this name. */
  taken(kind: FileKind, name: string): boolean;
}

export interface ImportNote {
  level: 'info' | 'warn';
  text: string;
}

/** What one file becomes; error set = the file is not imported. */
export interface ImportFileOutcome {
  fileName: string;
  kind: ImportKind;
  /** What it becomes, in plain words ("Path “Sample Curve”"), or null when it is not imported. */
  target: string | null;
  report: ImportReport;
  /** Renames and missing paths, shown above the report. */
  notes: ImportNote[];
  error: string | null;
}

export interface ImportPlan {
  paths: KPath[];
  autos: KAuto[];
  /** The project with the imported robot settings, no-go areas, and linked waypoints; null when nothing changes it. */
  project: KProject | null;
  files: ImportFileOutcome[];
  /** "2 paths, 1 auto, and the robot settings"; empty when nothing would be imported. */
  summary: string;
}

const KIND_ORDER: ImportKind[] = ['pp-settings', 'pp-path', 'pp-auto', 'pp-navgrid'];

const stemOf = (fileName: string) => baseName(fileName).replace(/\.[^.]+$/, '');

/** Why a file of this kind is not part of a PathPlanner import, or null when it is. */
export function importKindProblem(kind: ImportKind): string | null {
  if (KIND_ORDER.includes(kind)) return null;
  if (kind === 'choreo-project' || kind === 'choreo-traj') return 'Choreo files cannot be imported yet.';
  if (isKineticKind(kind)) return 'Kinetic files are imported on their own.';
  return 'Kinetic does not recognize this file. It imports .kpath, .kauto, and kinetic.project.json files, and PathPlanner .path, .auto, settings.json, and navgrid.json files.';
}

const errText = (e: unknown) => (e instanceof InteropError || e instanceof Error ? e.message : String(e));

/**
 * Converts the PathPlanner files of an import into Kinetic paths, autos, and project changes, with one outcome per
 * file in the order picked.  settings.json is read first (the robot block the others see), then the paths (so the
 * autos follow renamed paths), then the autos and navgrids.  Nothing is applied here.
 */
export function planPathPlannerImport(sources: readonly ImportSource[], choice: ImportFieldChoice, ctx: ImportContext): ImportPlan {
  const base = ctx.project;
  const field: PPFieldOptions = { frame: base.frame, fieldSizeIn: base.fieldSizeIn, sourceFieldSizeIn: choice.sourceFieldSizeIn, originCorner: choice.originCorner };
  let project: KProject = base;
  let changed = false;
  const paths: KPath[] = [];
  const autos: KAuto[] = [];
  const used: Record<FileKind, Set<string>> = { path: new Set(), auto: new Set() };
  const outcomes = new Map<ImportSource, ImportFileOutcome>();
  let robotSet = false;
  let keepOutsAdded = 0;

  const unique = (kind: FileKind, name: string): string => {
    const free = (n: string) => !ctx.taken(kind, n) && !used[kind].has(n);
    let out = name;
    // Names are at most 64 characters (model.ts isValidName), so a long name is cut to fit its number.
    for (let n = 2; !free(out); n++) out = `${name.slice(0, 64 - 1 - String(n).length).replace(/[ .]+$/, '')} ${n}`;
    used[kind].add(out);
    return out;
  };
  const renamedNote = (kind: FileKind, from: string, to: string): ImportNote => ({
    level: 'info',
    text: `Imported as “${to}”: ${ctx.taken(kind, from) ? `this project already has ${kind === 'auto' ? 'an auto' : 'a path'} named “${from}”` : `another file of this import is also named “${from}”`}.`,
  });
  const outcome = (s: ImportSource): ImportFileOutcome => ({ fileName: s.fileName, kind: s.kind, target: null, report: emptyReport(), notes: [], error: null });

  const ordered = [...sources].sort((a, b) => {
    const ia = KIND_ORDER.indexOf(a.kind);
    const ib = KIND_ORDER.indexOf(b.kind);
    return (ia < 0 ? KIND_ORDER.length : ia) - (ib < 0 ? KIND_ORDER.length : ib);
  });
  // PathPlanner path name (the file stem) to the Kinetic path name it is imported as.
  const pathNames: Record<string, string> = {};

  for (const s of ordered) {
    const o = outcome(s);
    outcomes.set(s, o);
    const problem = importKindProblem(s.kind);
    if (problem) {
      o.error = problem;
      continue;
    }
    if (s.json === undefined) {
      o.error = 'The file is not JSON.';
      continue;
    }
    try {
      if (s.kind === 'pp-settings') {
        const r = importSettings(s.json, { base: project.robot });
        project = {
          ...project,
          robot: r.robot,
          ...(r.constraints ? { defaultConstraints: r.constraints } : {}),
          ...(r.holonomic !== null ? { holonomic: r.holonomic } : {}),
        };
        changed = true;
        robotSet = true;
        o.report = r.report;
        o.target = 'Robot settings in Project settings';
      } else if (s.kind === 'pp-path') {
        const ppName = stemOf(s.fileName);
        const r = importPath(s.json, { ...field, name: ppName });
        const name = unique('path', r.kpath.name);
        if (name !== r.kpath.name) o.notes.push(renamedNote('path', r.kpath.name, name));
        const kpath: KPath = { ...r.kpath, name };
        pathNames[ppName] = name;
        paths.push(kpath);
        // Linked waypoints the project does not know yet: registered at the imported anchor (project frame).
        const linked = { ...project.linkedWaypoints };
        let added = 0;
        const elsewhere = new Set<string>();
        for (const w of kpath.waypoints) {
          if (!w.linkedName) continue;
          const at = linked[w.linkedName];
          if (!at) {
            linked[w.linkedName] = { ...w.anchor };
            added++;
          } else if (Math.hypot(at.x - w.anchor.x, at.y - w.anchor.y) > 0.01) elsewhere.add(w.linkedName);
        }
        for (const n of elsewhere)
          o.notes.push({
            level: 'warn',
            text: `“${n}” is already a linked waypoint in this project, at another spot. This path's waypoint keeps the spot from PathPlanner until that linked waypoint is moved.`,
          });
        if (added) {
          project = { ...project, linkedWaypoints: linked };
          changed = true;
          o.report.converted.push(`${plural(added, 'linked waypoint name')} added to the project.`);
        }
        o.report = { converted: [...r.report.converted, ...o.report.converted], approximated: r.report.approximated, dropped: r.report.dropped };
        o.target = `Path “${name}”`;
      }
    } catch (e) {
      o.error = errText(e);
    }
  }

  // The autos, after every path's final name is known.
  const knownPath = (n: string) => ctx.taken('path', n) || paths.some((p) => p.name === n);
  for (const s of ordered) {
    const o = outcomes.get(s)!;
    if (o.error || o.target || (s.kind !== 'pp-auto' && s.kind !== 'pp-navgrid')) continue;
    try {
      if (s.kind === 'pp-auto') {
        const r = importAuto(s.json, { ...field, name: stemOf(s.fileName), pathNames });
        if (r.choreoAuto) {
          o.error = 'This auto runs Choreo trajectories (choreoAuto), which cannot be imported yet.';
          continue;
        }
        const name = unique('auto', r.kauto.name);
        if (name !== r.kauto.name) o.notes.push(renamedNote('auto', r.kauto.name, name));
        autos.push({ ...r.kauto, name });
        const missing = r.pathRefs.filter((n) => !knownPath(n));
        if (missing.length)
          o.notes.push({
            level: 'warn',
            text: `Uses ${missing.length === 1 ? 'a path' : 'paths'} that ${missing.length === 1 ? 'is' : 'are'} not in this import or the project: ${listText(missing.map((n) => `“${n}”`))}. Import ${missing.length === 1 ? 'it' : 'them'} too, or the auto shows a missing path.`,
          });
        o.report = r.report;
        o.target = `Auto “${name}”`;
      } else {
        const r = importNavgrid(s.json, field);
        const ids = new Set(project.keepOut.map((k) => k.id));
        const names = new Set(project.keepOut.map((k) => k.name));
        let n = 1;
        const added: KKeepOut[] = r.keepOuts.map((k) => {
          while (ids.has(`pathplanner-${n}`) || names.has(`PathPlanner area ${n}`)) n++;
          const id = `pathplanner-${n}`;
          const name = `PathPlanner area ${n}`;
          ids.add(id);
          names.add(name);
          return { ...k, id, name };
        });
        if (added.length) {
          project = { ...project, keepOut: [...project.keepOut, ...added] };
          changed = true;
          keepOutsAdded += added.length;
        }
        o.report = r.report;
        o.target = added.length ? `${plural(added.length, 'no-go area')} in Project settings` : 'No no-go areas (nothing blocked on this field)';
      }
    } catch (e) {
      o.error = errText(e);
    }
  }

  const parts: string[] = [];
  if (paths.length) parts.push(plural(paths.length, 'path'));
  if (autos.length) parts.push(plural(autos.length, 'auto'));
  if (robotSet) parts.push('the robot settings');
  if (keepOutsAdded) parts.push(plural(keepOutsAdded, 'no-go area'));
  return { paths, autos, project: changed ? project : null, files: sources.map((s) => outcomes.get(s)!), summary: listText(parts) };
}
