// The Auto Builder project as the field layer sees it: the robot size (bumpers included) and the no-go areas in Pedro
// inches, plus where they came from.  The Field widget reads this store; it never imports the Auto Builder (layer rule:
// field/ sits below widgets/ and autobuilder/).  The Auto Builder publishes into it (autobuilder/fieldBridge.ts):
// live from the open project, else from the project folder or the robot through a loader it registers here.
//
// Loading is lazy and quiet: requestFieldProject() runs the loader once until invalidateFieldProject() (the robot
// connected again, or the project folder changed), and nothing loads before a Field view asks for it.  It imports
// nothing but zustand, so it has a node test (tests/projectInfo.test.mjs).
import { create } from 'zustand';

export type FieldAlliance = 'both' | 'red' | 'blue';
export type FieldProjectSource = 'autobuilder' | 'folder' | 'robot';
export type FieldProjectStatus = 'none' | 'loading' | 'ready' | 'missing' | 'error';

/** One no-go area in Pedro inches: a polygon (rectangles too) or a circle. */
export interface FieldKeepOut {
  id: string;
  name: string;
  /** Corners in Pedro inches (rectangles and polygons); null for a circle. */
  poly: [number, number][] | null;
  /** Center and radius in Pedro inches; null for a polygon. */
  circle: { x: number; y: number; r: number } | null;
  /** The clearance the robot keeps (in). */
  marginIn: number;
  /** The robots that must avoid it. */
  alliance: FieldAlliance;
  /** Only during AUTO. */
  autoOnly: boolean;
  /** Off areas are kept (the Field widget skips them). */
  enabled: boolean;
}

/** The field-level view of an Auto Builder project. */
export interface FieldProject {
  source: FieldProjectSource;
  /** Where it came from, in words ("the open Auto Builder project"). */
  label: string;
  /** Bumpers included. */
  robot: { w: number; l: number };
  keepOuts: FieldKeepOut[];
  defaultAlliance: 'red' | 'blue';
  /** The field the project is for (the widget skips the areas on a field of another size). */
  fieldSizeIn: number;
}

export interface FieldProjectState {
  project: FieldProject | null;
  status: FieldProjectStatus;
  /** Why there is no project ('missing', 'error'); '' otherwise. */
  message: string;
}

/**
 * Whether an area applies to the shown alliance and match period: it is on, its scope is both alliances or the shown
 * one, and it is not AUTO-only or AUTO is on now.  The same rule as activeKeepOuts in autobuilder/math/collision.ts.
 */
export function keepOutApplies(k: FieldKeepOut, alliance: 'red' | 'blue', autoNow: boolean): boolean {
  return k.enabled && (k.alliance === 'both' || k.alliance === alliance) && (!k.autoOnly || autoNow);
}

/** The name with its scope in words, so color is never the only cue: "Red half · red only, AUTO only". */
export function keepOutLabel(k: Pick<FieldKeepOut, 'name' | 'alliance' | 'autoOnly'>): string {
  const tags: string[] = [];
  if (k.alliance !== 'both') tags.push(`${k.alliance} only`);
  if (k.autoOnly) tags.push('AUTO only');
  const name = k.name.trim() || 'No-go area';
  return tags.length ? `${name} · ${tags.join(', ')}` : name;
}

export const useFieldProject = create<FieldProjectState>(() => ({ project: null, status: 'none', message: '' }));

/** Publishes the project (or why there is none).  Unchanged values keep the store quiet. */
export function setFieldProject(next: { project: FieldProject | null; status: FieldProjectStatus; message?: string }) {
  const cur = useFieldProject.getState();
  const message = next.message ?? '';
  if (cur.project === next.project && cur.status === next.status && cur.message === message) return;
  useFieldProject.setState({ project: next.project, status: next.status, message });
}

type Loader = () => Promise<void> | void;
let loader: Loader | null = null;
/** A Field view asked for the project at least once (nothing loads before). */
let wanted = false;
/** The loader ran since the last invalidation. */
let fresh = false;

function runLoader() {
  if (!loader) return;
  fresh = true;
  try {
    void Promise.resolve(loader()).catch(() => {
      /* the loader reports its own failures through setFieldProject */
    });
  } catch {
    /* same */
  }
}

/** Registers the function that finds and loads the project (the Auto Builder bridge). */
export function setFieldProjectLoader(fn: Loader | null) {
  loader = fn;
  fresh = false;
  if (wanted) runLoader();
}

/** Asks for the project: runs the loader once (until invalidated).  A no-op without a loader. */
export function requestFieldProject() {
  wanted = true;
  if (!loader || fresh) return;
  runLoader();
}

/** The sources may have changed (the robot connected again, another project folder): load again if anyone asked. */
export function invalidateFieldProject() {
  fresh = false;
  if (wanted) runLoader();
}
