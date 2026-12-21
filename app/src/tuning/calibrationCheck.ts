// Calibration check math (VISION-TOOLS-SPEC §4.6 "Calibration check" and V28; item 11 plan S33).  It reads a camera's
// intrinsics (fx, fy, cx, cy, the image size, and the lens distortion) from three kinds of file, checks them, and writes
// the entry the FTC SDK reads from a webcam calibration file (the Control Hub's Manage page uploads that file).  No
// solver (VISION Q3): teams calibrate with MRCAL or 3DF Zephyr, and Kinetic checks the result.
//
// Files read:
// - MRCAL `.cameramodel` (a Python-style dict): `lensmodel`, `intrinsics` (fx, fy, cx, cy, then the distortion), and
//   `imagersize`.  The OpenCV lens models (LENSMODEL_OPENCV4, 5, 8, and 12) and LENSMODEL_PINHOLE map to the SDK;
//   OPENCV12's four thin-prism terms have no SDK slot and are dropped with a note.  Other models (splined
//   stereographic, CAHVOR, ...) cannot be written for the SDK and are refused.  The file holds no reprojection error;
//   mrcal-calibrate-cameras prints it ("RMS reprojection error: 0.4 pixels"), so pasted output that holds that line
//   gives it.
// - The SDK's calibration XML (`teamwebcamcalibrations.xml`, the shape of `builtinwebcamcalibrations.xml`): every
//   `<Camera vid pid>` with its `<Calibration size focalLength principalPoint distortionCoefficients/>` entries,
//   camelCase or underscore names, numbers with or without the `f` suffix; commented-out entries and `remove="true"`
//   ones are skipped.
// - 3DF Zephyr: its calibration tool reports fx, fy, cx, cy, and the radial (k1 to k3) and tangential (p1, p2) terms.
//   The exact export layout is not pinned yet (no sample from the tool), so any XML or text that names those values
//   (as elements, attributes, or `name = value` lines) reads; width and height come from the file or the caller.
//
// Distortion is kept in OpenCV's order, which is also the SDK's: k1, k2, p1, p2, k3, k4, k5, k6 (the SDK file calls
// them r0, r1, t0, t1, r2, r3, r4, r5).  The SDK takes exactly 8; fewer are padded with 0.
//
// Checks (CALIBRATION_LIMITS): the values make sense (fail when not), mean reprojection error under 1 px when given,
// the computed field of view within about 10 degrees of the datasheet's (horizontal, vertical, or diagonal, whichever
// the datasheet gives), the principal point near the image center, fx / fy from 0.99 to 1.01, and a warning for the
// SDK's default fx = fy = 578.272 (what the SDK uses, with the principal point at the center, when it has no
// calibration for the camera and size).
//
// Pure: no DOM and no React; the one runtime import carries .ts, so node tests load this file
// (tests/vision/calibrationCheck.test.mjs).

import { fovFromIntrinsics, type CameraIntrinsics } from '../field/cameraModel.ts';

/** Where a calibration came from. */
export type CalibrationSource = 'mrcal' | 'sdk' | 'zephyr';

/** A USB camera's ids as the SDK keys its calibrations: vendor id and product id (hex like 0x046D, or a vendor name). */
export interface UsbCameraId {
  vid: string;
  pid: string;
}

/** One camera calibration at one image size. */
export interface Calibration {
  source: CalibrationSource;
  widthPx: number;
  heightPx: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  /** OpenCV's order: k1, k2, p1, p2, k3, k4, k5, k6 (as many as the file gave, at most 8). */
  distortion: number[];
  /** The mean (RMS) reprojection error in pixels, when the file or the caller gives it. */
  reprojectionErrorPx: number | null;
  /** The camera's USB ids (SDK files only). */
  camera: UsbCameraId | null;
  /** MRCAL's lens model name (MRCAL files only). */
  lensModel: string | null;
  /** What the reader changed or could not keep, in words a team reads. */
  notes: string[];
}

export type ParseResult = { ok: true; calibrations: Calibration[] } | { ok: false; error: string };

/** What a reader may need from the caller: the image size (when the file lacks it) and a typed reprojection error. */
export interface ParseOptions {
  sizePx?: { width: number; height: number } | null;
  reprojectionErrorPx?: number | null;
}

/** The datasheet's field of view in degrees; any of the three may be missing. */
export interface DatasheetFov {
  hfovDeg?: number | null;
  vfovDeg?: number | null;
  dfovDeg?: number | null;
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skip';
export type CheckId = 'values' | 'reprojection' | 'fov' | 'principalPoint' | 'aspect' | 'defaultFocal';

/** One line of the check: what was checked, how it came out, and the words for it. */
export interface CheckItem {
  id: CheckId;
  status: CheckStatus;
  text: string;
}

/** The whole check: its lines in a fixed order, the worst status, and the field of view the intrinsics give. */
export interface CalibrationCheck {
  items: CheckItem[];
  worst: CheckStatus;
  fov: { hfovDeg: number; vfovDeg: number; dfovDeg: number } | null;
}

export const CALIBRATION_LIMITS = {
  /** A mean reprojection error at or past this (pixels) is flagged. */
  maxReprojectionPx: 1,
  /** A computed field of view this far (degrees) or more from the datasheet's is flagged. */
  fovToleranceDeg: 10,
  /** The principal point may sit this fraction of the width (cx) or height (cy) from the center. */
  principalPointFraction: 0.05,
  /** fx / fy outside this range is flagged (square pixels give 1). */
  aspectMin: 0.99,
  aspectMax: 1.01,
  /** The SDK's fallback focal length (pixels), used for both fx and fy when it has no calibration. */
  defaultFocalPx: 578.272,
  /** fx and fy this close (pixels) to the fallback count as the fallback. */
  defaultFocalTolerancePx: 0.01,
} as const;

const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const f2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);
const f3 = (v: number) => (Math.round(v * 1000) / 1000).toFixed(3);
/** "2.4 px right and 1.3 px up": an offset from the image center (y down) in words. */
const offset = (dx: number, dy: number) => `${f1(Math.abs(dx))} px ${dx < 0 ? 'left' : 'right'} and ${f1(Math.abs(dy))} px ${dy < 0 ? 'up' : 'down'}`;

/** The words of the check (sentence case, American English; the copy lint reads them). */
export const CALIBRATION_CHECK_TEXT = {
  empty: 'The file is empty.',
  unknownFormat: 'Kinetic could not find a calibration in this file. Use an MRCAL camera model, an SDK calibration XML file, or a 3DF Zephyr export.',
  noSdkEntries: 'The SDK calibration file has no calibration entries (entries inside comments are skipped).',
  noSize: 'The file does not give the image size. Enter the width and height the camera was calibrated at.',
  missingValue: (name: string) => `The file has no ${name} value.`,
  mrcalModel: (model: string) =>
    `The FTC SDK cannot use the MRCAL lens model ${model}. Solve again with LENSMODEL_OPENCV8 (or OPENCV5) so the SDK can read the distortion.`,
  mrcalCount: (model: string, want: number, got: number) => `The ${model} intrinsics should hold ${want} numbers, but the file has ${got}.`,
  droppedTerms: (n: number) => `The SDK takes 8 distortion terms, so the last ${n} (MRCAL’s thin-prism terms) were left out.`,
  valuesBad: 'The focal lengths must be above 0 and the principal point must lie inside the image. These values cannot be used.',
  valuesOk: (w: number, h: number) => `The values describe an image ${w} × ${h} pixels.`,
  reprojectionSkip: 'No reprojection error was given. Your calibration tool reports it; under 1 px is good.',
  reprojectionOk: (px: number) => `Mean reprojection error is ${f2(px)} px, under ${CALIBRATION_LIMITS.maxReprojectionPx} px.`,
  reprojectionHigh: (px: number) =>
    `Mean reprojection error is ${f2(px)} px, at or above ${CALIBRATION_LIMITS.maxReprojectionPx} px. Take more images, sharper and at more angles, and calibrate again.`,
  fovSkip: 'Enter the camera’s field of view from its datasheet to compare it.',
  fovOk: (parts: string) => `The field of view matches the datasheet: ${parts}.`,
  fovOff: (parts: string) =>
    `The field of view is more than ${CALIBRATION_LIMITS.fovToleranceDeg}° from the datasheet: ${parts}. Check that the calibration is for this camera and this image size.`,
  fovPart: (axis: 'horizontal' | 'vertical' | 'diagonal', got: number, want: number) => `${axis} ${f1(got)}° (datasheet ${f1(want)}°)`,
  principalOk: (dx: number, dy: number) => `The principal point is ${offset(dx, dy)} from the image center.`,
  principalOff: (dx: number, dy: number) =>
    `The principal point is ${offset(dx, dy)} from the image center, farther than expected. Check the image size, or calibrate again.`,
  aspectOk: (r: number) => `fx / fy is ${f3(r)}, so the pixels are square.`,
  aspectOff: (r: number) =>
    `fx / fy is ${f3(r)}, outside ${CALIBRATION_LIMITS.aspectMin} to ${CALIBRATION_LIMITS.aspectMax}. Webcam pixels are square, so this calibration is likely off.`,
  defaultFocal:
    'These are the SDK’s default values, fx = fy = 578.272, which it uses when it has no calibration for this camera and image size. Tag distances will be off until you add a calibration.',
  notDefault: 'These are not the SDK’s default values.',
} as const;

// ------------------------------------------------------------------------------------------------ numbers

/** The numbers in a list like "622.001f, 622.001f" or "640 480" (an `f` suffix is allowed); null when any is bad. */
export function parseNumberList(text: string): number[] | null {
  const parts = text.trim().split(/[\s,]+/).filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    const v = Number(p.replace(/[fFdD]$/, ''));
    if (!Number.isFinite(v)) return null;
    out.push(v);
  }
  return out;
}

const stripXmlComments = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '');
const attrs = (tag: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([A-Za-z_][\w.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1].toLowerCase().replace(/_/g, '')] = m[3] ?? m[4] ?? '';
  return out;
};

function base(source: CalibrationSource): Omit<Calibration, 'widthPx' | 'heightPx' | 'fx' | 'fy' | 'cx' | 'cy'> {
  return { source, distortion: [], reprojectionErrorPx: null, camera: null, lensModel: null, notes: [] };
}

/** "RMS reprojection error: 0.4 pixels" (mrcal-calibrate-cameras' line), or null. */
function reprojectionIn(text: string): number | null {
  const m = /reprojection\s+error[^0-9\n]{0,20}?([0-9]*\.?[0-9]+(?:e-?\d+)?)/i.exec(text);
  return m ? Number(m[1]) : null;
}

// ------------------------------------------------------------------------------------------------ readers

/** The MRCAL lens models the SDK can use, with the number of distortion terms each has. */
const MRCAL_OPENCV: Record<string, number> = {
  LENSMODEL_PINHOLE: 0,
  LENSMODEL_OPENCV4: 4,
  LENSMODEL_OPENCV5: 5,
  LENSMODEL_OPENCV8: 8,
  LENSMODEL_OPENCV12: 12,
};

/** An MRCAL `.cameramodel` file. */
export function parseMrcal(text: string, opts: ParseOptions = {}): ParseResult {
  const T = CALIBRATION_CHECK_TEXT;
  const s = text.replace(/#[^\n]*/g, '');
  const model = /['"]lensmodel['"]\s*:\s*['"]([^'"]+)['"]/.exec(s)?.[1] ?? '';
  if (!model) return { ok: false, error: T.missingValue('lensmodel') };
  const terms = MRCAL_OPENCV[model];
  if (terms === undefined) return { ok: false, error: T.mrcalModel(model) };
  const list = (key: string) => {
    const m = new RegExp(`['"]${key}['"]\\s*:\\s*\\[([^\\]]*)\\]`).exec(s);
    return m ? parseNumberList(m[1]) : null;
  };
  const intr = list('intrinsics');
  if (!intr) return { ok: false, error: T.missingValue('intrinsics') };
  if (intr.length !== 4 + terms) return { ok: false, error: T.mrcalCount(model, 4 + terms, intr.length) };
  const size = list('imagersize');
  const w = size?.[0] ?? opts.sizePx?.width;
  const h = size?.[1] ?? opts.sizePx?.height;
  if (!w || !h) return { ok: false, error: T.noSize };
  const cal: Calibration = { ...base('mrcal'), widthPx: w, heightPx: h, fx: intr[0], fy: intr[1], cx: intr[2], cy: intr[3], lensModel: model };
  cal.distortion = intr.slice(4, 12);
  if (terms > 8) cal.notes.push(T.droppedTerms(terms - 8));
  cal.reprojectionErrorPx = opts.reprojectionErrorPx ?? reprojectionIn(text);
  return { ok: true, calibrations: [cal] };
}

/** An SDK calibration XML file: every calibration of every camera, in file order. */
export function parseSdkXml(text: string, opts: ParseOptions = {}): ParseResult {
  const T = CALIBRATION_CHECK_TEXT;
  const s = stripXmlComments(text);
  const out: Calibration[] = [];
  let error = '';
  // each <Camera ...> ... </Camera>, then any <Calibration .../> outside a camera (no ids)
  const blocks: { camera: UsbCameraId | null; body: string }[] = [];
  const rest = s.replace(/<Camera\b([^>]*)>([\s\S]*?)<\/Camera\s*>/gi, (_all, head: string, body: string) => {
    const a = attrs(head);
    blocks.push({ camera: { vid: a.vid ?? '', pid: a.pid ?? '' }, body });
    return '';
  });
  blocks.push({ camera: null, body: rest });
  for (const { camera, body } of blocks) {
    for (const m of body.matchAll(/<Calibration\b([^>]*?)\/?>/gi)) {
      const a = attrs(m[1]);
      if (a.remove === 'true') continue;
      const size = parseNumberList(a.size ?? '');
      const focal = parseNumberList(a.focallength ?? '');
      const pp = parseNumberList(a.principalpoint ?? '');
      const dist = parseNumberList(a.distortioncoefficients ?? '') ?? [];
      const missing = !size || size.length < 2 ? 'size' : !focal || focal.length < 2 ? 'focalLength' : !pp || pp.length < 2 ? 'principalPoint' : '';
      if (missing) {
        error ||= T.missingValue(missing);
        continue;
      }
      const cal: Calibration = {
        ...base('sdk'),
        widthPx: size![0],
        heightPx: size![1],
        fx: focal![0],
        fy: focal![1],
        cx: pp![0],
        cy: pp![1],
        camera,
      };
      cal.distortion = dist.slice(0, 8);
      cal.reprojectionErrorPx = opts.reprojectionErrorPx ?? null;
      out.push(cal);
    }
  }
  if (!out.length) return { ok: false, error: error || T.noSdkEntries };
  return { ok: true, calibrations: out };
}

/**
 * A 3DF Zephyr export, or any text that names fx, fy, cx, and cy: as XML elements (<fx>622.0</fx>), attributes
 * (fx="622.0"), or lines (fx = 622.0, fx: 622.0).  k1, k2, k3, p1, p2, width, and height are read when present.
 */
export function parseZephyr(text: string, opts: ParseOptions = {}): ParseResult {
  const T = CALIBRATION_CHECK_TEXT;
  const s = stripXmlComments(text);
  const num = '([-+]?[0-9]*\\.?[0-9]+(?:[eE][-+]?\\d+)?)';
  const value = (key: string): number | null => {
    const res = [
      new RegExp(`<${key}\\b[^>]*>\\s*${num}\\s*</${key}>`, 'i'),
      new RegExp(`(?:^|[\\s<,;{])${key}\\s*=\\s*["']?${num}`, 'im'),
      new RegExp(`(?:^|[\\s,;{])["']?${key}["']?\\s*:\\s*${num}`, 'im'),
    ];
    for (const re of res) {
      const m = re.exec(s);
      if (m) return Number(m[1]);
    }
    return null;
  };
  const fx = value('fx');
  const fy = value('fy');
  const cx = value('cx');
  const cy = value('cy');
  const missing = fx === null ? 'fx' : fy === null ? 'fy' : cx === null ? 'cx' : cy === null ? 'cy' : '';
  if (missing) return { ok: false, error: T.missingValue(missing) };
  const w = value('width') ?? value('imagewidth') ?? opts.sizePx?.width;
  const h = value('height') ?? value('imageheight') ?? opts.sizePx?.height;
  if (!w || !h) return { ok: false, error: T.noSize };
  const cal: Calibration = { ...base('zephyr'), widthPx: w, heightPx: h, fx: fx!, fy: fy!, cx: cx!, cy: cy! };
  const [k1, k2, k3, p1, p2] = ['k1', 'k2', 'k3', 'p1', 'p2'].map((k) => value(k) ?? 0);
  cal.distortion = [k1, k2, p1, p2, k3];
  cal.reprojectionErrorPx = opts.reprojectionErrorPx ?? reprojectionIn(s);
  return { ok: true, calibrations: [cal] };
}

/** Which reader a file needs, from its text (the file name only breaks a tie toward MRCAL). */
export function detectCalibrationFormat(text: string, fileName = ''): CalibrationSource | null {
  if (/['"]lensmodel['"]\s*:/.test(text) || /\.cameramodel$/i.test(fileName)) return 'mrcal';
  const s = stripXmlComments(text);
  if (/<Calibration\b[^>]*\b(focalLength|focal_length)\s*=/i.test(s)) return 'sdk';
  if (/\bfx\b/i.test(s) && /\bcy\b/i.test(s)) return 'zephyr';
  // an SDK file whose entries are all commented out still reads as one, so the error names it
  if (/<Calibrations\b/i.test(text)) return 'sdk';
  return null;
}

/** Reads a calibration file of any supported kind. */
export function parseCalibration(text: string, fileName = '', opts: ParseOptions = {}): ParseResult {
  if (!text.trim()) return { ok: false, error: CALIBRATION_CHECK_TEXT.empty };
  const kind = detectCalibrationFormat(text, fileName);
  if (kind === 'mrcal') return parseMrcal(text, opts);
  if (kind === 'sdk') return parseSdkXml(text, opts);
  if (kind === 'zephyr') return parseZephyr(text, opts);
  return { ok: false, error: CALIBRATION_CHECK_TEXT.unknownFormat };
}

// ------------------------------------------------------------------------------------------------ check

const DEG = 180 / Math.PI;
const RANK: Record<CheckStatus, number> = { skip: 0, pass: 1, warn: 2, fail: 3 };

/** The calibration as the shared camera model's intrinsics. */
export function toIntrinsics(cal: Calibration): CameraIntrinsics {
  return { fx: cal.fx, fy: cal.fy, cx: cal.cx, cy: cal.cy, widthPx: cal.widthPx, heightPx: cal.heightPx };
}

/** The field of view (degrees) the intrinsics cover: edge to edge, and corner to opposite corner (the larger diagonal). */
export function calibrationFov(cal: Calibration): { hfovDeg: number; vfovDeg: number; dfovDeg: number } {
  const f = fovFromIntrinsics(toIntrinsics(cal));
  const ray = (x: number, y: number) => [(x - cal.cx) / cal.fx, (y - cal.cy) / cal.fy, 1];
  const ang = (a: number[], b: number[]) => {
    const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return Math.acos(Math.max(-1, Math.min(1, dot / (Math.hypot(...a) * Math.hypot(...b))))) * DEG;
  };
  const w = cal.widthPx;
  const h = cal.heightPx;
  const d = Math.max(ang(ray(0, 0), ray(w, h)), ang(ray(w, 0), ray(0, h)));
  return { hfovDeg: f.hfovRad * DEG, vfovDeg: f.vfovRad * DEG, dfovDeg: d };
}

/** True when fx and fy are the SDK's fallback focal length. */
export function isDefaultFocal(cal: Pick<Calibration, 'fx' | 'fy'>): boolean {
  const L = CALIBRATION_LIMITS;
  return Math.abs(cal.fx - L.defaultFocalPx) <= L.defaultFocalTolerancePx && Math.abs(cal.fy - L.defaultFocalPx) <= L.defaultFocalTolerancePx;
}

/** True when the values can be used at all: a positive size and focal lengths, and the principal point inside the image. */
export function calibrationValuesOk(cal: Calibration): boolean {
  const pos = (v: number) => Number.isFinite(v) && v > 0;
  return (
    pos(cal.widthPx) &&
    pos(cal.heightPx) &&
    pos(cal.fx) &&
    pos(cal.fy) &&
    Number.isFinite(cal.cx) &&
    Number.isFinite(cal.cy) &&
    cal.cx > 0 &&
    cal.cx < cal.widthPx &&
    cal.cy > 0 &&
    cal.cy < cal.heightPx
  );
}

/**
 * Checks a calibration: values, reprojection error, field of view against the datasheet, principal point, aspect, and
 * the SDK's default focal length, in that order.  When the values cannot be used, the rest are skipped.
 */
export function checkCalibration(cal: Calibration, datasheet: DatasheetFov | null = null): CalibrationCheck {
  const T = CALIBRATION_CHECK_TEXT;
  const L = CALIBRATION_LIMITS;
  const items: CheckItem[] = [];
  if (!calibrationValuesOk(cal)) {
    items.push({ id: 'values', status: 'fail', text: T.valuesBad });
    for (const id of ['reprojection', 'fov', 'principalPoint', 'aspect', 'defaultFocal'] as const) items.push({ id, status: 'skip', text: '' });
    return { items, worst: 'fail', fov: null };
  }
  items.push({ id: 'values', status: 'pass', text: T.valuesOk(cal.widthPx, cal.heightPx) });

  const rep = cal.reprojectionErrorPx;
  if (rep === null || !Number.isFinite(rep) || rep < 0) items.push({ id: 'reprojection', status: 'skip', text: T.reprojectionSkip });
  else if (rep < L.maxReprojectionPx) items.push({ id: 'reprojection', status: 'pass', text: T.reprojectionOk(rep) });
  else items.push({ id: 'reprojection', status: 'warn', text: T.reprojectionHigh(rep) });

  const fov = calibrationFov(cal);
  const pairs: { axis: 'horizontal' | 'vertical' | 'diagonal'; got: number; want: number }[] = [];
  const given = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  if (given(datasheet?.hfovDeg)) pairs.push({ axis: 'horizontal', got: fov.hfovDeg, want: datasheet.hfovDeg });
  if (given(datasheet?.vfovDeg)) pairs.push({ axis: 'vertical', got: fov.vfovDeg, want: datasheet.vfovDeg });
  if (given(datasheet?.dfovDeg)) pairs.push({ axis: 'diagonal', got: fov.dfovDeg, want: datasheet.dfovDeg });
  if (!pairs.length) items.push({ id: 'fov', status: 'skip', text: T.fovSkip });
  else {
    const off = pairs.filter((p) => Math.abs(p.got - p.want) >= L.fovToleranceDeg);
    const parts = (ps: typeof pairs) => ps.map((p) => T.fovPart(p.axis, p.got, p.want)).join(', ');
    items.push(off.length ? { id: 'fov', status: 'warn', text: T.fovOff(parts(off)) } : { id: 'fov', status: 'pass', text: T.fovOk(parts(pairs)) });
  }

  const dx = cal.cx - cal.widthPx / 2;
  const dy = cal.cy - cal.heightPx / 2;
  const ppOff = Math.abs(dx) > L.principalPointFraction * cal.widthPx || Math.abs(dy) > L.principalPointFraction * cal.heightPx;
  items.push({ id: 'principalPoint', status: ppOff ? 'warn' : 'pass', text: ppOff ? T.principalOff(dx, dy) : T.principalOk(dx, dy) });

  const ratio = cal.fx / cal.fy;
  const aspectOff = ratio < L.aspectMin || ratio > L.aspectMax;
  items.push({ id: 'aspect', status: aspectOff ? 'warn' : 'pass', text: aspectOff ? T.aspectOff(ratio) : T.aspectOk(ratio) });

  const fallback = isDefaultFocal(cal);
  items.push({ id: 'defaultFocal', status: fallback ? 'warn' : 'pass', text: fallback ? T.defaultFocal : T.notDefault });

  const worst = items.reduce<CheckStatus>((w, it) => (RANK[it.status] > RANK[w] ? it.status : w), 'skip');
  return { items, worst, fov };
}

// ------------------------------------------------------------------------------------------------ SDK XML output

/** A USB id the SDK reads: hex (0x046D), decimal, or a vendor name in letters (Logitech). */
export function usbIdOk(v: string): boolean {
  return /^(0x[0-9a-f]{1,4}|\d{1,5}|[A-Za-z][A-Za-z ]{0,31})$/i.test(v.trim());
}

/** A number as the SDK's files write it: up to 6 decimals, no trailing zeros, no "-0". */
function num(v: number): string {
  const r = Math.round(v * 1e6) / 1e6;
  return String(r === 0 ? 0 : r);
}
const xmlAttr = (v: string) => v.trim().replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The 8 distortion terms the SDK takes: the calibration's, padded with 0 (or cut) to 8. */
export function sdkDistortion(cal: Pick<Calibration, 'distortion'>): number[] {
  const out = cal.distortion.slice(0, 8);
  while (out.length < 8) out.push(0);
  return out;
}

/**
 * One `<Camera>` entry of an SDK calibration file, in the layout of the SDK's own examples (4-space indent, the `f`
 * suffix on focal length and principal point), ready to paste inside `<Calibrations>`.  `comment` (optional) goes on
 * the line above it.
 */
export function sdkCalibrationEntry(cal: Calibration, camera: UsbCameraId, comment = ''): string {
  const d = sdkDistortion(cal).map(num).join(', ');
  // an XML comment may not hold "--" or end in "-"
  const note = comment.replace(/-{2,}/g, '-').trim().replace(/-+$/, '').trim();
  const lines = [
    ...(note ? [`<!-- ${note} -->`] : []),
    `<Camera vid="${xmlAttr(camera.vid)}" pid="${xmlAttr(camera.pid)}">`,
    '    <Calibration',
    `        size="${num(cal.widthPx)} ${num(cal.heightPx)}"`,
    `        focalLength="${num(cal.fx)}f, ${num(cal.fy)}f"`,
    `        principalPoint="${num(cal.cx)}f, ${num(cal.cy)}f"`,
    `        distortionCoefficients="${d}"`,
    '        />',
    '</Camera>',
  ];
  return lines.join('\n');
}

/** A whole SDK calibration file (`teamwebcamcalibrations.xml`) holding the entries, for the Control Hub's Manage page. */
export function sdkCalibrationFile(entries: readonly string[]): string {
  const body = entries.map((e) => e.split('\n').map((l) => `    ${l}`).join('\n')).join('\n');
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<Calibrations>\n${body}\n</Calibrations>\n`;
}
