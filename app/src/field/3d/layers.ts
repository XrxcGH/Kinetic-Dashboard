// The 3D field's layer registry (ROBOT3D-SPEC §3, the UI row and the expansion box note; item 8 plan S12, C12).
//
// A layer is {id, label, defaultOn, build, update, dispose}: the layers panel lists them in this order with a switch
// each, and the view builds a layer the first time it is shown, hides it (no rebuild) when it is switched off, calls
// `update` on every shown layer when something changed, and frees everything on `dispose`.
//
// The ids are fixed here; the builders come from the files that own the objects and are registered by the view
// (`registry.register(id, impl)`): field (`fieldMesh.ts`), robot, ghosts, and trails (`poseObjects.ts`
// `poseLayerImpls`), trajectories and keep-outs (S13 `planObjects.ts`), POIs, measurements, and labels (later steps).
// `expansionBox` is reserved with no builder: PRACTICE-MATCH-SPEC T17 registers it later (a dashed wireframe at the
// robot pose, outlined and labeled when a part reaches past it; its wording is about risk only, never a ruling). A
// layer without a builder lists as not available and draws nothing.
//
// Node-importable: three's Group only, relative runtime imports with .ts, no DOM.
import { Group, type Object3D } from 'three';
import { disposeObject } from './renderer.ts';

export type LayerId =
  | 'field'
  | 'robot'
  | 'ghosts'
  | 'trails'
  | 'trajectories'
  | 'keepOuts'
  | 'pois'
  | 'measurements'
  | 'labels'
  | 'expansionBox';

export interface LayerInfo {
  id: LayerId;
  /** The switch's label in the layers panel (sentence case). */
  label: string;
  /** Shown when the view opens with no saved choice. */
  defaultOn: boolean;
  /** Reserved for a later feature: listed, never built until a builder is registered. */
  reserved?: boolean;
}

/** Every layer, in panel and draw order. */
export const LAYERS: readonly LayerInfo[] = [
  { id: 'field', label: 'Field', defaultOn: true },
  { id: 'robot', label: 'Robot', defaultOn: true },
  { id: 'ghosts', label: 'Ghosts', defaultOn: true },
  { id: 'trails', label: 'Trails', defaultOn: true },
  { id: 'trajectories', label: 'Trajectories', defaultOn: true },
  { id: 'keepOuts', label: 'No-go areas', defaultOn: true },
  { id: 'pois', label: 'Points of interest', defaultOn: true },
  { id: 'measurements', label: 'Measurements', defaultOn: true },
  { id: 'labels', label: 'Labels', defaultOn: true },
  { id: 'expansionBox', label: 'Expansion box', defaultOn: false, reserved: true },
];

export const LAYER_IDS: readonly LayerId[] = LAYERS.map((l) => l.id);

/** The layer ids that have no builder in this version. */
export const RESERVED_LAYER_IDS: readonly LayerId[] = LAYERS.filter((l) => l.reserved).map((l) => l.id);

const INFO = new Map<string, LayerInfo>(LAYERS.map((l) => [l.id, l]));
const ORDER = new Map<string, number>(LAYERS.map((l, i) => [l.id, i]));

export function isLayerId(v: unknown): v is LayerId {
  return typeof v === 'string' && INFO.has(v);
}

/** Known ids in panel order, each once (unknown ones dropped). */
export function layerOrder(ids: Iterable<string>): LayerId[] {
  const seen = new Set<LayerId>();
  for (const id of ids) if (isLayerId(id)) seen.add(id);
  return [...seen].sort((a, b) => (ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0));
}

export type LayerVisibility = Record<LayerId, boolean>;

/** Every layer at its default. */
export function defaultLayerVisibility(): LayerVisibility {
  const out = {} as LayerVisibility;
  for (const l of LAYERS) out[l.id] = l.defaultOn;
  return out;
}

/** A saved choice ({id: boolean}) over the defaults: unknown keys and non-boolean values are ignored. */
export function parseLayerVisibility(raw: unknown): LayerVisibility {
  const out = defaultLayerVisibility();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (isLayerId(k) && typeof v === 'boolean') out[k] = v;
  return out;
}

/** How a layer is built, kept current, and freed. */
export interface LayerImpl<Ctx> {
  /**
   * Makes the layer's objects. Called the first time the layer is shown; null = nothing to draw now, and the registry
   * asks again on the next update while the layer is shown.
   */
  build(ctx: Ctx): Object3D | null;
  /**
   * Keeps the objects current; true when something changed (the view renders a frame). `tick` grows by one per
   * registry update, so layers sharing one source can update it once.
   */
  update?(object: Object3D, ctx: Ctx, tick: number): boolean | void;
  /** Frees the objects (default: remove from the parent and free every geometry, material, and texture). */
  dispose?(object: Object3D): void;
}

/** One row of the layers panel. */
export interface LayerRow {
  id: LayerId;
  label: string;
  on: boolean;
  /** Has a builder (a reserved layer without one is listed, switched off, and draws nothing). */
  available: boolean;
}

interface Slot<Ctx> {
  impl: LayerImpl<Ctx> | null;
  object: Object3D | null;
}

/** The layers of one 3D view. `root` goes in the scene; each built layer's object is a child, in panel order. */
export class LayerRegistry<Ctx> {
  readonly root = new Group();
  private ctx: Ctx;
  private on: LayerVisibility;
  private slots = new Map<LayerId, Slot<Ctx>>();
  private tick = 0;
  private disposed = false;

  constructor(ctx: Ctx, opts: { visibility?: Partial<LayerVisibility> | unknown; impls?: Partial<Record<LayerId, LayerImpl<Ctx>>> } = {}) {
    this.root.name = 'field3d.layers';
    this.ctx = ctx;
    this.on = parseLayerVisibility(opts.visibility);
    for (const id of LAYER_IDS) this.slots.set(id, { impl: null, object: null });
    for (const id of layerOrder(Object.keys(opts.impls ?? {}))) {
      const impl = opts.impls?.[id];
      if (impl) this.register(id, impl);
    }
  }

  /** Gives a layer its builder (or takes it away with null), freeing the objects of the one it replaces. */
  register(id: LayerId, impl: LayerImpl<Ctx> | null): void {
    if (this.disposed) return;
    const slot = this.slots.get(id);
    if (!slot) return;
    this.free(slot);
    slot.impl = impl;
    if (impl && this.on[id]) this.build(id, slot);
  }

  /** The context the builders and updates read (the next update uses it). */
  setContext(ctx: Ctx): void {
    this.ctx = ctx;
  }

  isAvailable(id: LayerId): boolean {
    return !!this.slots.get(id)?.impl;
  }

  /** Shown: switched on and has a builder. */
  isOn(id: LayerId): boolean {
    return this.on[id] && this.isAvailable(id);
  }

  /** The switch values, available or not (to save). */
  visibility(): LayerVisibility {
    return { ...this.on };
  }

  /**
   * Switches a layer; returns true when what is drawn changed. A layer built now is brought up to date at once (its
   * `update` runs with a new tick), so it never shows stale until the next registry update.
   */
  setOn(id: LayerId, on: boolean): boolean {
    if (this.disposed || !isLayerId(id) || this.on[id] === on) return false;
    this.on[id] = on;
    const slot = this.slots.get(id) as Slot<Ctx>;
    if (!slot.impl) return false;
    if (on && !slot.object && this.build(id, slot) && slot.object && slot.impl.update) {
      slot.impl.update(slot.object, this.ctx, ++this.tick);
    }
    if (slot.object) slot.object.visible = on;
    return true;
  }

  /** The layer's object (null when not built or nothing to draw). */
  object(id: LayerId): Object3D | null {
    return this.slots.get(id)?.object ?? null;
  }

  /** The layers panel rows, in order. */
  list(): LayerRow[] {
    return LAYERS.map((l) => ({ id: l.id, label: l.label, on: this.isOn(l.id), available: this.isAvailable(l.id) }));
  }

  /** Updates every shown layer (with a new context when given); true when any changed. */
  update(ctx?: Ctx): boolean {
    if (this.disposed) return false;
    if (ctx !== undefined) this.ctx = ctx;
    const tick = ++this.tick;
    let changed = false;
    for (const id of LAYER_IDS) {
      const slot = this.slots.get(id) as Slot<Ctx>;
      if (!slot.impl || !this.on[id]) continue;
      // a builder that had nothing to draw is asked again
      if (!slot.object && this.build(id, slot)) changed = true;
      if (slot.object && slot.impl.update && slot.impl.update(slot.object, this.ctx, tick)) changed = true;
    }
    return changed;
  }

  /** Frees every layer and removes the root. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    for (const slot of this.slots.values()) this.free(slot);
    this.disposed = true;
    this.root.removeFromParent();
    this.root.clear();
  }

  /** Builds the layer's objects; true when there is something to draw. */
  private build(id: LayerId, slot: Slot<Ctx>): boolean {
    const object = slot.impl?.build(this.ctx) ?? null;
    slot.object = object;
    if (!object) return false;
    object.visible = this.on[id];
    object.userData.layerId = id;
    this.root.add(object);
    // keep the children in panel order
    this.root.children.sort((a, b) => (ORDER.get(a.userData.layerId) ?? 0) - (ORDER.get(b.userData.layerId) ?? 0));
    return true;
  }

  private free(slot: Slot<Ctx>) {
    const o = slot.object;
    slot.object = null;
    if (!o) return;
    if (slot.impl?.dispose) slot.impl.dispose(o);
    else {
      o.removeFromParent();
      disposeObject(o);
    }
    if (o.parent === this.root) o.removeFromParent();
  }
}
