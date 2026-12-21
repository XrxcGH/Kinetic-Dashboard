// Frame runs' pure parts (VISION-TOOLS-SPEC §4.6 "Recorded-frame runs" and V27; item 11 plan S32): no DOM and no IPC,
// so app/tests/vision/frameRunsExport.test.mjs loads them in node.  FrameRuns.tsx runs lib/visionColor.ts runFrame on
// frames from the frame library or a recording's camera video; this file holds what that view and its export share:
//   - the region of interest as fractions of the frame, so one region fits frames of different sizes (a sidecar frame is
//     at most 640 px wide, a camera picture is the stream's size);
//   - the robot's tunables to start from (named ...lower, ...upper, and ...roi, as the color tuner guesses them);
//   - a run's blob stats as plain rows (an aspect of Infinity, a one-pixel-wide line, is "n/a" as text and null in JSON);
//   - the VisionBench export: one folder with the frames as they were recorded (PNG or JPEG), kinetic-frame-run.json
//     (the settings, the tunable values, and each frame's blob stats), and README.txt (the Java field lines to paste so
//     a pipeline's tunable fields start at the same values in VisionBench's variable tuner).
import {
  CHANNELS,
  boundCandidates,
  boundFromValue,
  boundToValue,
  roiCandidates,
  roiFromPixels,
  roiKindOf,
  roiToPixels,
  type Blob,
  type ColorRange,
  type ColorSpace,
  type FrameRun,
  type FrameRunSettings,
  type PixelRect,
  type TunableLike,
} from '../../lib/visionColor';

// ------------------------------------------------------------------------------------------------ region

/** A region as fractions of the frame (0 to 1): left, top, width, and height. */
export interface RegionFraction {
  x: number;
  y: number;
  w: number;
  h: number;
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** A region in a w x h frame's pixels as fractions of the frame (kept inside it). */
export function regionFromPixels(r: PixelRect, w: number, h: number): RegionFraction {
  if (!(w > 0 && h > 0)) return { x: 0, y: 0, w: 1, h: 1 };
  const x0 = clamp01(r.x / w);
  const y0 = clamp01(r.y / h);
  const x1 = clamp01((r.x + r.width) / w);
  const y1 = clamp01((r.y + r.height) / h);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** The region in a w x h frame's pixels: whole pixels, inside the frame (the whole frame for null). */
export function regionToPixels(f: RegionFraction | null, w: number, h: number): PixelRect {
  if (!f) return { x: 0, y: 0, width: w, height: h };
  const x0 = Math.round(clamp01(f.x) * w);
  const y0 = Math.round(clamp01(f.y) * h);
  const x1 = Math.round(clamp01(f.x + f.w) * w);
  const y1 = Math.round(clamp01(f.y + f.h) * h);
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

/** The settings runFrame takes for a w x h frame: the ranges in use (one in YCrCb) and the region in its pixels. */
export function runSettingsFor(s: FrameRunsSettings, w: number, h: number): FrameRunSettings {
  return {
    space: s.space,
    ranges: activeRanges(s),
    roi: s.region ? regionToPixels(s.region, w, h) : null,
    open: s.open,
    close: s.close,
  };
}

// ------------------------------------------------------------------------------------------------ settings

/** What the view edits: the threshold, the region (fractions; null is the whole frame), and the morphology. */
export interface FrameRunsSettings {
  space: ColorSpace;
  /** One range, or two in HSV (red wraps around hue 0). */
  ranges: ColorRange[];
  region: RegionFraction | null;
  open: boolean;
  close: boolean;
}

/** The ranges a run uses: both in HSV, the first one in YCrCb. */
export function activeRanges(s: Pick<FrameRunsSettings, 'space' | 'ranges'>): ColorRange[] {
  return s.space === 'HSV' ? s.ranges : s.ranges.slice(0, 1);
}

/** A key that changes whenever a run's result can change (the all-frames runs restart on a new key). */
export function settingsKey(s: FrameRunsSettings): string {
  return JSON.stringify([s.space, activeRanges(s), s.region, s.open, s.close]);
}

/** Which robot tunables hold the bounds and the region (ids; '' for none). */
export interface TunableIds {
  lower: [string, string];
  upper: [string, string];
  roi: string;
}

export const NO_TUNABLES: TunableIds = { lower: ['', ''], upper: ['', ''], roi: '' };

function guessField(list: readonly TunableLike[], re: RegExp, not: string[] = []): string {
  return list.find((f) => re.test(f.id) && !not.includes(f.id))?.id ?? '';
}

/**
 * The tunables to start from, guessed by name as the color tuner does: ...lower and ...upper (a second range:
 * ...lower2 or ...lowerRed), and ...roi or ...region (else a name ending in roi, region, rect, or crop).
 */
export function guessTunables(fields: readonly TunableLike[]): TunableIds {
  const bounds = boundCandidates(fields);
  const rois = roiCandidates(fields);
  const l1 = guessField(bounds, /(^|[./_])lower$/i);
  const u1 = guessField(bounds, /(^|[./_])upper$/i);
  const l2 = guessField(bounds, /lower_?(2|red|b)$/i, [l1]);
  const u2 = guessField(bounds, /upper_?(2|red|b)$/i, [u1]);
  const r = guessField(rois, /(^|[./_])(roi|region)$/i) || guessField(rois, /(roi|region|rect|crop)$/i);
  return { lower: [l1, l2], upper: [u1, u2], roi: r };
}

/** The ids that are set, in order (lower, upper, second lower, second upper, region). */
export function tunableIdList(ids: TunableIds): string[] {
  return [ids.lower[0], ids.upper[0], ids.lower[1], ids.upper[1], ids.roi].filter(Boolean);
}

/**
 * The settings with the tunables' values read in: the first range from the first lower and upper (when either is
 * there), a second range from the second pair, and the region from the region tunable (a Rect is in the robot's image
 * pixels, refW x refH; unity-center needs no size).  Ids that name no field are left out of `ids`.
 */
export function readTunables(
  cur: FrameRunsSettings,
  fields: readonly TunableLike[],
  ids: TunableIds,
  refW: number,
  refH: number,
): { settings: FrameRunsSettings; ids: TunableIds } {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const has = (id: string) => (id && byId.has(id) ? id : '');
  const used: TunableIds = { lower: [has(ids.lower[0]), has(ids.lower[1])], upper: [has(ids.upper[0]), has(ids.upper[1])], roi: has(ids.roi) };
  const range = (i: number, base: ColorRange | undefined): ColorRange | null => {
    const l = used.lower[i];
    const u = used.upper[i];
    if (!l && !u) return null;
    return {
      lower: l ? boundFromValue(byId.get(l)?.value) : (base?.lower ?? [0, 0, 0]),
      upper: u ? boundFromValue(byId.get(u)?.value) : (base?.upper ?? [180, 255, 255]),
    };
  };
  const r1 = range(0, cur.ranges[0]);
  const r2 = r1 ? range(1, cur.ranges[1]) : null;
  const ranges = r1 ? (r2 ? [r1, r2] : [r1]) : cur.ranges;
  let region = cur.region;
  const rf = used.roi ? byId.get(used.roi) : undefined;
  if (rf && Array.isArray(rf.value) && refW > 0 && refH > 0) {
    region = regionFromPixels(roiToPixels(roiKindOf(rf), rf.value as number[], refW, refH), refW, refH);
  }
  return { settings: { ...cur, ranges, space: r2 ? 'HSV' : cur.space, region }, ids: used };
}

// ------------------------------------------------------------------------------------------------ blob rows

/** A blob's stats as plain values (no contour). aspect is null where it is Infinity (a one-pixel-wide line). */
export interface BlobRow {
  area: number;
  pixels: number;
  density: number;
  aspect: number | null;
  circularity: number;
  /** The box fit's center in frame pixels. */
  cx: number;
  cy: number;
  /** The box fit's long and short sides, and the long side's direction in degrees. */
  long: number;
  short: number;
  angleDeg: number;
  bounds: PixelRect;
}

/** A frame's run as plain values: the mask's pixel count and up to `max` blobs, largest first. */
export interface RunSummary {
  maskPixels: number;
  /** How many blobs the run found (more than blobs.length when some were left out past `max`). */
  blobCount: number;
  blobs: BlobRow[];
}

/** At most this many blobs are kept per frame (the largest), in the table and the export. */
export const MAX_BLOB_ROWS = 50;

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function blobRow(b: Blob): BlobRow {
  return {
    area: r6(b.area),
    pixels: b.pixels,
    density: r6(b.density),
    aspect: Number.isFinite(b.aspect) ? r6(b.aspect) : null,
    circularity: r6(b.circularity),
    cx: r6(b.box.cx),
    cy: r6(b.box.cy),
    long: r6(b.box.long),
    short: r6(b.box.short),
    angleDeg: r6(b.box.angleDeg),
    bounds: { ...b.bounds },
  };
}

export function summarizeRun(run: FrameRun, max = MAX_BLOB_ROWS): RunSummary {
  return { maskPixels: run.maskPixels, blobCount: run.blobs.length, blobs: run.blobs.slice(0, Math.max(0, max)).map(blobRow) };
}

/** The aspect as text: two decimals, or "n/a" for a line one pixel wide (Infinity, or null in a row). */
export function aspectText(aspect: number | null | undefined): string {
  return typeof aspect === 'number' && Number.isFinite(aspect) ? aspect.toFixed(2) : 'n/a';
}

/** A stat as text with `digits` decimals, trailing zeros dropped ("15", "14.5", "0.78"). */
export function statText(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return 'n/a';
  return String(Number(v.toFixed(digits)));
}

/** "3 blobs", "1 blob", or "No blobs". */
export function blobCountText(n: number): string {
  return n === 0 ? 'No blobs' : `${n} ${n === 1 ? 'blob' : 'blobs'}`;
}

/** The share of the region (the whole frame for null) the mask holds, in percent. */
export function maskPercent(maskPixels: number, region: PixelRect): number {
  const n = Math.max(0, region.width) * Math.max(0, region.height);
  return n > 0 ? (100 * maskPixels) / n : 0;
}

// ------------------------------------------------------------------------------------------------ export

/** The export's JSON kind and version, so a later tool can tell it. */
export const FRAME_RUN_FILE_KIND = 'kinetic-frame-run';
export const FRAME_RUN_FILE_VERSION = 1;
export const FRAME_RUN_JSON_NAME = 'kinetic-frame-run.json';
export const FRAME_RUN_README_NAME = 'README.txt';
/** The new folder's name starts with this (then the date and time). */
export const FRAME_RUN_FOLDER_LABEL = 'Kinetic frame run';

/** "frame-001.png": the export's name for frame i (from 0), by its picture type. */
export function frameFileName(i: number, mime: string): string {
  return `frame-${String(i + 1).padStart(3, '0')}.${/png/i.test(mime) ? 'png' : 'jpg'}`;
}

/** One frame of the export: its file, where it came from, its size, and its run. */
export interface ExportFrame {
  file: string;
  source: string;
  camera?: string;
  recording?: string;
  /** Seconds from the start of the recording. */
  t?: number;
  wallMs: number;
  width: number;
  height: number;
  run: RunSummary;
}

/** A tunable value to set: the robot's id (or a plain name when none was read), its type, and the values. */
export interface TunableValue {
  id: string;
  type: string;
  value: number[];
  /** What it holds, in words. */
  what: string;
}

const INT_ARRAY = /^(int|long|short|byte)\[\]$/;

/**
 * The tunable values of the settings: for each tunable read from the robot, its id and the value to write (as the
 * color tuner writes it: a Scalar keeps its fourth value; a Rect is in the robot's image pixels, refW x refH); for the
 * rest, plain names (lower, upper, lower2, upper2, roi) with a Scalar's three values and a Rect in the frames' pixels
 * (frameW x frameH, the size VisionBench runs at).
 */
export function tunableValues(
  s: FrameRunsSettings,
  ids: TunableIds,
  fields: readonly TunableLike[],
  ref: { w: number; h: number },
  frame: { w: number; h: number },
): TunableValue[] {
  const byId = new Map(fields.map((f) => [f.id, f]));
  const out: TunableValue[] = [];
  const ranges = activeRanges(s);
  ranges.forEach((r, i) => {
    for (const which of ['lower', 'upper'] as const) {
      const what = `${which === 'lower' ? 'Lower' : 'Upper'} bound${ranges.length > 1 ? ` of range ${i + 1}` : ''} (${CHANNELS[s.space].join(', ')})`;
      const f = byId.get(ids[which][i]);
      if (f) out.push({ id: f.id, type: f.type, value: boundToValue(r[which], f, INT_ARRAY.test(f.type)), what });
      else out.push({ id: `${which}${i ? i + 1 : ''}`, type: 'Scalar', value: [...r[which]], what });
    }
  });
  const rf = byId.get(ids.roi);
  if (s.region) {
    if (rf) out.push({ id: rf.id, type: rf.type, value: roiFromPixels(roiKindOf(rf), regionToPixels(s.region, ref.w, ref.h), ref.w, ref.h), what: 'Region of interest' });
    else {
      const p = regionToPixels(s.region, frame.w, frame.h);
      out.push({ id: 'roi', type: 'Rect', value: [p.x, p.y, p.width, p.height], what: `Region of interest (x, y, width, height in ${frame.w} by ${frame.h} pixels)` });
    }
  }
  return out;
}

const JAVA_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const JAVA_WORDS = new Set(['class', 'int', 'double', 'new', 'public', 'final', 'static', 'return', 'default', 'case', 'for', 'if', 'else', 'while', 'do']);

/** A Java field name from a tunable id: its last part after a dot or a slash, when that is a plain identifier. */
export function javaFieldName(id: string, fallback: string): string {
  const last = String(id ?? '').split(/[./]/).pop() ?? '';
  return JAVA_NAME.test(last) && !JAVA_WORDS.has(last) ? last : fallback;
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : String(r6(v)));

/**
 * Java field lines with the values, to paste in a pipeline so VisionBench's variable tuner (public, non-final fields)
 * starts there: a Scalar for each bound and a Rect for the region in the frames' pixels.
 */
export function javaFieldLines(s: FrameRunsSettings, ids: TunableIds, frame: { w: number; h: number }): string[] {
  const ranges = activeRanges(s);
  const lines: string[] = [];
  const names = new Set<string>();
  const unique = (n: string) => {
    let name = n;
    for (let k = 2; names.has(name); k++) name = `${n}${k}`;
    names.add(name);
    return name;
  };
  ranges.forEach((r, i) => {
    for (const which of ['lower', 'upper'] as const) {
      const name = unique(javaFieldName(ids[which][i], `${which}${i ? i + 1 : ''}`));
      lines.push(`public Scalar ${name} = new Scalar(${r[which].map(num).join(', ')});`);
    }
  });
  if (s.region) {
    const p = regionToPixels(s.region, frame.w, frame.h);
    const name = unique(javaFieldName(ids.roi, 'roi'));
    lines.push(`public Rect ${name} = new Rect(${p.x}, ${p.y}, ${p.width}, ${p.height});`);
  }
  return lines;
}

/** The settings as the export writes them: the region both as fractions and in the first frame's pixels. */
function settingsJson(s: FrameRunsSettings, frame: { w: number; h: number }) {
  return {
    colorSpace: s.space,
    channels: CHANNELS[s.space],
    ranges: activeRanges(s).map((r) => ({ lower: [...r.lower], upper: [...r.upper] })),
    region: s.region
      ? { fraction: { x: r6(s.region.x), y: r6(s.region.y), width: r6(s.region.w), height: r6(s.region.h) }, pixels: { ...regionToPixels(s.region, frame.w, frame.h), frameWidth: frame.w, frameHeight: frame.h } }
      : null,
    morphology: { opening: s.open, closing: s.close, kernel: '3x3 square' },
  };
}

export interface FrameRunExport {
  settings: FrameRunsSettings;
  tunables: TunableValue[];
  javaLines: string[];
  frames: ExportFrame[];
}

/** kinetic-frame-run.json: the settings, the tunable values, the Java lines, and each frame's file and blob stats. */
export function frameRunJson(e: FrameRunExport, exportedAt = Date.now()): string {
  const first = e.frames[0];
  const frame = { w: first?.width ?? 0, h: first?.height ?? 0 };
  return `${JSON.stringify(
    {
      kind: FRAME_RUN_FILE_KIND,
      version: FRAME_RUN_FILE_VERSION,
      exportedAt: new Date(exportedAt).toISOString(),
      settings: settingsJson(e.settings, frame),
      tunables: e.tunables.map((t) => ({ id: t.id, type: t.type, value: t.value, what: t.what })),
      javaFields: e.javaLines,
      frames: e.frames.map((f) => ({
        file: f.file,
        source: f.source,
        ...(f.camera ? { camera: f.camera } : {}),
        ...(f.recording ? { recording: f.recording } : {}),
        ...(f.t != null ? { t: r6(f.t) } : {}),
        time: new Date(f.wallMs).toISOString(),
        width: f.width,
        height: f.height,
        maskPixels: f.run.maskPixels,
        blobCount: f.run.blobCount,
        blobs: f.run.blobs,
      })),
    },
    null,
    1,
  )}\n`;
}

/** README.txt: what the folder holds, how to use it in VisionBench, the values, and the Java lines. */
export function frameRunReadme(e: FrameRunExport, exportedAt = Date.now()): string {
  const sizes = [...new Set(e.frames.map((f) => `${f.width} by ${f.height}`))];
  const s = e.settings;
  const morph = s.open && s.close ? 'opening, then closing' : s.open ? 'opening' : s.close ? 'closing' : 'none';
  const lines = [
    'Kinetic frame run',
    `Exported ${new Date(exportedAt).toISOString()}.`,
    '',
    'This folder holds:',
    `- ${e.frames.length} ${e.frames.length === 1 ? 'frame' : 'frames'} (${e.frames[0]?.file ?? 'none'}${e.frames.length > 1 ? ` to ${e.frames[e.frames.length - 1].file}` : ''}), as they were recorded, ${sizes.join(' or ')} pixels.`,
    `- ${FRAME_RUN_JSON_NAME}: the threshold, the region, the morphology, the tunable values, and each frame's blob stats.`,
    `- ${FRAME_RUN_README_NAME}: this file.`,
    '',
    'To use the frames in VisionBench:',
    '1. Add each picture in this folder as an image source.',
    '2. Paste the Java fields below into your pipeline or processor, so its tunable fields start at these values.',
    '3. Run your pipeline on each image and compare its blobs with the stats in the JSON file.',
    '',
    `Color space: ${s.space} (${CHANNELS[s.space].join(', ')}${s.space === 'HSV' ? '; hue 0 to 180, OpenCV scale' : ''}).`,
    `Morphology: ${morph} (3 by 3 square).`,
    '',
    'Tunable values:',
    ...e.tunables.map((t) => `- ${t.id} (${t.type}): ${t.value.map(num).join(', ')}. ${t.what}.`),
    '',
    'Java fields:',
    ...e.javaLines.map((l) => `    ${l}`),
    '',
    'Kinetic ran these frames on the laptop. Its blob stats follow the FTC SDK color blob locator: contour area, density',
    '(area / hull area), aspect (box fit, long side / short side; n/a for a line one pixel wide), and circularity',
    '(4 pi area / perimeter squared).',
    '',
  ];
  return lines.join('\n');
}
