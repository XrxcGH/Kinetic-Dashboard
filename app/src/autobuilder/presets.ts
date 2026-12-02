// Default no-go areas contributed by the season field presets (app/src/special/fields).  A new project copies them into
// kinetic.project.json keepOut with source 'preset:<presetId>:<structureId>' so the robot never needs preset knowledge;
// teams toggle or edit them there.  Coordinates are PEDRO (corner origin); keepOutsForProject converts to the frame.
// Pure and test-importable.  Owner: math agent.
import type { AutoFrame, KKeepOut, KKeepOutShape } from '@shared/protocol';

export interface PresetKeepOut {
  structureId: string;
  name: string;
  shape: KKeepOutShape; // pedro coordinates
  marginIn: number;
  alliance: KKeepOut['alliance'];
  autoOnly: boolean;
  enabled: boolean;
}

/** BIOBUZZ 2026-27 (141.348 in field, red audience corner origin), from the preset's drawing ops. */
const BIOBUZZ: PresetKeepOut[] = [
  {
    structureId: 'hive',
    name: 'HIVE',
    shape: { type: 'rect', cx: 70.674, cy: 70.674, w: 49.466, h: 38.944, rotationDeg: 0 },
    marginIn: 1,
    alliance: 'both',
    autoOnly: false,
    enabled: true,
  },
  {
    structureId: 'blue-half',
    name: 'Blue half',
    shape: { type: 'rect', cx: 106.011, cy: 70.674, w: 70.674, h: 141.348, rotationDeg: 0 },
    marginIn: 0,
    alliance: 'red',
    autoOnly: true,
    enabled: false,
  },
  {
    structureId: 'red-half',
    name: 'Red half',
    shape: { type: 'rect', cx: 35.337, cy: 70.674, w: 70.674, h: 141.348, rotationDeg: 0 },
    marginIn: 0,
    alliance: 'blue',
    autoOnly: true,
    enabled: false,
  },
];

export const PRESET_KEEP_OUTS: Record<string, PresetKeepOut[]> = { 'biobuzz-2026': BIOBUZZ };

export function presetSource(presetId: string, structureId: string): string {
  return `preset:${presetId}:${structureId}`;
}

/** Pedro shape -> frame (same convention as math/frames.ts fromPedro: ftc = (S/2 − y, x − S/2), rotation + 90°). */
function shapeFromPedro(shape: KKeepOutShape, frame: AutoFrame, S: number): KKeepOutShape {
  if (frame !== 'ftc') return shape;
  const h = S / 2;
  const pt = (x: number, y: number) => ({ x: h - y, y: x - h });
  switch (shape.type) {
    case 'rect': {
      const c = pt(shape.cx, shape.cy);
      const r = shape.rotationDeg + 90;
      return { ...shape, cx: c.x, cy: c.y, rotationDeg: r > 180 ? r - 360 : r };
    }
    case 'circle': {
      const c = pt(shape.cx, shape.cy);
      return { ...shape, cx: c.x, cy: c.y };
    }
    case 'polygon':
      return { type: 'polygon', points: shape.points.map((p) => pt(p.x, p.y)) };
  }
}

/** The preset's default keep-outs as project entries in the given frame (ids 'preset-<structureId>'). */
export function keepOutsForProject(presetId: string, frame: AutoFrame, fieldSizeIn: number): KKeepOut[] {
  return (PRESET_KEEP_OUTS[presetId] ?? []).map((k) => ({
    id: `preset-${k.structureId}`,
    name: k.name,
    shape: shapeFromPedro(k.shape, frame, fieldSizeIn),
    marginIn: k.marginIn,
    alliance: k.alliance,
    autoOnly: k.autoOnly,
    enabled: k.enabled,
    source: presetSource(presetId, k.structureId),
  }));
}
