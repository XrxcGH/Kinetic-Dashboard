// What one frame of the Auto Builder field editor shows: the project, the view, and the open path or auto, with the maps
// between their coordinates and the screen.
import type { AllianceColor, KAuto, KPath, KPoint, KProject } from '@shared/protocol';
import { FIELD_TILE_BAND, legendAside, makeView, toField, toScreen, type View } from '../../field/fieldView';
import { autoTimeline, pathIssues, pathTrajectory } from '../derived';
import type { CollisionIssue } from '../math/collision';
import { flipPath, flipsFor, fromPedro, toPedro } from '../math/frames';
import type { AutoTimeline } from '../math/timeline';
import { physicalCaps, type Trajectory } from '../math/trajectory';
import { shownState } from '../optimize/ui/state';
import { activeEntry, allPaths, useAutoBuilder, type AutoBuilderState } from '../store';
import type { ToScreen } from './draw';
import { curvePolyline, type CurvePoint, type DisplayFlip } from './geometry';

export interface PathModel {
  name: string;
  doc: KPath;
  /** The path as shown (flipped for the previewed alliance when needed). */
  disp: KPath;
  dflip: DisplayFlip;
  traj: Trajectory | null;
  trajError: string | null;
  /** Display-frame curve polyline with t. */
  curve: CurvePoint[];
  issues: CollisionIssue[];
  vPhys: number;
  holonomic: boolean;
  /** Display frame -> screen, screen -> display frame. */
  scr: ToScreen;
  inv(sx: number, sy: number): KPoint;
}

export interface AutoModel {
  name: string;
  doc: KAuto;
  tl: AutoTimeline;
}

export interface Model {
  s: AutoBuilderState;
  project: KProject;
  S: number;
  tiles: number;
  alliance: AllianceColor;
  flipping: boolean;
  view: View;
  /** Project frame -> screen and back. */
  pscr: ToScreen;
  pinv(sx: number, sy: number): KPoint;
  pm: PathModel | null;
  am: AutoModel | null;
}

const dispCache = new WeakMap<KPath, WeakMap<KProject, KPath>>();
/** The path as shown: flipped when the previewed alliance is not the drawn one (cached). */
export function displayPath(p: KPath, project: KProject, flip: boolean): KPath {
  if (!flip) return p;
  let m = dispCache.get(p);
  if (!m) dispCache.set(p, (m = new WeakMap()));
  let d = m.get(project);
  if (!d) {
    d = flipPath(p, project);
    m.set(project, d);
  }
  return d;
}

const curveCache = new WeakMap<KPath, CurvePoint[]>();
export function curveOf(p: KPath): CurvePoint[] {
  let c = curveCache.get(p);
  if (!c) curveCache.set(p, (c = curvePolyline(p, 40)));
  return c;
}

/** A number with d decimals, or a dash when it is not finite (canvas text and the field's accessible summary). */
export const fmt = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');

/** The model of the current store state for a canvas of w x h px. */
export function buildModel(w: number, h: number): Model {
  const s = shownState(useAutoBuilder.getState());
  const project = s.project;
  const S = project.fieldSizeIn;
  const tiles = Math.max(1, Math.round(project.fieldTiles || 6));
  const alliance: AllianceColor = s.view.alliance ?? project.defaultAlliance;
  const flipping = flipsFor(project, alliance);
  // The tile letters and numbers go in a band outside the field (as on the Field widget), so they never sit under
  // the field's own labels, the path, or a legend.
  const e = activeEntry(s);
  const full = makeView(w, h, S, s.view.rot, s.view.mirror, 14, FIELD_TILE_BAND);
  // an open auto has a route legend: the field moves aside for it when that is enough to keep it off the field
  const view = e?.kind === 'auto' ? legendAside(full, w) : full;
  const pscr: ToScreen = (x, y) => {
    const p = toPedro(project.frame, S, x, y);
    return toScreen(view, p.x, p.y);
  };
  const pinv = (sx: number, sy: number): KPoint => {
    const [x, y] = toField(view, sx, sy);
    return fromPedro(project.frame, S, x, y);
  };
  let pm: PathModel | null = null;
  let am: AutoModel | null = null;
  if (e && e.kind === 'path') {
    const doc = e.doc as KPath;
    const disp = displayPath(doc, project, flipping);
    const tr = pathTrajectory(doc, project, alliance);
    const caps = physicalCaps(project);
    const frame = doc.frame;
    const scr: ToScreen = (x, y) => {
      const p = toPedro(frame, S, x, y);
      return toScreen(view, p.x, p.y);
    };
    const inv = (sx: number, sy: number): KPoint => {
      const [x, y] = toField(view, sx, sy);
      return fromPedro(frame, S, x, y);
    };
    let issues: CollisionIssue[] = [];
    try {
      issues = pathIssues(doc, project).filter((i) => i.alliance === alliance);
    } catch {
      issues = [];
    }
    pm = {
      name: e.name,
      doc,
      disp,
      dflip: { flip: flipping ? project.allianceFlip : null, frame, S },
      traj: tr.traj,
      trajError: tr.error,
      curve: curveOf(disp),
      issues,
      vPhys: Number.isFinite(caps.vPhys) && caps.vPhys > 0 ? caps.vPhys : 60,
      holonomic: doc.holonomic ?? project.holonomic,
      scr,
      inv,
    };
  } else if (e && e.kind === 'auto') {
    const doc = e.doc as KAuto;
    am = { name: e.name, doc, tl: autoTimeline(doc, allPaths(s), project, alliance) };
  }
  return { s, project, S, tiles, alliance, flipping, view, pscr, pinv, pm, am };
}
