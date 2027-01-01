// Default no-go areas contributed by the season field presets (app/src/field/presets).  A new project copies them into
// kinetic.project.json keepOut with source 'preset:<presetId>:<structureId>' so the robot never needs preset knowledge;
// teams toggle or edit them there.  Coordinates are PEDRO (corner origin); keepOutsForProject converts to the frame.
// Pure and test-importable.
import type { AllianceFlip, AutoFrame, KKeepOut, KKeepOutShape, KProject } from '@shared/protocol';
import { FIELD_PRESETS } from '../field/presets/index.ts';
import { convertShape, syncMirrors } from './panels/logic.ts';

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

/** The preset's default keep-outs as project entries in the given frame (ids 'preset-<structureId>'). */
export function keepOutsForProject(presetId: string, frame: AutoFrame, fieldSizeIn: number): KKeepOut[] {
  return (PRESET_KEEP_OUTS[presetId] ?? []).map((k) => ({
    id: `preset-${k.structureId}`,
    name: k.name,
    shape: convertShape(k.shape, 'pedro', frame, fieldSizeIn),
    marginIn: k.marginIn,
    alliance: k.alliance,
    autoOnly: k.autoOnly,
    enabled: k.enabled,
    source: presetSource(presetId, k.structureId),
  }));
}

/** The alliance flip a field preset names, if it names one. */
export function presetFlip(id: string): AllianceFlip | undefined {
  return FIELD_PRESETS.find((f) => f.id === id)?.allianceFlip;
}

/** The hint under "The other alliance's version".  Plain tiles has no rule, but most projects on it play BIOBUZZ. */
export function flipHint(project: Pick<KProject, 'fieldPreset' | 'allianceFlip'>): string {
  if (presetFlip(project.fieldPreset) === 'rotate180')
    return 'How paths are flipped for the other alliance. This field repeats by a half turn, so it needs Rotate 180°.';
  const hint = "How paths are flipped for the other alliance; it depends on the season's field";
  const mirrors = project.allianceFlip === 'mirrorX' || project.allianceFlip === 'mirrorY';
  return project.fieldPreset === 'plain' && mirrors ? `${hint}. For BIOBUZZ, the rule must be Rotate 180°.` : hint;
}

/** The project with another field preset chosen: its size and, when the preset knows it, its alliance flip. */
export function withFieldPreset(project: KProject, id: string): KProject {
  const p = FIELD_PRESETS.find((f) => f.id === id);
  return syncMirrors({
    ...project,
    fieldPreset: id,
    ...(p && p.size > 0 ? { fieldSizeIn: p.size, fieldTiles: p.tiles } : {}),
    // 'none' stays: the team draws each alliance itself
    ...(p?.allianceFlip && project.allianceFlip !== 'none' ? { allianceFlip: p.allianceFlip } : {}),
  });
}

/** The note and the fix for a project whose alliance flip does not fit its field, else null. */
export function flipFix(project: Pick<KProject, 'fieldPreset' | 'allianceFlip' | 'defaultAlliance'>): { flip: AllianceFlip; text: string } | null {
  // shortcut: only a half-turn field has a note; word one for a mirrored field when a preset names a mirror rule
  const flip = presetFlip(project.fieldPreset);
  // 'none' is a choice of its own: the team runs one alliance only
  if (flip !== 'rotate180' || project.allianceFlip === flip || project.allianceFlip === 'none') return null;
  const [drawn, other] = project.defaultAlliance === 'red' ? ['red', 'blue'] : ['blue', 'red'];
  return {
    flip,
    text: `This field repeats by a half turn, so autos drawn for ${drawn} end in the wrong places on ${other}. Use Rotate 180°: the paths on ${other} change with it. Then save the project, send it to the robot or deploy it again, and check the ${other} version of your autos.`,
  };
}
