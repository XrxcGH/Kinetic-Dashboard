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
