// What an imported file is, and the plan of a PathPlanner or Choreo import (INTEROP-SPEC §6.7, item 11 S4 and S5).  The
// Auto Builder's importFile (io.ts) sorts the picked files with detectImportKind: Kinetic files keep their own import,
// PathPlanner and Choreo files go to the import dialog (panels/ImportDialog.tsx), which shows planPathPlannerImport's
// result (the field mapping options, then each file's report) before anything changes.  Pure: no DOM, no store, no I/O
// (node --test runs it by type stripping, so erasable TypeScript only).
//
// Taken names: a path or auto whose name is already in the project (or earlier in the same import) gets the existing
// rename treatment of importFile (store.ts uniqueName: "Name 2", "Name 3", ...), never an overwrite, and the autos of the
// same import follow the renamed paths.
//
// Choreo: a .chor sets the robot settings like PathPlanner's settings.json; a .traj becomes a read-only sampled path or
// a path re-fit to editable anchors (the dialog's choice, with the largest distance from Choreo's samples shown), one
// path per split plus a sequential auto for a split trajectory.  A PathPlanner auto with choreoAuto: true names Choreo
// trajectories ("<name>", or "<name>.<k>" for split k), so it is imported only together with its .traj files.
//
// Export for PathPlanner (item 11 S7, INTEROP Q6): planPathPlannerExport turns the project and its paths into the files
// of a PathPlanner folder (settings.json, paths/<name>.path, and navgrid.json), each with its report; io.ts writes them.
// Autos are not exported (Q6 default).  A read-only sampled path (a Choreo trajectory's samples, item 11 plan C2) is
// refused with a plain sentence: the spec names no export for it, and its samples are not a path to edit in PathPlanner.
import type { KAuto, KCommandNode, KKeepOut, KPath, KProject } from '@shared/protocol';
import type { CatalogMotor } from '../../../shared/motorCatalog.ts';
import { baseName } from '../../lib/paths.ts';
import { listText } from '../../lib/text.ts';
import { isSampledPath, pathSource, type FileKind } from '../model.ts';
import { MECANUM_WARNING, importChor, importTraj } from './choreo.ts';
import { importAuto, importNavgrid, importPath, importSettings, type PPFieldOptions, type PPOriginCorner } from './pathplanner.ts';
import { exportNavgrid, exportPath, exportSettings } from './pathplannerExport.ts';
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

/** The file picker's filter: Kinetic, PathPlanner (.path, .auto, settings.json, navgrid.json), Choreo (.chor, .traj), and JSON. */
export const IMPORT_ACCEPT = '.kpath,.kauto,.path,.auto,.chor,.traj,.json,application/json';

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

/** True when the dialog must ask how the source field sits on the project's (paths, autos, navgrids, and trajectories). */
export function needsFieldOptions(kinds: readonly ImportKind[]): boolean {
  return kinds.some((k) => k === 'pp-path' || k === 'pp-auto' || k === 'pp-navgrid' || k === 'choreo-traj');
}

const isChoreoKind = (k: ImportKind) => k === 'choreo-project' || k === 'choreo-traj';
const isPathPlannerKind = (k: ImportKind) => k === 'pp-path' || k === 'pp-auto' || k === 'pp-settings' || k === 'pp-navgrid';

/** The tools the files come from, for the dialog's words: "PathPlanner", "Choreo", or "PathPlanner and Choreo". */
export function importToolsLabel(kinds: readonly ImportKind[]): string {
  const tools = [kinds.some(isPathPlannerKind) || !kinds.some(isChoreoKind) ? 'PathPlanner' : '', kinds.some(isChoreoKind) ? 'Choreo' : ''].filter(Boolean);
  return listText(tools);
}

// ------------------------------------------------------------------------------------------------ plan

/** One picked file that is not a Kinetic file.  `json` is undefined when its text is not JSON. */
export interface ImportSource {
  /** The file name as picked (no folder). */
  fileName: string;
  kind: ImportKind;
  json: unknown;
}

/** How a Choreo trajectory comes in: read-only on its samples, or re-fit to editable anchors. */
export type ChoreoImportMode = 'sampled' | 'refit';

/** The dialog's questions; the frame and the project's field size come from the project. */
export interface ImportFieldChoice {
  /** The source tool's field side, inches. */
  sourceFieldSizeIn: number;
  originCorner: PPOriginCorner;
  /** Choreo trajectories: 'sampled' (default) or 'refit'. */
  choreoMode?: ChoreoImportMode;
}

export interface ImportContext {
  project: KProject;
  /** True when the project already has a path or auto of this name. */
  taken(kind: FileKind, name: string): boolean;
  /** True when the project has a path of exactly this name, capitals included (default: taken). */
  hasPath?(name: string): boolean;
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
  /** A Choreo trajectory: how it came in and the largest distance between Choreo's samples and the Kinetic path. */
  choreo?: { mode: ChoreoImportMode; maxDeviationIn: number; toleranceIn: number };
}

export interface ImportPlan {
  paths: KPath[];
  autos: KAuto[];
  /** The project with the imported robot settings, no-go areas, and linked waypoints; null when nothing changes it. */
  project: KProject | null;
  files: ImportFileOutcome[];
  /** "2 paths, 1 auto, and the robot settings"; empty when nothing would be imported. */
  summary: string;
  /** Warnings about the whole import (Choreo on a mecanum or X-drive robot), shown once above the files. */
  notes: ImportNote[];
  /** The largest distance between Choreo's samples and the imported paths, inches; null without a Choreo trajectory. */
  choreoMaxDeviationIn: number | null;
}

const KIND_ORDER: ImportKind[] = ['pp-settings', 'choreo-project', 'pp-path', 'choreo-traj', 'pp-auto', 'pp-navgrid'];

/** A path step of a Choreo auto that names a whole split trajectory; replaced by its parts in order. */
const WHOLE_TRAJ = '\u0000choreo:';

/** Path steps that name a whole split trajectory become a sequential group of its parts. */
function expandWholeTrajectories(c: KCommandNode, parts: Record<string, string[]>): KCommandNode {
  if (c.type === 'path') {
    if (!c.path.startsWith(WHOLE_TRAJ)) return c;
    const names = parts[c.path.slice(WHOLE_TRAJ.length)] ?? [];
    return names.length === 1 ? { type: 'path', path: names[0] } : { type: 'sequential', children: names.map((path) => ({ type: 'path', path })) };
  }
  if (c.type === 'sequential' || c.type === 'parallel' || c.type === 'race' || c.type === 'deadline')
    return { type: c.type, children: c.children.map((k) => expandWholeTrajectories(k, parts)) };
  return c;
}

function pathRefsOf(c: KCommandNode, out: string[] = []): string[] {
  if (c.type === 'path') {
    if (!out.includes(c.path)) out.push(c.path);
  } else if (c.type === 'sequential' || c.type === 'parallel' || c.type === 'race' || c.type === 'deadline') for (const k of c.children) pathRefsOf(k, out);
  return out;
}

/** The report without the mecanum warning (the plan shows it once for the whole import). */
const withoutMecanum = (r: ImportReport): ImportReport => ({ ...r, approximated: r.approximated.filter((l) => l !== MECANUM_WARNING) });

const stemOf = (fileName: string) => baseName(fileName).replace(/\.[^.]+$/, '');

/** Why a file of this kind is not part of a PathPlanner import, or null when it is. */
export function importKindProblem(kind: ImportKind): string | null {
  if (KIND_ORDER.includes(kind)) return null;
  if (isKineticKind(kind)) return 'Kinetic files are imported on their own.';
  return 'Kinetic does not recognize this file. It imports .kpath, .kauto, and kinetic.project.json files, PathPlanner .path, .auto, settings.json, and navgrid.json files, and Choreo .chor and .traj files.';
}

const errText = (e: unknown) => (e instanceof InteropError || e instanceof Error ? e.message : String(e));

/**
 * Converts the PathPlanner and Choreo files of an import into Kinetic paths, autos, and project changes, with one
 * outcome per file in the order picked.  settings.json and .chor are read first (the robot block the others see), then
 * the paths and trajectories (so the autos follow renamed paths), then the autos and navgrids.  Nothing is applied here.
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
  let mecanum = false;
  let choreoMaxDeviationIn: number | null = null;

  const unique = (kind: FileKind, name: string): string => {
    const free = (n: string) => !ctx.taken(kind, n) && !used[kind].has(n.toLowerCase());
    let out = name;
    // Names are at most 64 characters (model.ts isValidName), so a long name is cut to fit its number.
    for (let n = 2; !free(out); n++) out = `${name.slice(0, 64 - 1 - String(n).length).replace(/[ .]+$/, '')} ${n}`;
    used[kind].add(out.toLowerCase());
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
  // Choreo trajectory names as PathPlanner's Choreo autos write them: "<name>" (a split one: a marker that expands to
  // its parts) and "<name>.<k>" for split k, to the Kinetic path names.
  const choreoNames: Record<string, string> = {};
  const choreoParts: Record<string, string[]> = {};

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
      } else if (s.kind === 'choreo-project') {
        const r = importChor(s.json, { base: project.robot });
        if (robotSet) o.notes.push({ level: 'info', text: "Another file of this import also sets the robot settings; where both set a value, this file's value is used." });
        project = { ...project, robot: r.robot };
        changed = true;
        robotSet = true;
        mecanum = mecanum || r.mecanumWarning;
        o.report = withoutMecanum(r.report);
        o.target = 'Robot settings in Project settings';
      } else if (s.kind === 'choreo-traj') {
        const stem = stemOf(s.fileName);
        const r = importTraj(s.json, {
          ...field,
          name: stem,
          file: baseName(s.fileName),
          mode: choice.choreoMode === 'refit' ? 'refit' : 'sampled',
          drivetrain: project.robot.drivetrain,
        });
        const renamed: Record<string, string> = {};
        r.kpaths.forEach((k, i) => {
          const name = unique('path', k.name);
          if (name !== k.name) o.notes.push(renamedNote('path', k.name, name));
          renamed[k.name] = name;
          paths.push({ ...k, name });
          // Split i is "<name>.<i>" in PathPlanner's Choreo autos, whatever Kinetic names it.
          if (r.kpaths.length > 1) choreoNames[`${stem}.${i}`] = name;
        });
        const finals = r.kpaths.map((k) => renamed[k.name]);
        choreoParts[stem] = finals;
        choreoNames[stem] = finals.length === 1 ? finals[0] : `${WHOLE_TRAJ}${stem}`;
        let autoName: string | null = null;
        if (r.kauto) {
          autoName = unique('auto', r.kauto.name);
          if (autoName !== r.kauto.name) o.notes.push(renamedNote('auto', r.kauto.name, autoName));
          autos.push({ ...r.kauto, name: autoName, command: { type: 'sequential', children: finals.map((path) => ({ type: 'path', path })) } });
        }
        mecanum = mecanum || r.mecanumWarning;
        o.report = withoutMecanum(r.report);
        o.choreo = { mode: r.mode, maxDeviationIn: r.maxDeviationIn, toleranceIn: r.toleranceIn };
        choreoMaxDeviationIn = Math.max(choreoMaxDeviationIn ?? 0, r.maxDeviationIn);
        o.target = autoName ? `${plural(finals.length, 'path')} and auto “${autoName}”` : `Path “${finals[0]}”`;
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
  const knownPath = (n: string) => (ctx.hasPath?.(n) ?? ctx.taken('path', n)) || paths.some((p) => p.name === n);
  for (const s of ordered) {
    const o = outcomes.get(s)!;
    if (o.error || o.target || (s.kind !== 'pp-auto' && s.kind !== 'pp-navgrid')) continue;
    try {
      if (s.kind === 'pp-auto') {
        const choreoAuto = !!s.json && typeof s.json === 'object' && (s.json as Record<string, unknown>).choreoAuto === true;
        if (choreoAuto && !Object.keys(choreoParts).length) {
          o.error = 'This auto runs Choreo trajectories (choreoAuto). Import it together with the Choreo .traj files it uses.';
          continue;
        }
        const r = importAuto(s.json, { ...field, name: stemOf(s.fileName), pathNames: choreoAuto ? choreoNames : pathNames });
        const command = choreoAuto ? (expandWholeTrajectories(r.kauto.command, choreoParts) as KAuto['command']) : r.kauto.command;
        const name = unique('auto', r.kauto.name);
        if (name !== r.kauto.name) o.notes.push(renamedNote('auto', r.kauto.name, name));
        autos.push({ ...r.kauto, name, command });
        const missing = pathRefsOf(command).filter((n) => !knownPath(n));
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
  const notes: ImportNote[] = mecanum ? [{ level: 'warn', text: MECANUM_WARNING }] : [];
  return { paths, autos, project: changed ? project : null, files: sources.map((s) => outcomes.get(s)!), summary: listText(parts), notes, choreoMaxDeviationIn };
}

// ------------------------------------------------------------------------------------------------ export plan

/** The export dialog's answers: the PathPlanner field (as on import) and which files to write. */
export interface ExportChoice {
  /** PathPlanner's field side, inches. */
  sourceFieldSizeIn: number;
  originCorner: PPOriginCorner;
  /** settings.json from the robot settings. */
  settings: boolean;
  /** paths/<name>.path for every path. */
  paths: boolean;
  /** navgrid.json from the no-go areas. */
  navgrid: boolean;
}

/** One file of an export: its place in the PathPlanner folder, its text, and its report; error set = not written. */
export interface ExportFileOutcome {
  /** Relative to the chosen folder, with "/" ("settings.json", "paths/Left 1.path"). */
  fileName: string;
  /** What it holds, in plain words, or null when it is not written. */
  target: string | null;
  report: ImportReport;
  notes: ImportNote[];
  error: string | null;
  /** The file text (2-space JSON, as PathPlanner writes it), or null when it is not written. */
  text: string | null;
}

export interface ExportPlan {
  /** settings.json first, then the paths by name, then navgrid.json. */
  files: ExportFileOutcome[];
  /** "the robot settings, 3 paths, and the no-go areas"; empty when nothing would be written. */
  summary: string;
}

/** The PathPlanner file name of a path (PathPlanner names a path by its file). */
export const exportPathFileName = (name: string) => `paths/${name}.path`;

const jsonText = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** Why a sampled path is not exported, in one plain sentence (with what to do instead). */
export function sampledExportProblem(p: KPath): string {
  const tool = pathSource(p)?.tool === 'choreo' ? 'Choreo' : 'another tool';
  return `This path is read-only: its waypoints are the samples of a ${tool} trajectory. Choose Make editable (re-fit) in the Inspector to export it.`;
}

/**
 * The files an export writes, from the project as it is in the editor (unsaved changes included): settings.json from
 * the robot block, one .path per path (sampled paths refused), and navgrid.json from the no-go areas, each with its
 * report.  The PathPlanner folder names are added to settings.json's pathFolders.  Nothing is written here.
 */
export function planPathPlannerExport(project: KProject, paths: readonly KPath[], choice: ExportChoice, motors: readonly CatalogMotor[]): ExportPlan {
  const files: ExportFileOutcome[] = [];
  const outcome = (fileName: string): ExportFileOutcome => ({ fileName, target: null, report: emptyReport(), notes: [], error: null, text: null });
  const sorted = [...paths].sort((a, b) => a.name.localeCompare(b.name));
  const exported = choice.paths ? sorted.filter((p) => !isSampledPath(p)) : [];
  let written = 0;
  let pathsWritten = 0;
  let settings = false;
  let navgrid = false;

  if (choice.settings) {
    const o = outcome('settings.json');
    try {
      const r = exportSettings(project.robot, { motors, defaultConstraints: project.defaultConstraints, holonomic: project.holonomic, batteryScale: project.batteryScale });
      const folders = [...new Set(exported.map((p) => p.folder).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b));
      if (folders.length) {
        r.json.pathFolders = folders;
        r.report.converted.push(`${plural(folders.length, 'path folder')} to pathFolders.`);
      }
      o.report = r.report;
      o.text = jsonText(r.json);
      o.target = 'Robot settings';
      settings = true;
      written++;
    } catch (e) {
      o.error = errText(e);
    }
    files.push(o);
  }

  if (choice.paths) {
    const names = new Map<string, string>();
    for (const p of sorted) {
      const o = outcome(exportPathFileName(p.name));
      const twin = names.get(p.name.toLowerCase());
      if (twin !== undefined) {
        o.error = `“${twin}” and “${p.name}” differ only by capitals, and a folder on most laptops can keep only one of them. Rename one of them to export both.`;
        files.push(o);
        continue;
      }
      if (isSampledPath(p)) {
        o.error = sampledExportProblem(p);
        files.push(o);
        continue;
      }
      try {
        const r = exportPath(p, { fieldSizeIn: project.fieldSizeIn, sourceFieldSizeIn: choice.sourceFieldSizeIn, originCorner: choice.originCorner, batteryScale: project.batteryScale });
        o.report = r.report;
        o.text = jsonText(r.json);
        o.target = `Path “${p.name}”`;
        names.set(p.name.toLowerCase(), p.name);
        pathsWritten++;
        written++;
      } catch (e) {
        o.error = errText(e);
      }
      files.push(o);
    }
  }

  if (choice.navgrid) {
    const o = outcome('navgrid.json');
    try {
      const r = exportNavgrid(project.keepOut, project.robot, {
        frame: project.frame,
        fieldSizeIn: project.fieldSizeIn,
        sourceFieldSizeIn: choice.sourceFieldSizeIn,
        originCorner: choice.originCorner,
      });
      o.report = r.report;
      o.text = jsonText(r.json);
      const used = project.keepOut.filter((k) => k.enabled).length;
      o.target = used ? `${plural(used, 'no-go area')}` : 'An open field (no no-go areas)';
      navgrid = true;
      written++;
    } catch (e) {
      o.error = errText(e);
    }
    files.push(o);
  }

  const parts: string[] = [];
  if (settings) parts.push('the robot settings');
  if (pathsWritten) parts.push(plural(pathsWritten, 'path'));
  if (navgrid) parts.push('the no-go areas');
  return { files, summary: written ? listText(parts) : '' };
}
