// The 3D Field page's UI audit states (item 8 plan S14, C14). While the UI audit runs (`lib/canvasAudit.ts`
// canvasAuditOn(), set only by scripts/ui-audit), the page puts `window.__kinetic3d = { listStates, enter, sample }`
// on the window; the audit's one visitField3d walks the states in order, enters each, and captures the page. Outside
// the audit nothing is installed.
//
// The states of this step (S14) are made by the view (`Field3dView.tsx` `field3dAuditStates`): the box robot, the demo
// robot, each camera view, and the layers panel. A later ROBOT3D step adds its states in its own file through
// `addField3dAuditStates` (an import dialog, the POI editor, ...); scripts/ui-audit/audit.mjs never changes for them.
//
// `sample()` reads back a grid of pixels from a frame drawn right then, so the audit can tell a rendered scene from a
// blank canvas (headless Chrome renders WebGL only with SwiftShader; plan risk 4).
import { canvasAuditOn } from '../../lib/canvasAudit';

/** One audit state: its name (the capture's state label) and how to get there. */
export interface Field3dAuditState {
  name: string;
  /** Puts the page in this state; resolves once the scene shows it. */
  enter(): Promise<void> | void;
}

/** What `sample()` reports about the frame. */
export interface Field3dSample {
  /** 'running', 'paused', 'contextLost', 'disposed', or 'noWebgl2' / 'failed' when the view could not start. */
  status: string;
  /** Distinct colors among the sampled pixels (1 = one flat color: a blank canvas, or a camera right against a wall). */
  distinct: number;
  /** Pixels sampled. */
  samples: number;
  /** WebGL draw calls in the sampled frame (0 = nothing was drawn). */
  calls: number;
}

export interface Field3dAuditApi {
  listStates(): string[];
  /** Enters a state by name; false when there is no such state (or it failed). */
  enter(name: string): Promise<boolean>;
  sample(): Field3dSample;
}

type Win = typeof globalThis & { __kinetic3d?: Field3dAuditApi };

const groups = new Map<string, readonly Field3dAuditState[]>();
let sampler: (() => Field3dSample) | null = null;

function api(): Field3dAuditApi {
  return {
    listStates: () => [...groups.values()].flat().map((s) => s.name),
    async enter(name) {
      const s = [...groups.values()].flat().find((x) => x.name === name);
      if (!s) return false;
      try {
        await s.enter();
        return true;
      } catch {
        return false;
      }
    },
    sample: () => (sampler ? sampler() : { status: 'none', distinct: 0, samples: 0, calls: 0 }),
  };
}

function install() {
  const w = globalThis as Win;
  if (groups.size || sampler) w.__kinetic3d = api();
  else delete w.__kinetic3d;
}

/**
 * Registers a group of audit states (the view's, or a later step's) under `key`, in the order given; groups list in
 * the order they were added. Returns the unregister. A no-op outside the audit.
 */
export function addField3dAuditStates(key: string, states: readonly Field3dAuditState[]): () => void {
  if (!canvasAuditOn()) return () => {};
  groups.set(key, states);
  install();
  return () => {
    if (groups.get(key) === states) groups.delete(key);
    install();
  };
}

/** Registers the frame sampler (the view's). Returns the unregister. A no-op outside the audit. */
export function setField3dSampler(fn: () => Field3dSample): () => void {
  if (!canvasAuditOn()) return () => {};
  sampler = fn;
  install();
  return () => {
    if (sampler === fn) sampler = null;
    install();
  };
}

/** The robot model state an audit state reads (`Field3dPanelContext.robot`). */
interface RobotNow {
  kind: string;
  loading: boolean;
}

/**
 * Shows the demo robot for a panel's audit states, through the Robot model card's buttons, and resolves once it is
 * drawn. The card offers "Use the demo robot" only while the box shows, so from a model a panel showed (the Align and
 * save states leave one) it goes back to the box first. Each wait gives up after 8 seconds.
 */
export async function showDemoRobot(robot: () => RobotNow): Promise<void> {
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 40));
  };
  const press = async (sel: string) => {
    await until(() => !!document.querySelector<HTMLButtonElement>(`${sel}:not(:disabled)`));
    document.querySelector<HTMLButtonElement>(`${sel}:not(:disabled)`)?.click();
  };
  const shows = (kind: string) => robot().kind === kind && !robot().loading;
  if (shows('demo')) return;
  await until(() => !robot().loading);
  if (robot().kind === 'model') {
    await press('[data-f3-use-box]');
    await until(() => shows('box'));
  }
  if (robot().kind !== 'demo') await press('[data-f3-use-demo]');
  await until(() => shows('demo'));
}

// ------------------------------------------------------------------------------------------------ 8 S17 points of interest
// The Points of interest panel's states (PoiPanel.tsx): the list, the editor open on a point, and the editor open on a
// camera point (its field of view and resolution). Each state shows the demo robot (its POIs) and every layer first, so
// it reads the same whichever state ran before it.

/** What the POI states need from the panel. */
export interface PoiAuditHooks {
  /** Shows the demo robot; resolves once it is drawn. */
  showDemo(): Promise<void>;
  /** Switches every layer on. */
  allLayers(): void;
  /** Opens the editor on a POI (null closes it). */
  select(id: string | null): void;
  /** The first camera POI, or the first other POI ('other'); null when there is none. */
  firstOf(type: 'camera' | 'other'): string | null;
  /** Scrolls the panel, the editor, or the editor's camera fields into view. */
  scrollTo(part: 'panel' | 'editor' | 'camera'): void;
}

/** The POI state names, in order. */
export const POI_AUDIT_STATES = ['Points of interest: list', 'Points of interest: editor', 'Points of interest: camera point'] as const;

/**
 * Registers the POI states (a no-op outside the audit). They are added after the current task's other registrations
 * (a microtask later, before the audit can read the list), so they list after the view's own states. Returns the
 * unregister.
 */
export function addPoiAuditStates(h: PoiAuditHooks): () => void {
  if (!canvasAuditOn()) return () => {};
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  const prepare = async (open: 'camera' | 'other' | null) => {
    await h.showDemo();
    h.allLayers();
    h.select(open ? h.firstOf(open) : null);
    await frames();
    h.scrollTo(open === 'camera' ? 'camera' : open ? 'editor' : 'panel');
    await frames();
  };
  const states: Field3dAuditState[] = [
    { name: POI_AUDIT_STATES[0], enter: () => prepare(null) },
    { name: POI_AUDIT_STATES[1], enter: () => prepare('other') },
    { name: POI_AUDIT_STATES[2], enter: () => prepare('camera') },
  ];
  let off: (() => void) | null = null;
  let gone = false;
  queueMicrotask(() => {
    if (!gone) off = addField3dAuditStates('s17-poi', states);
  });
  return () => {
    gone = true;
    off?.();
  };
}
