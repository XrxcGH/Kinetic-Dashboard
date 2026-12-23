// The points of interest (POIs) of the robot model on the 3D Field page (ROBOT3D-SPEC §2; item 8 plan S17): a zustand
// store with the POIs in shared/robot3d.ts's `Poi` and `PoiCamera` shapes (keys exactly as `robot3dToJson` writes
// them), add, edit, delete, and undo, and `updatePoi(name, patch)` for the camera-pose helper (VISION V21) to call.
//
// Persistence (amendments W14-g and W16-f): while a model is shown that the model store (modelStore.ts, item 8 S16)
// holds, its POIs live in that model's sidecar (robot3d.json): they load from it and each change goes back into it, and
// once the model is saved they are written into the saved robot3d.json. Until the model is first saved they are also
// kept in localStorage, as every other model's are, so a reload loses nothing; a model's points from localStorage come
// into its sidecar once, when its sidecar has none, and leave localStorage when the model is saved. The box, the demo
// robot, and a model the model store does not hold keep their POIs in localStorage under `kinetic.robot3d.pois.<model>`.
// The demo robot starts from the POIs of its own robot3d.json (the panel passes them as the seed). "Export robot3d.json"
// writes a `kinetic.robot3d/1` file through `robot3dToJson`, and `POI_EXPORT_PLACES` says where it goes: the project's
// assets folder (KineticRobot.ASSET_PATH, built into the robot app) or the robot's Kinetic folder
// (KineticRobot.STORAGE_SUBDIR / FILE_NAME, where a newer copy wins).
//
// Every edit is checked first (`poiPatchProblems`), so the store never holds a value KineticRobot or `parseRobot3d`
// would refuse: names are unique (robot code asks for a point by its name), pitch is -90 to 90, a camera's field of view
// is between 0 and 180 degrees, and its resolution is whole pixels.
//
// The label ink (`poiLabelInks`) is the POI color moved toward the theme's text color until it reads at 4.5:1 on the
// panel color (field/fieldView.ts `readableInk`, passed in, since fieldView.ts cannot load in node), checked in the
// light and dark themes.
//
// Node-importable: zustand and pure modules only, relative runtime imports with .ts, localStorage read only when present.
import { create } from 'zustand';
import { contrast, parseHex, type Rgb } from '../../../shared/colorMath.ts';
import {
  CAMERA_PRESETS, POI_TYPES, POI_TYPE_COLOR, POI_TYPE_LABEL, ROBOT3D_FORMAT, cameraFromPreset, cameraPreset, emptyRobot3d, findPoi, newPoi, parseRobot3d,
  robot3dToJson, uniquePoiId, type Poi, type PoiCamera, type PoiType, type Robot3d,
} from '../../../shared/robot3d.ts';
import { useModelStore } from './modelStore.ts';
import { decimalPoint } from '../../lib/num.ts';

// ------------------------------------------------------------------------------------------------ storage and export

/** The localStorage key prefix; the model key follows (`box`, `demo`, or `model:<name>`). */
export const POI_STORAGE_PREFIX = 'kinetic.robot3d.pois.';

/** KineticRobot.FILE_NAME, ASSET_PATH, and STORAGE_SUBDIR (robot/src/com/kinetic/KineticRobot.java; a test compares them). */
export const ROBOT3D_FILE_NAME = 'robot3d.json';
export const ROBOT3D_ASSET_PATH = `kinetic/robot/${ROBOT3D_FILE_NAME}`;
export const ROBOT3D_STORAGE_SUBDIR = 'robot';

/** Where an exported robot3d.json goes: the project's assets (built into the robot app) or the robot's Kinetic folder. */
export const POI_EXPORT_PLACES = {
  project: `TeamCode/src/main/assets/${ROBOT3D_ASSET_PATH}`,
  robot: `/sdcard/FIRST/kinetic/${ROBOT3D_STORAGE_SUBDIR}/${ROBOT3D_FILE_NAME}`,
} as const;

/** Which model the POIs belong to: the panel context's robot model kind and name. */
export interface PoiModelRef {
  kind: 'box' | 'demo' | 'model';
  name: string;
}

/** The model part of the storage key: `box`, `demo`, or `model:<name>`. */
export function poiModelKey(ref: PoiModelRef): string {
  return ref.kind === 'model' ? `model:${ref.name.trim()}` : ref.kind;
}

/** What localStorage holds for one model: a robot3d.json with only the format and the POIs. */
export function poisStorageText(pois: readonly Poi[]): string {
  return JSON.stringify({ format: ROBOT3D_FORMAT, pois });
}

/** The POIs stored under a model key, read with `parseRobot3d` (so a hand-edited value gets its defaults); null when none. */
export function readStoredPois(text: string | null | undefined): Poi[] | null {
  if (!text) return null;
  const parsed = parseRobot3d(text).value;
  return parsed ? parsed.pois : null;
}

/** The exported file: a POIs-only `kinetic.robot3d/1` sidecar (no model file), as KineticRobot reads it. */
export function exportRobot3d(modelName: string, pois: readonly Poi[]): Robot3d {
  return { ...emptyRobot3d(modelName), pois: pois.map(clonePoi) };
}

/** The exported file's text (two-space indent, final newline). */
export function exportRobot3dText(modelName: string, pois: readonly Poi[]): string {
  return robot3dToJson(exportRobot3d(modelName, pois));
}

// ------------------------------------------------------------------------------------------------ palette and label ink

/** The marker colors offered in the editor (the POI type colors and one more), with names for screen readers. */
export const POI_PALETTE: readonly { hex: string; name: string }[] = [
  { hex: POI_TYPE_COLOR.camera, name: 'Blue' },
  { hex: POI_TYPE_COLOR.intake, name: 'Green' },
  { hex: POI_TYPE_COLOR.shooterExit, name: 'Red' },
  { hex: POI_TYPE_COLOR.sensor, name: 'Purple' },
  { hex: POI_TYPE_COLOR.wheel, name: 'Gray' },
  { hex: POI_TYPE_COLOR.centerOfMass, name: 'Yellow' },
  { hex: POI_TYPE_COLOR.custom, name: 'Light blue' },
  { hex: '#f2994a', name: 'Orange' },
];

export type PoiTheme = 'light' | 'dark';

/** The panel color and text color of each default theme (app/src/styles/brand.css --panel and --text; a test compares). */
export const POI_LABEL_THEMES: Record<PoiTheme, { bg: string; ink: string }> = {
  light: { bg: '#fdfbff', ink: '#1e1530' },
  dark: { bg: '#1f1832', ink: '#f5f1fb' },
};

/** WCAG AA for label text. */
export const POI_LABEL_MIN_CONTRAST = 4.5;

/** field/fieldView.ts `readableInk(color, bg, ink, min)`: `color` moved toward `ink` until it reads on `bg`. */
export type ReadableInk = (color: string, bg: string, ink: string, min?: number) => string;

export interface PoiLabelInk {
  /** The label text color (as readableInk returns it). */
  ink: string;
  /** Its contrast on the theme's panel color. */
  ratio: number;
  ok: boolean;
}

/** `#rrggbb` or `rgb(r,g,b)` to [r, g, b]. */
function rgbOfInk(c: string): Rgb | null {
  const hex = parseHex(c);
  if (hex) return hex;
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c.trim());
  return m ? [+m[1], +m[2], +m[3]] : null;
}

/** The label ink for one theme's panel color and text color (any theme, custom colors too). */
export function poiLabelInk(color: string, bg: string, themeInk: string, readable: ReadableInk): PoiLabelInk {
  const ink = readable(color, bg, themeInk, POI_LABEL_MIN_CONTRAST);
  const a = rgbOfInk(ink);
  const b = rgbOfInk(bg);
  const ratio = a && b ? contrast(a, b) : 1;
  return { ink, ratio, ok: ratio >= POI_LABEL_MIN_CONTRAST - 1e-9 };
}

/** The label ink of a POI color in the light and the dark theme. */
export function poiLabelInks(color: string, readable: ReadableInk): Record<PoiTheme, PoiLabelInk> {
  return {
    light: poiLabelInk(color, POI_LABEL_THEMES.light.bg, POI_LABEL_THEMES.light.ink, readable),
    dark: poiLabelInk(color, POI_LABEL_THEMES.dark.bg, POI_LABEL_THEMES.dark.ink, readable),
  };
}

// ------------------------------------------------------------------------------------------------ checks

/** A change to one POI. `camera: null` removes the camera fields; a partial camera merges into the current one. */
export type PoiPatch = Partial<Omit<Poi, 'id' | 'camera'>> & { camera?: Partial<PoiCamera> | null };

export interface PoiProblem {
  /** The field: `name`, `xIn`, `pitchDeg`, `camera.hfovDeg`, `camera.resolution`, ... */
  field: string;
  message: string;
}

export interface PoiEditResult {
  ok: boolean;
  /** Why the change was refused (empty when ok). */
  problems: PoiProblem[];
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const NUMBER_TEXT = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** Plain names of the number fields, for messages. */
export const POI_FIELD_NAME: Record<string, string> = {
  xIn: 'X',
  yIn: 'Y',
  zIn: 'Z',
  yawDeg: 'Yaw',
  pitchDeg: 'Pitch',
  rollDeg: 'Roll',
  'camera.hfovDeg': 'Horizontal field of view',
  'camera.vfovDeg': 'Vertical field of view',
  'camera.width': 'Width',
  'camera.height': 'Height',
};

/** Reads a number typed in a field: the number, or a message in words. */
export function parsePoiNumber(text: string, field: string): { value: number } | { error: string } {
  const t = text.trim();
  // null ("1,000") is refused below: it could mean 1 or 1000
  const plain = decimalPoint(t);
  const what = POI_FIELD_NAME[field] ?? 'This field';
  if (!t) return { error: `${what} needs a number, like 7.5.` };
  if (plain === null || !NUMBER_TEXT.test(plain)) return { error: `${what} needs a number, like 7.5, not "${text.trim().slice(0, 20)}".` };
  const value = Number(plain);
  if (!Number.isFinite(value)) return { error: `${what} is too large.` };
  return { value };
}

/** The range check of a number field (after it parsed): a message, or '' when the value is fine. */
export function poiNumberProblem(field: string, value: number): string {
  const what = POI_FIELD_NAME[field] ?? 'This field';
  if (!Number.isFinite(value)) return `${what} needs a number, like 7.5.`;
  if (field === 'pitchDeg' && (value < -90 || value > 90)) return 'Pitch must be from -90 to 90 degrees (for an upside-down mount, add roll 180).';
  if ((field === 'camera.hfovDeg' || field === 'camera.vfovDeg') && (value <= 0 || value >= 180)) return `${what} must be more than 0 and less than 180 degrees.`;
  if ((field === 'camera.width' || field === 'camera.height') && (!Number.isInteger(value) || value < 1)) return `${what} must be a whole number of pixels, 1 or more.`;
  if (Math.abs(value) > 10000) return `${what} must be from -10000 to 10000.`;
  return '';
}

/** The problems a name would have among `others` (the other POIs): empty, or already used. */
export function poiNameProblem(name: string, others: readonly Pick<Poi, 'name'>[]): string {
  const n = name.trim();
  if (!n) return 'Enter a name. Robot code asks for a point by its name.';
  if (others.some((p) => p.name.trim().toLowerCase() === n.toLowerCase())) return `Another point is named "${n}". Each point needs its own name, because robot code asks for a point by its name.`;
  return '';
}

/** The problems a color would have: '' when it is #rrggbb. */
export function poiColorProblem(color: string): string {
  return HEX_COLOR.test(color.trim()) ? '' : 'Use a color like #2f80ed: # and six digits or letters a to f.';
}

/**
 * Applies `patch` to `poi` without checking it (types follow: a camera POI gets camera fields, others lose them). A
 * typed yaw or pitch drops an explicit `direction` (it wins over yaw and pitch in the app, and KineticRobot reads only
 * yaw, pitch, and roll), so the numbers in the editor are the direction the point has.
 */
export function applyPoiPatch(poi: Poi, patch: PoiPatch): Poi {
  const { camera, ...rest } = patch;
  const next: Poi = { ...poi, ...rest, id: poi.id };
  if ((patch.yawDeg !== undefined || patch.pitchDeg !== undefined) && patch.direction === undefined) delete next.direction;
  if (typeof next.color === 'string') next.color = next.color.trim().toLowerCase();
  if (camera === null) delete next.camera;
  else if (camera) {
    const base = poi.camera ?? cameraFromPreset(CAMERA_PRESETS[0]);
    const cam: PoiCamera = { ...base, ...camera };
    cam.resolution = [cam.resolution[0], cam.resolution[1]];
    // a preset id records that the values came from it, so it goes once a value differs
    const preset = cameraPreset(cam.preset);
    if (
      cam.preset !== undefined &&
      (!preset || preset.hfovDeg !== cam.hfovDeg || preset.vfovDeg !== cam.vfovDeg || preset.resolution[0] !== cam.resolution[0] || preset.resolution[1] !== cam.resolution[1])
    ) {
      delete cam.preset;
    }
    next.camera = cam;
  }
  if (next.type === 'camera' && !next.camera) next.camera = cameraFromPreset(CAMERA_PRESETS[0]);
  if (next.type !== 'camera' && next.camera && patch.type !== undefined) delete next.camera;
  return next;
}

/** Every problem the patched POI would have (only the patched fields are checked). */
export function poiPatchProblems(poi: Poi, patch: PoiPatch, others: readonly Poi[]): PoiProblem[] {
  const out: PoiProblem[] = [];
  if (patch.name !== undefined) {
    const m = typeof patch.name === 'string' ? poiNameProblem(patch.name, others) : 'Enter a name.';
    if (m) out.push({ field: 'name', message: m });
  }
  if (patch.color !== undefined) {
    const m = typeof patch.color === 'string' ? poiColorProblem(patch.color) : poiColorProblem('');
    if (m) out.push({ field: 'color', message: m });
  }
  if (patch.type !== undefined && !(POI_TYPES as readonly unknown[]).includes(patch.type)) out.push({ field: 'type', message: 'Choose one of the point types.' });
  for (const f of ['label', 'notes'] as const) {
    if (patch[f] !== undefined && typeof patch[f] !== 'string') out.push({ field: f, message: 'Expected text.' });
  }
  if (patch.visible !== undefined && typeof patch.visible !== 'boolean') out.push({ field: 'visible', message: 'Expected shown or hidden.' });
  for (const f of ['xIn', 'yIn', 'zIn', 'yawDeg', 'pitchDeg', 'rollDeg'] as const) {
    const v = patch[f];
    if (v === undefined) continue;
    const m = typeof v === 'number' ? poiNumberProblem(f, v) : `${POI_FIELD_NAME[f]} needs a number, like 7.5.`;
    if (m) out.push({ field: f, message: m });
  }
  if (patch.direction !== undefined) {
    const d = patch.direction;
    if (!Array.isArray(d) || d.length !== 3 || !d.every((n) => typeof n === 'number' && Number.isFinite(n)) || d.every((n) => n === 0)) {
      out.push({ field: 'direction', message: 'A direction needs three numbers that are not all 0.' });
    }
  }
  const cam = patch.camera;
  if (cam) {
    for (const f of ['hfovDeg', 'vfovDeg'] as const) {
      const v = cam[f];
      if (v === undefined) continue;
      const m = typeof v === 'number' ? poiNumberProblem(`camera.${f}`, v) : `${POI_FIELD_NAME[`camera.${f}`]} needs a number, like 54.5.`;
      if (m) out.push({ field: `camera.${f}`, message: m });
    }
    if (cam.resolution !== undefined) {
      const r = cam.resolution;
      if (!Array.isArray(r) || r.length !== 2) out.push({ field: 'camera.resolution', message: 'The resolution needs a width and a height in pixels.' });
      else {
        const w = poiNumberProblem('camera.width', r[0]);
        const h = poiNumberProblem('camera.height', r[1]);
        if (w) out.push({ field: 'camera.width', message: w });
        if (h) out.push({ field: 'camera.height', message: h });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ the store

/** Undo keeps this many steps. */
export const POI_UNDO_LIMIT = 100;

/**
 * "Place on the model" (item 8 S18, amendment W17-e): the Points of interest panel turns it on and picks the point it
 * places; the 3D view (Field3dView.tsx, field/3d/picking.ts) then places and aims that point with the pointer and the
 * keys, through `edit` (a drag is one undo step: its edits share one `coalesce` key), and writes what it did in `note`.
 */
export interface PoiPlaceState {
  /** The view's pointer places and aims a point (off: the pointer moves the camera, as always). */
  on: boolean;
  /** The point it places (null, or an id no longer in the list: the first point). */
  id: string | null;
  /** Snap without holding Shift (for touch and pen). */
  snap: boolean;
  /** The last placement in words, for the panel's status line ('' = none). */
  note: string;
}

/** Place mode off, nothing chosen. */
export const POI_PLACE_OFF: Readonly<PoiPlaceState> = { on: false, id: null, snap: false, note: '' };

/** The point "Place on the model" places: the chosen one while it is in the list, else the first point, else null. */
export function placeTargetId(s: { pois: readonly Pick<Poi, 'id'>[]; place: Pick<PoiPlaceState, 'id'> }): string | null {
  if (s.place.id && s.pois.some((p) => p.id === s.place.id)) return s.place.id;
  return s.pois[0]?.id ?? null;
}

interface Snapshot {
  pois: Poi[];
  selectedId: string | null;
}

export interface PoiStoreState {
  /** The model these POIs belong to (`poiModelKey`), '' before a model is loaded. */
  modelKey: string;
  /** The model's display name (the exported file's `name`). */
  modelName: string;
  pois: Poi[];
  /** The POI open in the editor, or null. */
  selectedId: string | null;
  /** Earlier states, newest last. */
  past: Snapshot[];
  /** A plain message when the last save to this computer failed, else ''. */
  saveError: string;
  /** Shows the POIs of a model: the stored ones, else a copy of `seed` (the demo robot's), else none. Clears undo. */
  loadModel(ref: PoiModelRef, name: string, seed?: readonly Poi[]): void;
  select(id: string | null): void;
  /** Adds a POI of this type at the tracking point, with a free name and id, selects it, and returns it. */
  add(type: PoiType): Poi;
  /**
   * Changes the POI with this id. Refused (nothing changes) when a value is bad. Edits with the same `coalesce` key in
   * a row are one undo step (typing in one field).
   */
  edit(id: string, patch: PoiPatch, coalesce?: string): PoiEditResult;
  /** Changes the POI with this name (or id), for the camera-pose helper (VISION V21). Same checks as `edit`. */
  updatePoi(name: string, patch: PoiPatch): PoiEditResult;
  /** Deletes a POI; undo brings it back. */
  remove(id: string): boolean;
  /** Goes back one step; false when there is nothing to undo. */
  undo(): boolean;
  /** "Place on the model" (8 S18): on or off, the point it places, snapping, and its status line. */
  place: PoiPlaceState;
  /** Changes the place state (only the fields given). */
  setPlace(patch: Partial<PoiPlaceState>): void;
}

/** A deep copy of a POI (its arrays and camera too). */
export function clonePoi(p: Poi): Poi {
  return JSON.parse(JSON.stringify(p)) as Poi;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const SAVE_FAILED = 'Not saved on this computer (its browser storage is full or turned off). Export robot3d.json to keep these points.';

/** A free name from `base`: `Camera`, `Camera 2`, ... */
export function uniquePoiName(pois: readonly Pick<Poi, 'name'>[], base: string): string {
  const used = new Set(pois.map((p) => p.name.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

function idBase(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'poi';
}

let lastCoalesce: string | null = null;

/** Where the current POIs live: localStorage, or the model store's sidecar (W16-f). */
let source: 'local' | 'sidecar' = 'local';

/** The model store's POIs when it holds the model with this storage key (`model:<name>`), else null. */
function sidecarPois(key: string): Poi[] | null {
  if (!key.startsWith('model:')) return null;
  const m = useModelStore.getState();
  return m.model && m.sidecar && `model:${m.model.name.trim()}` === key ? m.sidecar.pois : null;
}

function readLocal(key: string): Poi[] | null {
  try {
    return readStoredPois(storage()?.getItem(POI_STORAGE_PREFIX + key) ?? null);
  } catch {
    return null;
  }
}

/**
 * The POIs of a model the model store holds: its sidecar's, or, when the sidecar has none, the ones localStorage kept
 * for it, which then go into the sidecar (the one-time import).
 */
function adoptSidecarPois(key: string, fromSidecar: Poi[]): Poi[] {
  if (fromSidecar.length) return fromSidecar.map(clonePoi);
  const local = readLocal(key);
  if (!local?.length) return [];
  useModelStore.getState().setPois(local);
  return local.map(clonePoi);
}

export const usePoiStore = create<PoiStoreState>((set, get) => {
  const saveLocal = (key: string, pois: readonly Poi[]): string => {
    const ls = storage();
    if (!ls) return '';
    try {
      ls.setItem(POI_STORAGE_PREFIX + key, poisStorageText(pois));
      return '';
    } catch {
      return SAVE_FAILED;
    }
  };
  const save = (key: string, pois: readonly Poi[]): string => {
    if (!key) return '';
    if (source === 'sidecar' && sidecarPois(key)) {
      useModelStore.getState().setPois(pois);
      // a saved model's points are written into its robot3d.json; until then localStorage keeps them too
      return useModelStore.getState().saved ? '' : saveLocal(key, pois);
    }
    return saveLocal(key, pois);
  };
  /** Records the current state for undo, then applies the change and saves it. */
  const commit = (pois: Poi[], selectedId: string | null, coalesce: string | null) => {
    const s = get();
    const pushed = coalesce !== null && coalesce === lastCoalesce && s.past.length > 0;
    const past = pushed ? s.past : [...s.past, { pois: s.pois, selectedId: s.selectedId }].slice(-POI_UNDO_LIMIT);
    lastCoalesce = coalesce;
    set({ pois, selectedId, past, saveError: save(s.modelKey, pois) });
  };
  return {
    modelKey: '',
    modelName: '',
    pois: [],
    selectedId: null,
    past: [],
    saveError: '',

    loadModel(ref, name, seed) {
      const key = poiModelKey(ref);
      const fromSidecar = sidecarPois(key);
      if (key === get().modelKey && (fromSidecar !== null) === (source === 'sidecar')) {
        if (name !== get().modelName) set({ modelName: name });
        return;
      }
      lastCoalesce = null;
      if (fromSidecar) {
        source = 'sidecar';
        set({ modelKey: key, modelName: name, pois: adoptSidecarPois(key, fromSidecar), selectedId: null, past: [], saveError: '' });
        return;
      }
      source = 'local';
      const stored = readLocal(key);
      set({ modelKey: key, modelName: name, pois: stored ?? (seed ?? []).map(clonePoi), selectedId: null, past: [], saveError: '' });
    },

    select(id) {
      lastCoalesce = null;
      set({ selectedId: id && get().pois.some((p) => p.id === id) ? id : null });
    },

    add(type) {
      const s = get();
      const name = uniquePoiName(s.pois, POI_TYPE_LABEL[type]);
      const poi = newPoi(uniquePoiId(s.pois, idBase(name)), type, name);
      commit([...s.pois, poi], poi.id, null);
      return poi;
    },

    edit(id, patch, coalesce) {
      const s = get();
      const poi = s.pois.find((p) => p.id === id);
      if (!poi) return { ok: false, problems: [{ field: 'id', message: 'That point is no longer in the list.' }] };
      const problems = poiPatchProblems(
        poi,
        patch,
        s.pois.filter((p) => p.id !== id),
      );
      if (problems.length) return { ok: false, problems };
      const next = applyPoiPatch(poi, patch);
      commit(
        s.pois.map((p) => (p.id === id ? next : p)),
        s.selectedId,
        coalesce ? `${id}|${coalesce}` : null,
      );
      return { ok: true, problems: [] };
    },

    updatePoi(name, patch) {
      const poi = findPoi(get(), name);
      if (!poi) return { ok: false, problems: [{ field: 'name', message: `No point is named "${name.trim()}".` }] };
      return get().edit(poi.id, patch);
    },

    remove(id) {
      const s = get();
      if (!s.pois.some((p) => p.id === id)) return false;
      commit(
        s.pois.filter((p) => p.id !== id),
        s.selectedId === id ? null : s.selectedId,
        null,
      );
      return true;
    },

    undo() {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return false;
      lastCoalesce = null;
      const selectedId = prev.selectedId && prev.pois.some((p) => p.id === prev.selectedId) ? prev.selectedId : null;
      set({ pois: prev.pois, selectedId, past: s.past.slice(0, -1), saveError: save(s.modelKey, prev.pois) });
      return true;
    },

    place: { ...POI_PLACE_OFF },

    setPlace(patch) {
      const cur = get().place;
      const next = { ...cur, ...patch };
      if (next.on === cur.on && next.id === cur.id && next.snap === cur.snap && next.note === cur.note) return;
      set({ place: next });
    },
  };
});

// The model store's model changes (a model is taken or opened, or a save brought points from the folder): the POIs of
// the model shown follow its sidecar. Once that model is saved, its localStorage copy goes (the import was one time).
useModelStore.subscribe((m, prev) => {
  const s = usePoiStore.getState();
  const key = s.modelKey;
  if (!key.startsWith('model:')) return;
  if (m.saved && !prev.saved && source === 'sidecar' && sidecarPois(key)) {
    try {
      storage()?.removeItem(POI_STORAGE_PREFIX + key);
    } catch {
      /* storage turned off: nothing to remove */
    }
  }
  if (m.poisRev === prev.poisRev && m.modelId === prev.modelId) return;
  const fromSidecar = sidecarPois(key);
  lastCoalesce = null;
  if (fromSidecar) {
    source = 'sidecar';
    const pois = adoptSidecarPois(key, fromSidecar);
    const selectedId = s.selectedId && pois.some((p) => p.id === s.selectedId) ? s.selectedId : null;
    usePoiStore.setState({ pois, selectedId, past: [], saveError: '' });
  } else if (source === 'sidecar') {
    // the model store let go of this model: back to the copy localStorage keeps
    source = 'local';
    usePoiStore.setState({ pois: readLocal(key) ?? s.pois, past: [], saveError: '' });
  }
});
