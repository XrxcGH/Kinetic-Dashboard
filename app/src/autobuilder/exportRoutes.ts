// Auto Builder files as route sheets (CONTROLLERS-SPEC section 8.3 and 8.4, plan P14): a .kauto (or a .kpath on its own,
// for "Include paths") becomes a RoutePlan with buildTimeline + routePlanFor, the same plan the robot publishes and the
// editor draws, for either alliance.  The sources come from the open Auto Builder project (its store, unsaved edits
// included: the Auto Builder menu) or from the project folder on disk (Settings > Project folder: the Autos & Field
// "All routes…" dialog), read through projectRootInfo, native.autos.list, and native.autos.read.
import type { AllianceColor, KAuto, KPath, KProject } from '@shared/protocol';
import type { RouteSheetSource } from '../components/export/routeSheetAdapter';
import type { RouteSheetField } from '../field/fieldSheet';
import type { Rotation } from '../field/fieldView';
import { parseRoutePlan, type RoutePlanView } from '../field/routePlan';
import { errorText } from '../lib/text';
import { native } from '../lib/ipc';
import type { SheetKeepOuts } from '../field/fieldSheetLayout';
import { projectToField } from './fieldProject';
import { projectRootInfo } from './io';
import { parseLoaded } from './ioCore';
import { flipPath, flipsFor } from './math/frames';
import { buildTimeline, routePlanFor } from './math/timeline';
import { tryGenerateTrajectory } from './math/trajectory';
import { allPaths, useAutoBuilder } from './store';

/** An auto's or a path's files, with the project they belong to. */
export interface RouteDocs {
  project: KProject;
  autos: KAuto[];
  paths: Record<string, KPath>;
}

/** The plan of an auto for one alliance (paths flipped when it is not the alliance the files are drawn for). */
export function planForAuto(auto: KAuto, paths: Record<string, KPath>, project: KProject, alliance: AllianceColor): RoutePlanView | null {
  try {
    const flip = flipsFor(project, alliance);
    const trajectory = (name: string) => {
      const p = paths[name];
      return p ? tryGenerateTrajectory(flip ? flipPath(p, project) : p, project).traj : null;
    };
    const tl = buildTimeline(auto, trajectory, project, alliance);
    return parseRoutePlan(routePlanFor(tl, auto, project, alliance, project.frame));
  } catch {
    return null;
  }
}

/** A path on its own as a plan: start, the drive with its event markers, and the end. */
export function planForPath(path: KPath, project: KProject, alliance: AllianceColor): RoutePlanView | null {
  const auto: KAuto = { version: 1, name: path.name, startingPose: null, resetPose: true, command: { type: 'sequential', children: [{ type: 'path', path: path.name }] } };
  return planForAuto(auto, { [path.name]: path }, project, alliance);
}

/** The field of a project's sheets: its size, tiles, preset, frame, and robot (with bumpers). */
export function projectSheetField(project: KProject, view: { rot: Rotation; mirror: boolean } = { rot: 0, mirror: false }): RouteSheetField {
  const r = project.robot;
  return {
    S: project.fieldSizeIn,
    tiles: project.fieldTiles,
    presetId: project.fieldPreset || null,
    frame: project.frame,
    rot: view.rot,
    mirror: view.mirror,
    robotW: r.widthIn + 2 * r.bumperIn,
    robotL: r.lengthIn + 2 * r.bumperIn,
  };
}

/**
 * The project's no-go areas on a sheet drawn for `alliance` (in Pedro inches, as the Field widget gets them), or null
 * when none is turned on.  An auto runs in AUTO, so AUTO-only areas apply; "Show no-go areas" decides whether they show.
 */
export function projectSheetKeepOuts(project: KProject, alliance: AllianceColor): SheetKeepOuts | null {
  // only the areas are read (the source and its label are for the Field widget's settings hint)
  const areas = projectToField(project, 'autobuilder', '').keepOuts;
  return areas.some((k) => k.enabled) ? { areas, alliance, autoNow: true, byOption: true } : null;
}

/** Export sources for every auto and path of the docs, drawn for `shown` by default (the view's or the project's alliance). */
export function routeDocSources(docs: RouteDocs, view?: { rot: Rotation; mirror: boolean }, shown?: AllianceColor | null): { autos: RouteSheetSource[]; paths: RouteSheetSource[] } {
  const { project } = docs;
  const field = projectSheetField(project, view);
  const own = shown ?? project.defaultAlliance;
  const perAlliance = project.allianceFlip !== 'none';
  const sheetOf = (name: string, plan: (a: AllianceColor) => RoutePlanView | null) => (alliance: AllianceColor | null) => {
    const a = alliance ?? own;
    const p = plan(a);
    return p ? { plan: p, name, topic: name, field, keepOuts: projectSheetKeepOuts(project, a) } : null;
  };
  const autos = [...docs.autos]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(
      (auto): RouteSheetSource => ({
        key: `auto:${auto.name}`,
        name: auto.name,
        kind: 'auto',
        perAlliance,
        ownAlliance: own,
        sheet: sheetOf(auto.name, (a) => planForAuto(auto, docs.paths, project, a)),
      }),
    );
  const paths = Object.values(docs.paths)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(
      (path): RouteSheetSource => ({
        key: `path:${path.name}`,
        name: path.name,
        kind: 'path',
        perAlliance,
        ownAlliance: own,
        sheet: sheetOf(path.name, (a) => planForPath(path, project, a)),
      }),
    );
  return { autos, paths };
}

/** The open Auto Builder project's autos and paths (unsaved edits included). */
export function openRouteDocs(): RouteDocs {
  const s = useAutoBuilder.getState();
  const autos: KAuto[] = [];
  for (const e of Object.values(s.files)) if (e.kind === 'auto') autos.push(e.doc as KAuto);
  return { project: s.project, autos, paths: allPaths(s) };
}

/** The export sources of the open Auto Builder project, in its view (rotation, mirror, and previewed alliance). */
export function openRouteSources(): { autos: RouteSheetSource[]; paths: RouteSheetSource[] } {
  const s = useAutoBuilder.getState();
  return routeDocSources(openRouteDocs(), { rot: s.view.rot, mirror: s.view.mirror }, s.view.alliance ?? s.project.defaultAlliance);
}

/** One source of the open Auto Builder file (the auto or path open in the editor), or null when nothing is open. */
export function openFileSource(): RouteSheetSource | null {
  const s = useAutoBuilder.getState();
  const e = s.active ? s.files[s.active] : null;
  if (!e) return null;
  const all = openRouteSources();
  return (e.kind === 'auto' ? all.autos : all.paths).find((x) => x.name === e.name) ?? null;
}

/**
 * The project folder's autos and paths (Settings > Project folder), read from disk.  `note` says why there are none:
 * no project folder (or the browser), no Auto Builder files there, or a read error.
 */
export async function loadProjectRouteDocs(): Promise<{ docs: RouteDocs | null; note: string }> {
  const info = await projectRootInfo();
  if (!info) return { docs: null, note: 'Choose your FTC project folder in Settings to add the Auto Builder autos.' };
  if (!info.exists) return { docs: null, note: 'The project folder has no Auto Builder autos yet.' };
  try {
    const list = await native.autos.list(info.root);
    const texts = [];
    for (const f of list) texts.push({ path: f.path, text: await native.autos.read(info.root, f.path) });
    const r = parseLoaded(texts, 'project');
    if (!r.project) return { docs: null, note: 'The project folder has no kinetic.project.json, so its autos cannot be drawn.' };
    const autos: KAuto[] = [];
    const paths: Record<string, KPath> = {};
    for (const e of r.entries) {
      if (e.kind === 'auto') autos.push(e.doc as KAuto);
      else paths[e.name] = e.doc as KPath;
    }
    const skipped = r.errors.length ? ` ${r.errors.length} file${r.errors.length === 1 ? '' : 's'} could not be read.` : '';
    return { docs: { project: r.project, autos, paths }, note: autos.length ? skipped.trim() : `The project folder has no autos.${skipped}` };
  } catch (e) {
    return { docs: null, note: `The project folder could not be read: ${errorText(e)}` };
  }
}

/** The project folder's export sources (see loadProjectRouteDocs). */
export async function loadProjectRouteSources(view?: { rot: Rotation; mirror: boolean }, shown?: AllianceColor | null): Promise<{ autos: RouteSheetSource[]; paths: RouteSheetSource[]; note: string }> {
  const { docs, note } = await loadProjectRouteDocs();
  if (!docs) return { autos: [], paths: [], note };
  return { ...routeDocSources(docs, view, shown), note };
}
