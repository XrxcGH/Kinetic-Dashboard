// Road Runner import, the model (item 10 S42b; DRIVE-TUNING-SPEC §5.4): the state of the Import panel (which ramp kind
// the student picked, the files fetched from the robot or opened, a failed fetch's sentence, the angular group choice,
// and the scatter exclusions), the fits of each file through rrFits.ts (kS and kV carried from the forward ramp into
// the lateral and dead-wheel angular fits, through rrImport.ts rrFeedforward and rrFeedInputs), the plots, and the
// analyses that hand the values to the Apply step exactly the way a Kinetic run's accepted values arrive
// (pageStore.accept with a TestAnalysis, so later steps unlock as if Kinetic had measured them; no new write path).
//
// Units: Road Runner's own, as RR's tuning page writes them: kS in volts, kV in volts per tick/s, lateralInPerTick in
// inches per tick, trackWidthTicks and the wheel positions in ticks.  kS and kV from an earlier result or the code are
// carried in Kinetic's canonical inch units (analyze.ts canon "kS.V" and "kV.Vin") and turned into ticks with inPerTick.
//
// Never trusts the fetch result: it may be missing, malformed, or echo a kind that is not an RrTuningKind (the main
// process echoes what it was asked), so the kind the panel asked for is the one used.  Every error is one plain
// sentence.  Works for any team: nothing here names a team or a robot.
//
// Pure module (node tests import it): `import type` only from @shared; runtime imports use .ts suffixes.
import type { DriveLocalizerKind, DriveTestKind } from '@shared/protocol';
import type { RrTuningKind } from '@shared/ipc';
import type { ResultKey } from '../../tuning/drive/order.ts';
import {
  angularRampDeadWheels,
  angularRampDriveEncoders,
  checkSpinAxis,
  driveEncoderTrackFactor,
  deadWheelTrackFactor,
  forwardRampFit,
  lateralRampFit,
  rrWheelPositionFields,
  type AngularDeadWheelResult,
  type AngularDriveEncoderResult,
  type ForwardRampResult,
  type LateralRampResult,
  type PooledFit,
  type RrDeadWheelLocalizer,
  type SpinAxisCheck,
} from '../../tuning/drive/rrFits.ts';
import {
  parseRrTuningFile,
  rrFeedforward,
  rrFeedInputs,
  type RrAngularRampFile,
  type RrFeedforward,
  type RrForwardRampFile,
  type RrLateralRampFile,
  type RrRampFile,
} from '../../tuning/drive/rrImport.ts';
import { fmtValue, type MeasuredValue, type TestAnalysis } from './analyze.ts';

// ------------------------------------------------------------------------------------------------ words

/** The profile the import belongs to (Road Runner 1.0). */
export const IMPORT_PROFILE = 'rr1';

/** The three loggers, in the order RR's tuning page runs them. */
export const IMPORT_KINDS: readonly RrTuningKind[] = ['forward-ramp', 'lateral-ramp', 'angular-ramp'];

export const IMPORT_KIND_LABEL: Record<RrTuningKind, string> = {
  'forward-ramp': 'Forward ramp',
  'lateral-ramp': 'Lateral ramp',
  'angular-ramp': 'Angular ramp',
};

/** What each file gives, one line under its choice. */
export const IMPORT_KIND_HINT: Record<RrTuningKind, string> = {
  'forward-ramp': 'ForwardRampLogger: kS and kV (dead wheels, a Pinpoint, or an OTOS).',
  'lateral-ramp': 'LateralRampLogger: lateralInPerTick (mecanum), with kS and kV from the forward ramp.',
  'angular-ramp': 'AngularRampLogger: the track width, plus kS and kV on drive encoders or the wheel positions on dead wheels.',
};

/** The test each kind stands for in Run tests (and in Apply's comment). */
export const IMPORT_TEST: Record<RrTuningKind, DriveTestKind> = {
  'forward-ramp': 'RAMP_FORWARD',
  'lateral-ramp': 'RAMP_LATERAL',
  'angular-ramp': 'RAMP_ANGULAR',
};

/** The sentence a failed fetch, or a build without the fetch, shows above Open a file (rrTuning.ts FETCH_FALLBACK). */
export const IMPORT_FETCH_FALLBACK = "Download the file from the robot's /tuning page and open it here.";
/** Competition mode: nothing goes to the robot (R704, R904). */
export const IMPORT_COMPETITION = 'Competition mode is on, so Kinetic does not fetch from the robot. Open a file you downloaded instead.';
/** The estimator named next to each imported value. */
export const IMPORT_ESTIMATOR = "Road Runner's fit, from the imported file";
/** kA does not come from a ramp. */
export const IMPORT_KA_NOTE = 'kA does not come from a ramp: run Feedforward check in Run tests for it.';

export type AngularGroup = 'driveEncoders' | 'deadWheels';
export const ANGULAR_GROUP_LABEL: Record<AngularGroup, string> = { driveEncoders: 'Drive encoders', deadWheels: 'Dead wheels' };
export const ANGULAR_GROUP_HINT: Record<AngularGroup, string> = {
  driveEncoders: 'kS, kV, and the track width from the drive motors’ encoders.',
  deadWheels: 'The wheel positions and the track width from the dead wheels (kS and kV from the forward ramp).',
};

export function isImportKind(v: unknown): v is RrTuningKind {
  return typeof v === 'string' && (IMPORT_KINDS as readonly string[]).includes(v);
}

// ------------------------------------------------------------------------------------------------ state

export interface ImportedFile {
  kind: RrTuningKind;
  file: RrRampFile;
  /** The file's name as shown (the robot's X-Filename, or the opened file's base name). */
  name: string;
  source: 'robot' | 'file';
}

export interface ImportState {
  /** The kind the student picked (Fetch and Open a file read this kind). */
  kind: RrTuningKind;
  files: Partial<Record<RrTuningKind, ImportedFile>>;
  /** One sentence when the last fetch failed: the panel shows it with Open a file. */
  fetchFailed: string | null;
  /** One sentence when the last file could not be read. */
  error: string | null;
  /** The student's angular group, when the file holds both (null: the default for the localizer). */
  angularGroup: AngularGroup | null;
  /** Scatter exclusions by plot id (ImportPlot.id), as ScatterFit reports them. */
  exclude: Record<string, boolean[]>;
  /** The values were handed to Apply (cleared when a file changes). */
  accepted: boolean;
}

export const IMPORT_INITIAL: ImportState = {
  kind: 'forward-ramp',
  files: {},
  fetchFailed: null,
  error: null,
  angularGroup: null,
  exclude: {},
  accepted: false,
};

/** Picks a kind; the last sentence goes with the old pick. */
export function importPickKind(s: ImportState, kind: RrTuningKind): ImportState {
  if (!isImportKind(kind)) return s;
  return { ...s, kind, fetchFailed: null, error: null };
}

/** The first line of a sentence, trimmed and capped, or null. */
function oneLine(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const line = v.split(/\r?\n/)[0].trim();
  return line ? line.slice(0, 300) : null;
}

/** The base name of a path ("C:/x/forward.json" → "forward.json"). */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** The state with this kind's file replaced, its exclusions dropped, and the accepted flag cleared. */
function withFile(s: ImportState, entry: ImportedFile): ImportState {
  const exclude: Record<string, boolean[]> = {};
  for (const [k, v] of Object.entries(s.exclude)) if (!k.startsWith(PLOT_PREFIX[entry.kind])) exclude[k] = v;
  return {
    ...s,
    files: { ...s.files, [entry.kind]: entry },
    exclude,
    fetchFailed: null,
    error: null,
    accepted: false,
    angularGroup: entry.kind === 'angular-ramp' ? null : s.angularGroup,
  };
}

/** Parses text as the asked kind into the state: the file, or the parser's sentence. */
function readInto(s: ImportState, asked: RrTuningKind, name: string, text: string, source: ImportedFile['source']): ImportState {
  const r = parseRrTuningFile(text, asked);
  if (!r.ok) return { ...s, error: r.error };
  return withFile(s, { kind: asked, file: r.file, name, source });
}

/**
 * A fetch answer for `asked` (native.rrTuning.fetch's result, or null when the call itself failed).  Only `ok`, `text`,
 * `fileName`, and `error` are read, each checked; the echoed kind is never trusted.
 */
export function importFetched(s: ImportState, asked: RrTuningKind, result: unknown): ImportState {
  if (!isImportKind(asked)) return s;
  const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : null;
  if (!r || r.ok !== true || typeof r.text !== 'string') {
    return { ...s, kind: asked, error: null, fetchFailed: oneLine(r?.error) ?? IMPORT_FETCH_FALLBACK };
  }
  const name = oneLine(r.fileName) ?? `${asked}/latest.json`;
  const next = readInto({ ...s, kind: asked }, asked, name, r.text, 'robot');
  // A file the robot served that does not read: the parser's sentence, and the file picker stays offered.
  return next.error ? { ...next, fetchFailed: IMPORT_FETCH_FALLBACK } : next;
}

/** A file the student opened for `kind`. */
export function importOpened(s: ImportState, kind: RrTuningKind, path: string, text: string): ImportState {
  if (!isImportKind(kind)) return s;
  return readInto({ ...s, kind }, kind, baseName(path), text, 'file');
}

/** Removes a kind's file. */
export function importRemove(s: ImportState, kind: RrTuningKind): ImportState {
  if (!s.files[kind]) return s;
  const files = { ...s.files };
  delete files[kind];
  const exclude: Record<string, boolean[]> = {};
  for (const [k, v] of Object.entries(s.exclude)) if (!k.startsWith(PLOT_PREFIX[kind])) exclude[k] = v;
  return { ...s, files, exclude, accepted: false };
}

/** Records one plot's exclusion mask (the same object when unchanged, so a store sees no change). */
export function importExclude(s: ImportState, plot: string, mask: readonly boolean[]): ImportState {
  const cur = s.exclude[plot];
  if (cur && cur.length === mask.length && cur.every((v, i) => v === mask[i])) return s;
  return { ...s, exclude: { ...s.exclude, [plot]: mask.slice() }, accepted: false };
}

// ------------------------------------------------------------------------------------------------ fits

/** Plot id prefixes per kind. */
const PLOT_PREFIX: Record<RrTuningKind, string> = { 'forward-ramp': 'forward', 'lateral-ramp': 'lateral', 'angular-ramp': 'angular' };

/** A mask only when it fits the points (a stale mask from other points is ignored). */
function maskFor(mask: readonly boolean[] | undefined, n: number): boolean[] | undefined {
  return mask && mask.length === n ? mask.slice() : undefined;
}

/** A fit that threw (a series of the wrong length) as a plain failure. */
function failed<T extends PooledFit>(base: T, reason: string): T {
  return { ...base, ok: false, reason };
}

const FIT_FAILED = 'Kinetic could not fit this file. Check that it is a complete Road Runner ramp log.';

/** The forward ramp's kS and kV fit (RR's page: every pooled point, the student's exclusions left out). */
export function fitForward(f: RrForwardRampFile, exclude?: readonly boolean[]): ForwardRampResult | null {
  try {
    const probe = forwardRampFit(f.log, f.powers, f.encoders);
    const mask = maskFor(exclude, probe.x.length);
    return mask ? forwardRampFit(f.log, f.powers, f.encoders, { exclude: mask }) : probe;
  } catch {
    return null;
  }
}

/** Where the carried kS and kV came from. */
export type FeedforwardFrom = 'forward' | 'earlier';

export interface CarriedFeedforward extends RrFeedforward {
  from: FeedforwardFrom;
}

/**
 * kS and kV in Road Runner's units for the lateral and dead-wheel angular fits: the forward file's fit when it worked,
 * else the values the session or the code already holds (canonical "kS.V" and "kV.Vin", with inPerTick), else null.
 */
export function carriedFeedforward(forward: ForwardRampResult | null, known: Readonly<Record<string, number | undefined>>): CarriedFeedforward | null {
  const ff = rrFeedforward(forward);
  if (ff) return { ...ff, from: 'forward' };
  const kS = known['kS.V'];
  const kVin = known['kV.Vin'];
  const ipt = known.inPerTick;
  if (typeof kS === 'number' && Number.isFinite(kS) && typeof kVin === 'number' && kVin > 0 && typeof ipt === 'number' && ipt > 0) {
    const carried = rrFeedforward({ ok: true, kS, kV: kVin * ipt });
    if (carried) return { ...carried, from: 'earlier' };
  }
  return null;
}

/** The lateral ramp's lateralInPerTick fit, with kS and kV carried and inPerTick known (rrFits refuses without). */
export function fitLateral(f: RrLateralRampFile, ff: RrFeedforward | null, inPerTick: number | null | undefined, exclude?: readonly boolean[]): LateralRampResult | null {
  const fed = rrFeedInputs(ff ? { ok: true, ...ff } : null, inPerTick, { lateral: f });
  if (!fed.lateral) return null;
  try {
    const probe = lateralRampFit(f.log, f.powers, f.perpEncoders, fed.lateral);
    const mask = maskFor(exclude, probe.x.length);
    return mask ? lateralRampFit(f.log, f.powers, f.perpEncoders, fed.lateral, { exclude: mask }) : probe;
  } catch {
    return null;
  }
}

/** The groups an angular file holds. */
export function angularGroupsOf(f: RrAngularRampFile | undefined | null): AngularGroup[] {
  if (!f) return [];
  const out: AngularGroup[] = [];
  if (f.driveEncoders) out.push('driveEncoders');
  if (f.deadWheels) out.push('deadWheels');
  return out;
}

/** The group shown: the student's choice when the file has it, else the one the localizer uses, else the first. */
export function angularGroupFor(f: RrAngularRampFile | undefined | null, choice: AngularGroup | null, localizer: DriveLocalizerKind | null): AngularGroup | null {
  const groups = angularGroupsOf(f);
  if (choice && groups.includes(choice)) return choice;
  if (localizer === 'driveEncoders' && groups.includes('driveEncoders')) return 'driveEncoders';
  if (localizer && localizer !== 'driveEncoders' && groups.includes('deadWheels')) return 'deadWheels';
  return groups[0] ?? null;
}

export interface AngularExclude {
  /** Drive encoders: the feedforward fit. */
  ff?: readonly boolean[];
  /** Either group: the track width fit. */
  track?: readonly boolean[];
  /** Dead wheels: one mask per wheel (parallel first, then perpendicular). */
  wheels?: readonly (readonly boolean[] | undefined)[];
}

export interface AngularFit {
  group: AngularGroup;
  driveEncoders: AngularDriveEncoderResult | null;
  deadWheels: AngularDeadWheelResult | null;
  /** The IMU orientation check on the spin. */
  spin: SpinAxisCheck;
  /** Wheel speed factor of the track width plot (RR kinematics). */
  trackFactor: number;
}

/** The angular ramp's fits for one group (dead wheels take kS and kV carried from the forward ramp). */
export function fitAngular(f: RrAngularRampFile, group: AngularGroup, ff: RrFeedforward | null, exclude: AngularExclude = {}): AngularFit | null {
  const spin = checkSpinAxis(f.imuRates);
  try {
    if (group === 'driveEncoders') {
      if (!f.driveEncoders) return null;
      const probe = angularRampDriveEncoders(f.log, f.driveEncoders);
      const opts = { exclude: maskFor(exclude.ff, probe.feedforward.x.length), trackExclude: maskFor(exclude.track, probe.trackWidth.x.length) };
      const res = opts.exclude || opts.trackExclude ? angularRampDriveEncoders(f.log, f.driveEncoders, opts) : probe;
      return { group, driveEncoders: res, deadWheels: null, spin, trackFactor: driveEncoderTrackFactor(f.drive) };
    }
    const fed = rrFeedInputs(ff ? { ok: true, ...ff } : null, null, { angular: f }).deadWheels;
    if (!fed) return null;
    const probe = angularRampDeadWheels(f.log, fed);
    const wheels = [...probe.par, ...probe.perp].map((w, i) => maskFor(exclude.wheels?.[i] ?? undefined, w.x.length));
    const opts = { exclude: wheels, trackExclude: maskFor(exclude.track, probe.trackWidth.x.length) };
    const res = wheels.some(Boolean) || opts.trackExclude ? angularRampDeadWheels(f.log, fed, opts) : probe;
    return { group, driveEncoders: null, deadWheels: res, spin, trackFactor: deadWheelTrackFactor(f.drive) };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------ plots

/** One scatter on the Import screen (drawn with ScatterFit: box select, E and I, residuals). */
export interface ImportPlot {
  /** Exclusion key: "forward", "lateral", "angular.ff", "angular.track", "angular.wheel.0", ... */
  id: string;
  title: string;
  x: number[];
  y: number[];
  xLabel: string;
  yLabel: string;
  model: 'line' | 'origin';
  slopeLabel: string;
  interceptLabel?: string;
}

/** The forward ramp's plot, from its fit without exclusions (so its points stay put while the student excludes). */
export function forwardPlot(base: ForwardRampResult | null): ImportPlot | null {
  if (!base || base.x.length === 0) return null;
  return { id: 'forward', title: 'Applied voltage against encoder velocity', x: base.x, y: base.y, xLabel: 'Encoder velocity (ticks/s)', yLabel: 'Applied voltage (V)', model: 'line', slopeLabel: 'kV', interceptLabel: 'kS' };
}

export function lateralPlot(base: LateralRampResult | null): ImportPlot | null {
  if (!base || base.x.length === 0) return null;
  return { id: 'lateral', title: 'Lateral speed against commanded speed', x: base.x, y: base.y, xLabel: 'Commanded speed (ticks/s)', yLabel: 'Lateral speed (in/s)', model: 'origin', slopeLabel: 'lateralInPerTick' };
}

/** Wheel position names in Road Runner's Params, by localizer (rrWheelPositionFields), for the plot titles. */
function wheelNames(loc: RrDeadWheelLocalizer, par: number, perp: number): string[] {
  const parNames = loc === 'threeDeadWheel' ? ['par0YTicks', 'par1YTicks'] : ['parYTicks'];
  return [...Array.from({ length: par }, (_, i) => parNames[i] ?? `Parallel wheel ${i + 1}`), ...Array.from({ length: perp }, (_, i) => (i === 0 ? 'perpXTicks' : `Perpendicular wheel ${i + 1}`))];
}

/** The localizer RR's wheel positions are written for (none for drive encoders or the OTOS). */
export function rrDeadWheelLocalizer(localizer: DriveLocalizerKind | null, parCount: number): RrDeadWheelLocalizer | null {
  if (localizer === 'pinpoint') return 'pinpoint';
  if (localizer === 'deadWheels3') return 'threeDeadWheel';
  if (localizer === 'deadWheels2') return 'twoDeadWheel';
  if (localizer === 'otos' || localizer === 'driveEncoders') return null;
  return parCount >= 2 ? 'threeDeadWheel' : 'twoDeadWheel';
}

/** Scaled copies keyed by their source array, so a plot keeps the same data identity between renders (ScatterFit resets on a new array). */
const kiloCache = new WeakMap<readonly number[], number[]>();
function kiloOf(y: readonly number[]): number[] {
  let out = kiloCache.get(y);
  if (!out) {
    out = y.map((v) => v / 1000);
    kiloCache.set(y, out);
  }
  return out;
}

export function angularPlots(base: AngularFit | null, localizer: DriveLocalizerKind | null): ImportPlot[] {
  if (!base) return [];
  const out: ImportPlot[] = [];
  // Wheel speeds run to five digits, which crowd the plot's axis label, so these plots show thousands of ticks per second.
  const kilo = (y: readonly number[]): number[] => kiloOf(y);
  const twY = base.trackFactor === 1 ? 'Wheel speed (1,000 ticks/s)' : `Wheel speed × ${base.trackFactor} (1,000 ticks/s)`;
  if (base.driveEncoders) {
    const ff = base.driveEncoders.feedforward;
    if (ff.x.length) out.push({ id: 'angular.ff', title: 'Applied voltage against wheel velocity', x: ff.x, y: ff.y, xLabel: 'Wheel velocity (ticks/s)', yLabel: 'Applied voltage (V)', model: 'line', slopeLabel: 'kV', interceptLabel: 'kS' });
    const tw = base.driveEncoders.trackWidth;
    if (tw.x.length) out.push({ id: 'angular.track', title: 'Wheel speed against turn rate', x: tw.x, y: kilo(tw.y), xLabel: 'Turn rate (rad/s)', yLabel: twY, model: 'origin', slopeLabel: 'trackWidthTicks (1,000 ticks)' });
  }
  if (base.deadWheels) {
    const dw = base.deadWheels;
    const wheels = [...dw.par, ...dw.perp];
    const names = wheelNames(rrDeadWheelLocalizer(localizer, dw.par.length) ?? 'twoDeadWheel', dw.par.length, dw.perp.length);
    wheels.forEach((w, i) => {
      if (w.x.length) out.push({ id: `angular.wheel.${i}`, title: `${names[i]}: wheel speed against turn rate`, x: w.x, y: kilo(w.y), xLabel: 'Turn rate (rad/s)', yLabel: 'Wheel speed (1,000 ticks/s)', model: 'origin', slopeLabel: `${names[i]} (1,000 ticks)` });
    });
    if (dw.trackWidth.x.length) out.push({ id: 'angular.track', title: 'Commanded wheel speed against turn rate', x: dw.trackWidth.x, y: kilo(dw.trackWidth.y), xLabel: 'Turn rate (rad/s)', yLabel: twY, model: 'origin', slopeLabel: 'trackWidthTicks (1,000 ticks)' });
  }
  return out;
}

/** The angular exclusions from the state's masks. */
export function angularExclude(s: Pick<ImportState, 'exclude'>, wheelCount = 4): AngularExclude {
  return {
    ff: s.exclude['angular.ff'],
    track: s.exclude['angular.track'],
    wheels: Array.from({ length: wheelCount }, (_, i) => s.exclude[`angular.wheel.${i}`]),
  };
}

// ------------------------------------------------------------------------------------------------ to Apply

/** What the analyses need besides the fits. */
export interface ImportAnalyzeContext {
  localizer: DriveLocalizerKind | null;
  /** Inches per tick (the forward push, or the code), for the canonical inch values later steps reuse. */
  inPerTick: number | null | undefined;
}

const finite = Number.isFinite;
const posNum = (v: unknown): v is number => typeof v === 'number' && finite(v) && v > 0;

function analysisOf(kind: RrTuningKind, values: MeasuredValue[], produces: ResultKey[], canon: Record<string, number>, notes: string[], warnings: string[]): TestAnalysis {
  return { test: IMPORT_TEST[kind], ok: true, reason: null, values, produces, notes, warnings, canon };
}

function v(key: string, label: string, value: number, units: string, fit: { r2: number; n: number }, inches?: string): MeasuredValue {
  const out: MeasuredValue = { key, label, value, units, estimator: IMPORT_ESTIMATOR, r2: fit.r2, n: fit.n };
  if (inches) out.inches = inches;
  return out;
}

/** The forward ramp's values (kS, kV) as an accepted run of RAMP_FORWARD. */
export function forwardAnalysis(fit: ForwardRampResult | null, ctx: ImportAnalyzeContext): TestAnalysis | null {
  if (!fit || !fit.ok || !finite(fit.kS) || !posNum(fit.kV)) return null;
  const ipt = ctx.inPerTick;
  const canon: Record<string, number> = { 'kS.V': fit.kS };
  if (posNum(ipt)) canon['kV.Vin'] = fit.kV / ipt;
  const inches = posNum(ipt) ? `${fmtValue(fit.kV / ipt, 4)} V per in/s` : undefined;
  return analysisOf(
    'forward-ramp',
    [v('kS', 'kS (static)', fit.kS, 'V', fit), v('kV', 'kV (velocity)', fit.kV, 'V per tick/s', fit, inches)],
    ['kS', 'kV'],
    canon,
    [`R² ${fmtValue(fit.r2, 4)} over ${fit.n} points.`],
    fit.warnings,
  );
}

export function lateralAnalysis(fit: LateralRampResult | null): TestAnalysis | null {
  if (!fit || !fit.ok || !posNum(fit.lateralInPerTick)) return null;
  return analysisOf(
    'lateral-ramp',
    [v('lateralInPerTick', 'Lateral inches per tick', fit.lateralInPerTick, 'in per tick', fit)],
    ['lateralInPerTick'],
    { lateralInPerTick: fit.lateralInPerTick },
    [`R² ${fmtValue(fit.r2, 4)} over ${fit.n} points.`],
    fit.warnings,
  );
}

/** Wheel position labels by RR field (the same words as analyze.ts). */
const WHEEL_LABEL: Record<string, [string, string]> = {
  par0YTicks: ['Parallel wheel 0 y', 'Parallel wheel 0 y'],
  par1YTicks: ['Parallel wheel 1 y', 'Parallel wheel 1 y'],
  parYTicks: ['Parallel wheel y', 'Parallel pod y'],
  perpXTicks: ['Perpendicular wheel x', 'Perpendicular pod x'],
};

/** The angular ramp's values for its group: kS, kV, and the track width (drive encoders), or the wheel positions and the track width (dead wheels). */
export function angularAnalysis(fit: AngularFit | null, ctx: ImportAnalyzeContext): TestAnalysis | null {
  if (!fit) return null;
  const ipt = ctx.inPerTick;
  const values: MeasuredValue[] = [];
  const produces: ResultKey[] = [];
  const canon: Record<string, number> = {};
  const notes: string[] = [];
  const warnings: string[] = fit.spin.ok ? [] : [fit.spin.message ?? 'The IMU did not read the turn about +z. Check the IMU orientation.'];
  const track = (tw: PooledFit, ticks: number) => {
    if (!tw.ok || !posNum(ticks)) return;
    values.push(v('trackWidthTicks', 'Track width', ticks, 'ticks', tw, posNum(ipt) ? `${fmtValue(ticks * ipt, 4)} in` : undefined));
    produces.push('trackWidth');
    if (posNum(ipt)) canon.trackWidthIn = ticks * ipt;
  };
  if (fit.driveEncoders) {
    const r = fit.driveEncoders;
    const ff = r.feedforward;
    if (ff.ok && finite(r.kS) && posNum(r.kV)) {
      values.push(v('kS', 'kS (static)', r.kS, 'V', ff), v('kV', 'kV (velocity)', r.kV, 'V per tick/s', ff, posNum(ipt) ? `${fmtValue(r.kV / ipt, 4)} V per in/s` : undefined));
      produces.push('kS', 'kV');
      canon['kS.V'] = r.kS;
      if (posNum(ipt)) canon['kV.Vin'] = r.kV / ipt;
    }
    warnings.push(...ff.warnings);
    track(r.trackWidth, r.trackWidthTicks);
  }
  if (fit.deadWheels) {
    const r = fit.deadWheels;
    track(r.trackWidth, r.trackWidthTicks);
    const loc = rrDeadWheelLocalizer(ctx.localizer, r.par.length);
    if (loc) {
      const fields = rrWheelPositionFields(loc, r);
      const fitOf: Record<string, PooledFit | undefined> = loc === 'threeDeadWheel' ? { par0YTicks: r.par[0], par1YTicks: r.par[1], perpXTicks: r.perp[0] } : { parYTicks: r.par[0], perpXTicks: r.perp[0] };
      let any = false;
      for (const [key, value] of Object.entries(fields)) {
        const f = fitOf[key];
        if (!f || !f.ok || !finite(value)) continue;
        values.push(v(key, WHEEL_LABEL[key]?.[loc === 'pinpoint' ? 1 : 0] ?? key, value, 'ticks', f));
        any = true;
      }
      if (any) {
        produces.push('wheelPositions');
        notes.push(
          loc === 'pinpoint'
            ? "Pod positions (ticks): the parallel pod's y is goBILDA's X pod offset, left of center positive, so it is minus the pod's slope against the turn rate."
            : "Wheel positions (ticks): each wheel's slope against the turn rate, as Road Runner's own tuning page shows it.",
        );
      }
    }
    if (r.trackWidth.ok) notes.push(`Road Runner's own tuning page shows ${fit.trackFactor === 2 ? 'half' : 'twice'} this track width for dead wheels; Kinetic's value matches how Road Runner turns the robot.`);
  }
  if (!values.length) return null;
  return analysisOf('angular-ramp', values, produces, canon, notes, warnings);
}

/** Every analysis with values, in test order (the panel's Apply accepts each like a finished run). */
export function importAnalyses(parts: { forward?: TestAnalysis | null; lateral?: TestAnalysis | null; angular?: TestAnalysis | null }): TestAnalysis[] {
  return [parts.forward, parts.lateral, parts.angular].filter((a): a is TestAnalysis => !!a && a.values.length > 0);
}

/** The reason a kind's fit gives no value, in words, or null when it gave one. */
export function fitReason(kind: RrTuningKind, fit: ForwardRampResult | LateralRampResult | AngularFit | null): string | null {
  if (!fit) return FIT_FAILED;
  if ('group' in fit) {
    const r = fit.driveEncoders ?? fit.deadWheels;
    return r && !r.ok ? r.reason : null;
  }
  return fit.ok ? null : (fit.reason ?? FIT_FAILED);
}

/** Every fit of a state at once (tests and the seed; the panel memoizes each stage itself). */
export function importFits(s: ImportState, known: Readonly<Record<string, number | undefined>>, localizer: DriveLocalizerKind | null) {
  const fwd = s.files['forward-ramp']?.file as RrForwardRampFile | undefined;
  const lat = s.files['lateral-ramp']?.file as RrLateralRampFile | undefined;
  const ang = s.files['angular-ramp']?.file as RrAngularRampFile | undefined;
  const forward = fwd ? fitForward(fwd, s.exclude.forward) : null;
  const ff = carriedFeedforward(forward, known);
  const lateral = lat ? fitLateral(lat, ff, known.inPerTick, s.exclude.lateral) : null;
  const group = angularGroupFor(ang, s.angularGroup, localizer);
  const angular = ang && group ? fitAngular(ang, group, ff, angularExclude(s)) : null;
  const ctx = { localizer, inPerTick: known.inPerTick };
  const analyses = importAnalyses({ forward: forwardAnalysis(forward, ctx), lateral: lateralAnalysis(lateral), angular: angularAnalysis(angular, ctx) });
  return { forward, feedforward: ff, lateral, group, angular, analyses };
}

/** The wording of where the carried kS and kV came from. */
export function carriedText(ff: CarriedFeedforward | null): string {
  if (!ff) return 'No kS and kV yet: open a forward ramp file, or accept kS and kV in Run tests first.';
  const what = `kS ${fmtValue(ff.kS, 4)} V and kV ${fmtValue(ff.kV, 4)} V per tick/s`;
  return ff.from === 'forward' ? `${what}, from the forward ramp file.` : `${what}, from earlier results or your code.`;
}

/** "Accepted 3 values from the Road Runner files." */
export function acceptedText(analyses: readonly TestAnalysis[]): string {
  const n = analyses.reduce((sum, a) => sum + a.values.length, 0);
  return n === 1 ? 'Accepted one value from the Road Runner files.' : `Accepted ${n} values from the Road Runner files.`;
}
