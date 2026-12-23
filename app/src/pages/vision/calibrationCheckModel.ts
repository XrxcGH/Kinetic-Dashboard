// Calibration check view's pure parts (VISION-TOOLS-SPEC §4.6 "Calibration check" and V28; item 11 plan S34): no DOM
// and no IPC, so app/tests/vision/calibrationCheckView.test.mjs loads them in node.  CalibrationCheck.tsx reads a file
// or pasted text through tuning/calibrationCheck.ts (S33) and shows the checks; this file holds what the view needs
// around that math:
//   - the words for each check and status (never color alone: the view shows an icon and these words);
//   - the typed boxes (image size, reprojection error, and the datasheet's field of view) read into the math's options;
//   - the list of calibrations a file holds (an SDK file can hold several cameras and sizes);
//   - the output: one `<Camera>` entry for an existing file, or a whole file to upload on the Control Hub's Manage
//     page, refused while the values cannot be used or the USB ids are not ones the SDK reads.
// Kinetic's calls (S33 review): only values that cannot be used fail; every other problem, the principal point more
// than 5% of the width or height from the center included, is a warning.  The math holds those limits.
import {
  checkCalibration,
  parseCalibration,
  sdkCalibrationEntry,
  sdkCalibrationFile,
  usbIdOk,
  type Calibration,
  type CalibrationCheck,
  type CalibrationSource,
  type CheckId,
  type CheckStatus,
  type DatasheetFov,
  type ParseOptions,
  type ParseResult,
  type UsbCameraId,
} from '../../tuning/calibrationCheck.ts';
import { parseDecimal } from '../../lib/num.ts';

/** Each check's name, in the order the math lists them. */
export const CHECK_LABELS: Record<CheckId, string> = {
  values: 'Values',
  reprojection: 'Reprojection error',
  fov: 'Field of view',
  principalPoint: 'Principal point',
  aspect: 'Aspect (fx / fy)',
  defaultFocal: 'SDK default',
};

/** A status as words (shown beside its icon). */
export const STATUS_WORDS: Record<CheckStatus, string> = {
  pass: 'Pass',
  warn: 'Warning',
  fail: 'Fail',
  skip: 'Not checked',
};

/** Where a calibration came from, in words. */
export const SOURCE_LABELS: Record<CalibrationSource, string> = {
  mrcal: 'MRCAL camera model',
  sdk: 'SDK calibration XML',
  zephyr: '3DF Zephyr export',
};

/** The file kinds the Open file dialog offers (other text can be pasted: detection goes by the text, not the name). */
export const CALIBRATION_FILE_FILTERS = [{ name: 'Calibration files', extensions: ['xml', 'cameramodel', 'txt'] }];

// ------------------------------------------------------------------------------------------------ typed boxes

/** A typed number: null when the box is empty, NaN when it is not a number above 0. */
export function readPositive(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const v = parseDecimal(t);
  return Number.isFinite(v) && v > 0 ? v : NaN;
}

/** The view's typed boxes, as text. */
export interface CalibrationInputs {
  widthPx: string;
  heightPx: string;
  reprojectionPx: string;
  hfovDeg: string;
  vfovDeg: string;
  dfovDeg: string;
}

export const EMPTY_INPUTS: CalibrationInputs = { widthPx: '', heightPx: '', reprojectionPx: '', hfovDeg: '', vfovDeg: '', dfovDeg: '' };

export type InputKey = keyof CalibrationInputs;

/** The largest field of view a box takes (degrees): a webcam's diagonal stays well under this. */
export const MAX_FOV_DEG = 179;

/**
 * The typed boxes as the math's options: the image size (used only when the file has none; both boxes or neither), a
 * typed reprojection error (it replaces one the file gives), and the datasheet's field of view.  `bad` names each box
 * whose text is not usable; a bad box is left out.
 */
export function readInputs(inputs: CalibrationInputs): { options: ParseOptions; datasheet: DatasheetFov; bad: InputKey[] } {
  const bad: InputKey[] = [];
  const get = (key: InputKey, max = Infinity, whole = false): number | null => {
    const v = readPositive(inputs[key]);
    if (v === null) return null;
    if (!Number.isFinite(v) || v > max || (whole && !Number.isInteger(v))) {
      bad.push(key);
      return null;
    }
    return v;
  };
  const w = get('widthPx', 100000, true);
  const h = get('heightPx', 100000, true);
  const rep = get('reprojectionPx', 1000);
  const datasheet: DatasheetFov = { hfovDeg: get('hfovDeg', MAX_FOV_DEG), vfovDeg: get('vfovDeg', MAX_FOV_DEG), dfovDeg: get('dfovDeg', MAX_FOV_DEG) };
  return { options: { sizePx: w && h ? { width: w, height: h } : null, reprojectionErrorPx: rep }, datasheet, bad };
}

// ------------------------------------------------------------------------------------------------ reading

/** A file's calibrations and the check of the one picked. */
export interface CalibrationView {
  parse: ParseResult;
  /** The picked calibration (the first when the index is out of range), or null when the file did not read. */
  calibration: Calibration | null;
  index: number;
  check: CalibrationCheck | null;
}

/** Reads the text and checks the calibration at `index` against the datasheet. */
export function viewCalibration(text: string, fileName: string, inputs: CalibrationInputs, index = 0): CalibrationView {
  const { options, datasheet } = readInputs(inputs);
  const parse = parseCalibration(text, fileName, options);
  if (!parse.ok) return { parse, calibration: null, index: 0, check: null };
  const i = index >= 0 && index < parse.calibrations.length ? index : 0;
  const calibration = parse.calibrations[i];
  return { parse, calibration, index: i, check: checkCalibration(calibration, datasheet) };
}

/** One calibration in the picker: its camera's ids (SDK files) and its image size. */
export function calibrationOptionLabel(cal: Calibration): string {
  const size = `${cal.widthPx} × ${cal.heightPx}`;
  return cal.camera ? `${cal.camera.vid || 'no vendor id'} ${cal.camera.pid || 'no product id'}, ${size}` : size;
}

/** The whole check in one line. */
export function verdictText(check: CalibrationCheck): string {
  const n = (s: CheckStatus) => check.items.filter((i) => i.status === s).length;
  if (check.worst === 'fail') return 'These values cannot be used.';
  const skipped = n('skip');
  const notChecked = skipped ? ` ${skipped} ${skipped === 1 ? 'check needs' : 'checks need'} more information.` : '';
  if (check.worst === 'warn') {
    const w = n('warn');
    return `${w} ${w === 1 ? 'warning' : 'warnings'}: read ${w === 1 ? 'it' : 'them'} before you use this calibration.${notChecked}`;
  }
  return `Every check that ran passed.${notChecked}`;
}

const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);

/** "61.9° wide, 48.1° tall, 74.4° diagonal": the field of view the intrinsics cover. */
export function fovText(fov: { hfovDeg: number; vfovDeg: number; dfovDeg: number }): string {
  return `${f1(fov.hfovDeg)}° wide, ${f1(fov.vfovDeg)}° tall, ${f1(fov.dfovDeg)}° diagonal`;
}

/** A value as the SDK file writes it: up to 6 decimals, no trailing zeros, no "-0". */
export function valueText(v: number): string {
  const r = Math.round(v * 1e6) / 1e6;
  return String(r === 0 ? 0 : r);
}

/** The distortion terms as a list, or words when there are none. */
export function distortionText(cal: Pick<Calibration, 'distortion'>): string {
  return cal.distortion.length ? cal.distortion.map(valueText).join(', ') : 'None (a pinhole model)';
}

// ------------------------------------------------------------------------------------------------ output

/** The camera ids the output starts from: the SDK file's own, else empty (typed by the team). */
export function startingIds(cal: Calibration | null): UsbCameraId {
  return cal?.camera ? { vid: cal.camera.vid, pid: cal.camera.pid } : { vid: '', pid: '' };
}

/** The comment above the entry: where the values came from. */
export function entryComment(cal: Calibration): string {
  if (cal.source === 'mrcal') return `From an MRCAL camera model${cal.lensModel ? ` (${cal.lensModel})` : ''}`;
  if (cal.source === 'zephyr') return 'From a 3DF Zephyr calibration';
  return 'From an SDK calibration file';
}

/** A file name for the saved file: webcam-calibration-<vid>-<pid>-<w>x<h>.xml (letters, digits, and dashes only). */
export function calibrationFileName(cal: Pick<Calibration, 'widthPx' | 'heightPx'>, ids: UsbCameraId): string {
  const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'camera';
  return `webcam-calibration-${slug(ids.vid)}-${slug(ids.pid)}-${Math.round(cal.widthPx)}x${Math.round(cal.heightPx)}.xml`;
}

/** The output, or why there is none yet. */
export type CalibrationOutput = { ok: true; entry: string; file: string; fileName: string } | { ok: false; why: string };

/** The SDK entry and file for a checked calibration; refused while its values cannot be used or an id is not valid. */
export function calibrationOutput(cal: Calibration | null, check: CalibrationCheck | null, ids: UsbCameraId): CalibrationOutput {
  if (!cal || !check) return { ok: false, why: 'Open a calibration first.' };
  if (check.worst === 'fail') return { ok: false, why: 'These values cannot be used, so there is no entry to write.' };
  const vidOk = usbIdOk(ids.vid);
  const pidOk = usbIdOk(ids.pid);
  if (!vidOk || !pidOk) {
    const which = !vidOk && !pidOk ? 'the vendor id and the product id' : !vidOk ? 'the vendor id' : 'the product id';
    return { ok: false, why: `Enter ${which}: hex such as 0x046D, a whole number, or a vendor name in letters.` };
  }
  const entry = sdkCalibrationEntry(cal, ids, entryComment(cal));
  return { ok: true, entry, file: sdkCalibrationFile([entry]), fileName: calibrationFileName(cal, ids) };
}
