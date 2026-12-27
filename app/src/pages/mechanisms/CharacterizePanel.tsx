// "Measure automatically" in the Tune step: the characterization panel
// of a lift, arm, turret, or flywheel.
//   Order and gating: the quasistatic ramp forward and reverse (one RAMP test, which ramps forward, coasts, and
//     ramps in reverse), then the dynamic step forward and the dynamic step in reverse (STEP, direction +1 and -1).  Each
//     is a TestCard (one click and a countdown; any key, a click, Esc, or STOP ends it; the robot keeps it inside the soft
//     limits), each runs once per run and is refused until Reset, and each waits for the one before it.
//   One Start runs all three: a run sequence (tuning/runSequence.ts) opens each card
//     and starts it through the card's startRef (the same path as a click), with a countdown before each; the next run
//     starts only after the one before ended DONE, and any other end, any cancel input, or leaving cancels the rest.
//     An arm rests at its lower soft limit after the quick step up, so for an arm the sequence pauses before run 3 with
//     "Raise the arm, then press Continue."; Continue starts run 3 with its countdown, and STOP or Esc ends the sequence
//     (useRunSequence listens for them during the pause, so this panel keeps no key handler of its own).
//   Fit: the finished runs' samples go through tuning/characterize (preprocess.ts, mechanismFit.ts,
//     diagnostics.ts, from 10 S22, used unchanged); the scatter is tuning/ScatterFit.tsx, so a box over points and E or I
//     (while the plot has focus) excludes or includes them, and the fit reruns on every change.
//   Verdicts and exports: each verdict is an icon plus words (TestCard's Verdict), a table compares the hold
//     probe with the fit, "Use these values" writes the same KineticGains as the other Tune cards (setGains, which the
//     Tune step's live gains then send to the robot and Save writes to the code), and Export CSV saves every sample with
//     why it was used, excluded, or dropped; Export for SysId saves one WPILOG of every sample in SI
//     (tuning/characterize/sysidExport.ts).
// UI audit: while the audit runs (canvasAuditOn), window.__kineticCharacterize.load(runs) shows sample runs in the panel
// (never sent to the robot), so scripts/ui-audit/visits/mechanism-tests.mjs visitCharacterize can capture the results part.
import { useEffect, useId, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { motorById, parseMotorCatalog } from '@shared/motorCatalog';
import catalogJson from '@shared/motorCatalog.json';
import { notify } from '../../components/toast';
import { Icon } from '../../components/icons';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { canvasAuditOn } from '../../lib/canvasAudit';
import { fileStamp, saveBinaryFile, saveTextFile } from '../../lib/files';
import { errorText, listText, plural } from '../../lib/text';
import { useTestSession, isTestActive } from '../../robot/testSession';
import { ScatterFit } from '../../tuning/ScatterFit';
import {
  CHAR_PARTS,
  DROP_TEXT,
  isCoast,
  preprocess,
  recordingFromTestSamples,
  type CharPart,
  type CharRecording,
  type CharSample,
  type PreparedRecording,
  type SampleTableParams,
} from '../../tuning/characterize/preprocess';
import { fitMechanism, fitRows, type GainName, type MechModel, type MechanismFit } from '../../tuning/characterize/mechanismFit';
import { chooseGains, diagnose, type ChosenGains, type Diagnostics, type HoldProbeValues } from '../../tuning/characterize/diagnostics';
import { MECHANISM_TYPE_LABELS, encoderMotor, isPositionType, type KineticMechanism, type MechGains } from '../../mechanisms/types';
import { STARTING_POINT_NOTE, gainLabel, gainUnits } from '../../mechanisms/recipes';
import { mechanismClassName } from '../../mechanisms/java/javaText';
import { TEST_POWER_CAP, readHoldProbe, testParams } from '../../mechanisms/mechanismStore';
import { sysidNameSets, sysidScale, sysidWpilibNamesOn, sysidWpilog, sysidFileName } from '../../tuning/characterize/sysidExport';
import { FlywheelIdCard } from './FlywheelIdCard';
import { TestCard, Verdict, cardKey, clearCardRun, confirmFreeToMove, useCardRun, useMechCards, useMechTestGate, type CardRun, type MechStepProps } from './TestCard';
import { useRunSequence, type StartFn } from '../../tuning/runSequence';
import { practicedThisSession, useRunBusy, useRunSettings } from '../../tuning/runSettings';
import { PracticeStop } from '../../tuning/PracticeStop';
import { PRACTICE_PASS_LINGER_MS } from '../../tuning/TestControls';

const CATALOG = parseMotorCatalog(catalogJson);

// ------------------------------------------------------------------------------------------------ pure helpers

/** The panel's three robot tests, in order: card id, robot test kind, and the parts each records. */
export const CHAR_CARDS = [
  { id: 'charQs', test: 'RAMP', parts: ['quasistatic-forward', 'quasistatic-reverse'] },
  { id: 'charDynF', test: 'STEP', parts: ['dynamic-forward'] },
  { id: 'charDynR', test: 'STEP', parts: ['dynamic-reverse'] },
] as const satisfies readonly { id: string; test: 'RAMP' | 'STEP'; parts: readonly CharPart[] }[];

export type CharCardId = (typeof CHAR_CARDS)[number]['id'];

/** Why a run of "Start all three" did not start: the box was unticked after its click (the card's gate text). */
const FREE_TO_MOVE_FIRST = 'Check "Robot on blocks / mechanism free to move" in the Safety card first.';

/** The pause line before an arm's quick step down (it fell back to its lower soft limit after the quick step up). */
export const ARM_RAISE_LINE = 'Raise the arm, then press Continue.';

/** The line to pause on before each of the three runs: only an arm with gravity pauses, and only before run 3. */
export function charPauses(type: KineticMechanism['type'], gravity: MechGains['gravity']): [null, null, string | null] {
  return [null, null, type === 'arm' && gravity !== 'NONE' ? ARM_RAISE_LINE : null];
}

/** The three runs' Start labels (the plain verbs of SOLO-TESTING-SPEC §6), for an up/down pair such as up and down. */
export function charRunLabels(up: string, down: string): [string, string, string] {
  return ['Slow ramp', `Quick step ${up}`, `Quick step ${down}`];
}

/** The four parts the panel lists (the coasts after them are fitted too, but are not tests of their own). */
export const TEST_PARTS = CHAR_PARTS.filter((p) => !isCoast(p));

export const PART_LABELS: Record<CharPart, string> = {
  'quasistatic-forward': 'Quasistatic forward',
  'quasistatic-reverse': 'Quasistatic reverse',
  'dynamic-forward': 'Dynamic forward',
  'dynamic-reverse': 'Dynamic reverse',
  'coast-forward': 'Coast after forward',
  'coast-reverse': 'Coast after reverse',
};

/**
 * The model to fit: a lift with gravity is an elevator, an arm with cosine gravity is an arm (it needs the Horizontal
 * mark), a lift or arm with a constant gravity term is an elevator, and everything else is simple (no gravity term).
 */
export function charModel(k: Pick<KineticMechanism, 'type' | 'gains'>): MechModel {
  const g = k.gains.gravity;
  if ((k.type === 'lift' || k.type === 'arm') && g === 'STATIC') return 'elevator';
  if (k.type === 'arm' && g === 'COSINE') return 'arm';
  return 'simple';
}

/**
 * The quick steps' default volts.  A lift or an arm moves up only once the volts beat gravity (kG) and the static friction
 * together, often 1.5 to 2.5 V on an FTC lift or arm (the simulator's lift needs about 2 V: kG 0.94 V plus 1.04 V of
 * friction, so a 2 V step barely moved it and the fit kept 1 of 49 samples).  3.5 V leaves at least 1 V to speed it up;
 * Kinetic still lowers the volts so it travels less than 40% of the way to the soft limit, and the max stays 4 V.  A
 * flywheel gets 4 V; a turret or a roller, with no gravity, 2 V.
 */
export function defaultStepVolts(type: string): number {
  if (type === 'flywheel') return 4;
  if (type === 'lift' || type === 'arm') return 3.5;
  return 2;
}

/** The gains a model measures, in the order the panel names them. */
export const modelGains = (model: MechModel): GainName[] => (model === 'simple' ? ['kS', 'kV', 'kA'] : ['kS', 'kV', 'kA', 'kG']);

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Ticks per mechanism unit (1 for ticks), or null. */
export const ticksPerUnit = (k: Pick<KineticMechanism, 'units' | 'ticksPerUnit'>): number | null =>
  k.units === 'ticks' ? 1 : k.ticksPerUnit && k.ticksPerUnit > 0 ? k.ticksPerUnit : null;

/**
 * How a run's samples turn into mechanism units: from the params the test started with (so a later calibration does not
 * change what an earlier run meant), else from the mechanism as it is now.  Null without ticks per unit.
 */
export function sampleParams(params: Record<string, unknown> | null, k: KineticMechanism): SampleTableParams | null {
  const p = params ?? {};
  const tpu = num(p.ticksPerUnit) ?? ticksPerUnit(k);
  if (!tpu || !(tpu > 0)) return null;
  const cal = obj(p.calibration) ?? (k.calibration as unknown as Record<string, unknown> | null);
  const lim = obj(p.limits);
  const limits =
    lim && num(lim.min) != null && num(lim.max) != null
      ? { min: lim.min as number, max: lim.max as number }
      : k.limits && isPositionType(k.type)
        ? { min: k.limits.min, max: k.limits.max }
        : null;
  return {
    type: typeof p.type === 'string' ? p.type : k.type,
    units: typeof p.units === 'string' ? p.units : k.units,
    ticksPerUnit: tpu,
    calibration: (cal as SampleTableParams['calibration']) ?? null,
    limits,
  };
}

/** One finished run of a panel card. */
export interface CharRun {
  card: CharCardId;
  run: CardRun;
}

/** The recordings of the finished runs (a run that stopped early, or has no samples, is left out). */
export function charRecordings(runs: readonly CharRun[], k: KineticMechanism): CharRecording[] {
  const out: CharRecording[] = [];
  for (const { card, run } of runs) {
    const spec = CHAR_CARDS.find((c) => c.id === card);
    if (!spec || !run.ok || !run.columns || run.rows.length < 3) continue;
    const params = sampleParams(run.params, k);
    if (!params) continue;
    try {
      out.push(recordingFromTestSamples(card, spec.test, { columns: run.columns, rows: run.rows }, params));
    } catch {
      /* a table without the columns the fit needs: the run is left out */
    }
  }
  return out;
}

/** Everything the panel shows for one set of runs and exclusions. */
export interface Measured {
  model: MechModel;
  positionStep: number;
  prepared: PreparedRecording[];
  fit: MechanismFit;
  diag: Diagnostics;
  chosen: ChosenGains;
}

/** Fits and diagnoses prepared recordings as one measurement. */
export function measurePrepared(
  prepared: PreparedRecording[],
  k: KineticMechanism,
  opts: { exclude?: ReadonlySet<string>; hold?: HoldProbeValues | null; positionStep?: number } = {},
): Measured {
  const tpu = ticksPerUnit(k);
  const positionStep = opts.positionStep ?? (tpu ? 1 / tpu : 0);
  const model = charModel(k);
  const fit = fitMechanism(prepared, model, opts.exclude ? { exclude: opts.exclude } : {});
  const diag = diagnose(prepared, fit, { units: k.units, positionStep });
  return { model, positionStep, prepared, fit, diag, chosen: chooseGains(fit, diag, opts.hold ?? null) };
}

/** Preprocesses, fits, and diagnoses the recordings as one measurement (null with no recordings). */
export function measure(
  recs: readonly CharRecording[],
  k: KineticMechanism,
  opts: { exclude?: ReadonlySet<string>; hold?: HoldProbeValues | null; positionStep?: number } = {},
): Measured | null {
  if (!recs.length) return null;
  const tpu = ticksPerUnit(k);
  const positionStep = opts.positionStep ?? (tpu ? 1 / tpu : 0);
  return measurePrepared(preprocess(recs, { positionStep }), k, { ...opts, positionStep });
}

/**
 * The scatter's points: each fit row's speed, and the volts that went to speed (the volts less what accelerated it and
 * what held it against gravity, from the fit over every row), mirrored so both directions share one line: the line's
 * intercept is about kS and its slope about kV.  The points stay the same while the student excludes some, so the
 * plot's selection holds; without a fit, the volts alone.
 */
export function scatterPoints(prepared: readonly PreparedRecording[], base: MechanismFit): { x: number[]; y: number[]; ids: string[] } {
  const { rows } = fitRows(prepared);
  const x: number[] = [];
  const y: number[] = [];
  const ids: string[] = [];
  for (const s of rows) {
    const sg = Math.sign(s.velocity) || 1;
    let v = s.volts;
    if (base.ok) {
      v -= base.kA.value * s.acceleration;
      if (base.model === 'elevator') v -= base.kG.value;
      else if (base.model === 'arm') v -= base.kG.value * Math.cos(s.angleRad + base.offsetRad);
    }
    x.push(Math.abs(s.velocity));
    y.push(sg * v);
    ids.push(s.id);
  }
  return { x, y, ids };
}

/** The exclusion set of a plot mask (mask[i] is the point of ids[i]). */
export function exclusionFromMask(ids: readonly string[], mask: ArrayLike<boolean>): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i++) if (mask[i]) out.add(ids[i]);
  return out;
}

/** Per test part: samples recorded and kept (null when no finished run recorded it). */
export function partStatus(prepared: readonly PreparedRecording[]): Record<string, { samples: number; kept: number } | null> {
  const out: Record<string, { samples: number; kept: number } | null> = {};
  for (const part of TEST_PARTS) out[part] = null;
  for (const p of prepared) {
    for (const s of p.parts) {
      if (isCoast(s.part)) continue;
      const cur = out[s.part] ?? { samples: 0, kept: 0 };
      out[s.part] = { samples: cur.samples + s.samples, kept: cur.kept + s.kept };
    }
  }
  return out;
}

const sig4 = (x: number) => Number(x.toPrecision(4));

/**
 * The gains "Use these values" writes, or null when there is nothing safe to write: kS (and kG for a gravity model) from
 * the fit, or from the hold probe when the diagnostics say so; kV and kA only when the fit found them valid.  Nothing when
 * the run was refused, or when the fit is not usable and there is no hold probe to fall back on.
 */
export function gainsToWrite(m: Measured): Partial<MechGains> | null {
  const { fit, diag, chosen, model } = m;
  if (diag.refusal) return null;
  const useHold = chosen.source === 'holdProbe';
  if (!diag.usable && !useHold) return null;
  const g: Partial<MechGains> = { kS: sig4(chosen.kS) };
  if (model !== 'simple') g.kG = sig4(chosen.kG);
  if (fit.ok && fit.kV.valid) g.kV = sig4(chosen.kV);
  if (fit.ok && fit.kA.valid) g.kA = sig4(chosen.kA);
  g.source = useHold ? 'holdProbe' : 'fit';
  return g;
}

/** True when the mechanism already holds every value of `g`. */
export function gainsInUse(k: Pick<KineticMechanism, 'gains'>, g: Partial<MechGains>): boolean {
  return (['kS', 'kV', 'kA', 'kG'] as const).every((key) => g[key] === undefined || Math.abs((k.gains[key] ?? 0) - (g[key] as number)) < 1e-9);
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Why a sample is or is not in the fit, for the CSV: used, excluded (by box select), or dropped with the reason. */
function sampleStatus(s: CharSample, excluded: ReadonlySet<string>): string {
  if (s.drop) return `dropped: ${DROP_TEXT[s.drop]}`;
  return excluded.has(s.id) ? 'excluded' : 'used';
}

/**
 * Every sample of the runs as CSV: the run, the sample, the part, time, position, the fitted velocity, acceleration, and
 * volts, the applied volts, the hub's velocity, the arm's angle, and the status.  Units are the mechanism's.
 */
export function characterizationCsv(prepared: readonly PreparedRecording[], units: string, excluded: ReadonlySet<string> = new Set()): string {
  const head = [
    'run',
    'sample',
    'part',
    't_s',
    `position_${units}`,
    `velocity_${units}_per_s`,
    `acceleration_${units}_per_s2`,
    'volts',
    'applied_volts',
    `hub_velocity_${units}_per_s`,
    'angle_rad',
    'status',
  ];
  const lines = [head.join(',')];
  for (const p of prepared) {
    for (const s of p.samples) {
      lines.push(
        [p.id, s.index, s.part ?? '', s.t, s.position, s.velocity, s.acceleration, s.volts, s.appliedVolts, s.hubVelocity, s.angleRad, sampleStatus(s, excluded)]
          .map(csvCell)
          .join(','),
      );
    }
  }
  return lines.join('\n') + '\n';
}

// ------------------------------------------------------------------------------------------------ audit hook

/** A sample run for the UI audit: a testSamples table and the params it started with. */
export interface AuditCharRun {
  card: CharCardId;
  test: string;
  columns: string[];
  rows: number[][];
  params: Record<string, unknown>;
  values?: Record<string, unknown>;
}

let auditMechanism: string | null = null;

if (canvasAuditOn()) {
  (globalThis as typeof globalThis & { __kineticCharacterize?: { load(runs: AuditCharRun[]): boolean } }).__kineticCharacterize = {
    load: (runs) => {
      if (!auditMechanism) return false;
      const name = auditMechanism;
      const next = { ...useMechCards.getState().runs };
      for (const r of runs) {
        next[cardKey(name, r.card)] = {
          test: r.test,
          phase: 'done',
          ok: true,
          message: null,
          values: r.values ?? {},
          columns: r.columns,
          rows: r.rows,
          fault: null,
          params: r.params,
        };
      }
      useMechCards.setState({ runs: next });
      return true;
    },
  };
}

// ------------------------------------------------------------------------------------------------ component

const fmt = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? '—' : String(Number(x.toPrecision(d))));
const pctText = (x: number | null) => (x == null || !Number.isFinite(x) ? '—' : `${x >= 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)}%`);
const nowIso = () => new Date().toISOString();

export interface CharacterizePanelProps extends Pick<MechStepProps, 'name' | 'kinetic' | 'onBlocks' | 'dispatch'> {
  /** The Tune step's reason no test can run yet (a missing calibration, ticks per unit, or Horizontal mark), or null. */
  blockedReason: string | null;
}

export function CharacterizePanel(p: CharacterizePanelProps) {
  const { name, kinetic: k, dispatch } = p;
  const id = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const keys = CHAR_CARDS.map((c) => cardKey(name, c.id));
  const qs = useCardRun(keys[0]);
  const dynF = useCardRun(keys[1]);
  const dynR = useCardRun(keys[2]);
  const probe = useCardRun(cardKey(name, 'probe'));
  const running = useTestSession((s) => isTestActive(s));
  const model = charModel(k);
  const gains = modelGains(model);
  const label = MECHANISM_TYPE_LABELS[k.type].toLowerCase();
  const position = isPositionType(k.type);
  const spinning = k.type === 'flywheel';
  const [up, down] = k.type === 'lift' || k.type === 'arm' ? ['up', 'down'] : ['forward', 'in reverse'];
  const runLabels = charRunLabels(up, down);
  const { requireHold } = useRunSettings();
  const runBusy = useRunBusy();
  const open = useMechCards((s) => s.open);
  // The cards' own gate (connected, the OpMode in INIT, the battery); "free to move" is the button's own words below.
  const gateAll = useMechTestGate(true, true);
  // "Free to move: start all three" ticks the box at its click; until the page shows it ticked, the runs may start.
  const ticked = useRef(false);
  useEffect(() => {
    if (p.onBlocks) ticked.current = false;
  }, [p.onBlocks]);
  const freeOk = () => p.onBlocks || ticked.current;
  // Before the session's Practice stop, "Start all three" shows the drill here (as a card's Start does in its card); once
  // it passes, its "You are ready" stays a moment, then focus goes back to the button.
  const [drill, setDrill] = useState(false);
  const allBtn = useRef<HTMLButtonElement>(null);
  const drillTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (drillTimer.current) clearTimeout(drillTimer.current);
  }, []);
  const onDrillPass = () => {
    if (drillTimer.current) clearTimeout(drillTimer.current);
    drillTimer.current = setTimeout(() => {
      drillTimer.current = null;
      setDrill(false);
      allBtn.current?.focus();
    }, PRACTICE_PASS_LINGER_MS);
  };

  // One Start runs all three: each step opens its card, then starts it through the card's own start (startRef) once the
  // card's controls are mounted.  The cards' onEnded tell the sequence how each run ended.
  const cardStarts = useMemo<MutableRefObject<StartFn | null>[]>(() => CHAR_CARDS.map(() => ({ current: null })), []);
  const stepStarts = useMemo<MutableRefObject<StartFn | null>[]>(() => CHAR_CARDS.map(() => ({ current: null })), []);
  const pending = useRef<{ i: number; minCountdownS: number } | null>(null);
  const pauses = charPauses(k.type, k.gains.gravity);
  const seq = useRunSequence(stepStarts.map((startRef, i) => ({ startRef, label: runLabels[i], pause: pauses[i] })));
  stepStarts.forEach((ref, i) => {
    ref.current = (source, o) => {
      // never a silent "free to move": a box unticked during the sequence stops it (each click shows those words)
      if (!freeOk()) return FREE_TO_MOVE_FIRST;
      const fn = cardStarts[i].current;
      if (fn && useMechCards.getState().open === keys[i]) return fn(source, o);
      pending.current = { i, minCountdownS: o?.minCountdownS ?? 0 };
      useMechCards.setState({ open: keys[i] });
      return null;
    };
  });
  // A sequence that ended forgets the start it was waiting for.
  useEffect(() => {
    if (seq.state !== 'running') pending.current = null;
  }, [seq.state]);
  // Children's effects run first, so the opened card's controls have set their start by now.  The start waits one task:
  // in the commit that mounts the card's controls, React's development double effect unmounts and remounts them right
  // after this effect, and that would drop a countdown started here (the run view then froze at "Starting in 3").
  const seqNow = useRef(seq);
  seqNow.current = seq;
  useEffect(() => {
    const w = pending.current;
    if (!w || seq.state !== 'running' || seq.index !== w.i) return;
    if (!cardStarts[w.i].current || open !== keys[w.i]) return;
    const t = setTimeout(() => {
      const s = seqNow.current;
      const fn = cardStarts[w.i].current;
      if (pending.current !== w || s.state !== 'running' || s.index !== w.i || !fn || useMechCards.getState().open !== keys[w.i]) return;
      pending.current = null;
      const why = freeOk() ? fn('laptop', { minCountdownS: w.minCountdownS }) : FREE_TO_MOVE_FIRST;
      if (why) s.cancel(why);
    }, 0);
    return () => clearTimeout(t);
  });

  // The pause before an arm's run 3 (STOP or Esc then ends the sequence, in useRunSequence): Continue takes focus once
  // run 2's run view has closed (the view gives focus back to where it was when it closes).  Continue hides while any run
  // is going and is disabled while the page is blocked (the note then says why), so a press never ends the sequence.
  const continueBtn = useRef<HTMLButtonElement>(null);
  const paused = seq.state === 'running' && seq.paused;
  useEffect(() => {
    if (!paused) return;
    const timer = setInterval(() => {
      if (document.querySelector('[data-run-overlay]') || !continueBtn.current || continueBtn.current.disabled) return;
      continueBtn.current.focus();
      clearInterval(timer);
    }, 200);
    return () => clearInterval(timer);
  }, [paused]);

  useEffect(() => {
    auditMechanism = name;
    return () => {
      if (auditMechanism === name) auditMechanism = null;
    };
  }, [name]);

  const runs = useMemo(
    () =>
      [
        { card: 'charQs' as const, run: qs },
        { card: 'charDynF' as const, run: dynF },
        { card: 'charDynR' as const, run: dynR },
      ].filter((r): r is CharRun => !!r.run),
    [qs, dynF, dynR],
  );
  // Only what the fit reads: a gain written by "Use these values" must not start the plot's selection over.
  const shape = useMemo(
    () => k,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [k.type, k.units, k.ticksPerUnit, k.calibration, k.limits, k.gains.gravity],
  );
  const recs = useMemo(() => charRecordings(runs, shape), [runs, shape]);

  // The hold probe's kS and kG: this session's probe, else the project's values when they came from a probe.
  const hold = useMemo<HoldProbeValues | null>(() => {
    if (model === 'simple') return null;
    const r = probe?.values ? readHoldProbe(probe.values) : null;
    if (r) return { kS: r.kS, kG: r.kG };
    return k.gains.source === 'holdProbe' ? { kS: k.gains.kS, kG: k.gains.kG } : null;
  }, [probe, model, k.gains]);

  const base = useMemo(() => measure(recs, shape), [recs, shape]);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const fitted = useMemo(
    () => (base && excluded.size ? measurePrepared(base.prepared, shape, { exclude: excluded, positionStep: base.positionStep }) : base),
    [base, shape, excluded],
  );
  const measured = useMemo(() => (fitted ? { ...fitted, chosen: chooseGains(fitted.fit, fitted.diag, hold) } : null), [fitted, hold]);
  const points = useMemo(() => (base ? scatterPoints(base.prepared, base.fit) : null), [base]);
  const status = useMemo(() => partStatus(base?.prepared ?? []), [base]);

  const doneReason = 'Done in this run. Reset to run it again.';
  const cardBlock = (i: number, run: CardRun | null): string | null => {
    if (p.blockedReason) return p.blockedReason;
    if (run?.ok) return doneReason;
    if (i === 1 && !qs?.ok) return 'Run the slow ramp first.';
    if (i === 2 && !dynF?.ok) return `Run the quick step ${up} first.`;
    return null;
  };

  const reset = () => {
    seq.cancel();
    for (const key of keys) clearCardRun(key);
    setExcluded(new Set());
    // Reset leaves with the runs: keep the keyboard in the panel instead of dropping it to the page.
    titleRef.current?.focus();
  };

  const write = measured ? gainsToWrite(measured) : null;
  const inUse = write ? gainsInUse(k, write) : false;
  const written = write ? (['kS', 'kV', 'kA', 'kG'] as const).filter((g) => write[g] !== undefined) : [];

  const exportCsv = async () => {
    if (!measured) return;
    const file = `kinetic-${name.replace(/[^\w-]+/g, '_')}-measure-${fileStamp()}.csv`;
    try {
      const path = await saveTextFile(file, characterizationCsv(measured.prepared, k.units, excluded), [{ name: 'CSV', extensions: ['csv'] }], 'text/csv');
      if (path) notify(path === 'download' ? `Saved ${file}.` : `Saved ${path}.`, 'ok', { timeoutMs: 2500 });
    } catch (e) {
      notify(`Could not save the CSV: ${errorText(e)}`, 'err');
    }
  };

  // Export for SysId: one WPILOG of every sample in SI; the WPILib names (UNVERIFIED) only
  // with the developer flag, as a second file.
  const exportSysId = async () => {
    if (!measured) return;
    const ph = k.physics;
    const counts = ph.motor ? motorById(CATALOG, ph.motor)?.encoderCountsPerRev : ph.motorOther?.encoderCountsPerRev;
    const scale = sysidScale({
      type: k.type,
      units: k.units,
      ticksPerUnit: ticksPerUnit(k),
      ticksPerTurn: counts && counts > 0 ? counts * (ph.gearing > 0 ? ph.gearing : 1) : null,
      spoolDiameterIn: ph.spoolDiameterIn ?? null,
    });
    if (!scale.ok) {
      notify(scale.reason, 'err');
      return;
    }
    const motor = encoderMotor(k)?.name ?? k.motors[0]?.name ?? name;
    const stamp = fileStamp();
    for (const nameSet of sysidNameSets(sysidWpilibNamesOn(globalThis.localStorage))) {
      const file = sysidFileName(name, nameSet, stamp);
      try {
        const out = sysidWpilog(measured.prepared, { nameSet, mechanism: name, motor, scale: scale.scale, type: k.type });
        const path = await saveBinaryFile(file, out.bytes, [{ name: 'WPILOG', extensions: ['wpilog'] }]);
        if (!path) return;
        notify(path === 'download' ? `Saved ${file}.` : `Saved ${path}.`, 'ok', { timeoutMs: 2500 });
      } catch (e) {
        notify(`Could not save the SysId file: ${errorText(e)}`, 'err');
        return;
      }
    }
  };

  const capPct = Math.round(TEST_POWER_CAP * 100);
  const stepInputs = [
    { key: 'volts', label: 'Volts', unit: 'V', default: defaultStepVolts(k.type), min: 0.5, max: spinning ? 6 : 4, step: 0.1 },
    { key: 'durationS', label: 'Duration', unit: 's', default: spinning ? 2 : 1, min: 0.1, max: spinning ? 5 : 3, step: 0.1 },
  ];
  const stepHowFar = position
    ? 'Kinetic lowers the volts so it travels less than 40% of the way to the soft limit, and stops near the limit.'
    : `For the time you set, at most ${capPct}% of full power, then it coasts.`;

  return (
    <section className="mx-char" aria-labelledby={`${id}-title`} data-mech-char>
      <div className="mx-card mx-char-head">
        <h3 id={`${id}-title`} ref={titleRef} tabIndex={-1} className="mx-card-title">
          Measure automatically <span className="mx-optional">(optional)</span>
        </h3>
        <p className="mx-note">
          <span>
            {requireHold
              ? `Three short runs measure ${listText(gains)} together: a slow ramp each way, then a quick step ${up} and a quick step ${down}. Hold the button through each run; letting go stops the ${label}. Each runs once; Reset runs them again.`
              : `Three short runs measure ${listText(gains)} together: a slow ramp each way, then a quick step ${up} and a quick step ${down}. One Start runs all three, with a short countdown before each. Each runs once; Reset runs them again.`}
          </span>
        </p>
        {!requireHold && (
          <div className="mx-char-run">
            <button
              ref={allBtn}
              type="button"
              className="btn go mx-char-all"
              disabled={!!p.blockedReason || !!gateAll || runs.length > 0 || running || runBusy || seq.state === 'running'}
              aria-describedby={`${id}-run-why`}
              onClick={() => {
                if (!practicedThisSession()) {
                  setDrill(true);
                  return;
                }
                if (!p.onBlocks) {
                  ticked.current = true;
                  confirmFreeToMove(name);
                }
                seq.start();
              }}
              data-mech-char-all
            >
              <Icon name="play" size={18} /> {p.onBlocks ? 'Start all three' : 'Free to move: start all three'}
            </button>
            <p id={`${id}-run-why`} className="mx-note" role="status">
              <span>
                {paused && (p.blockedReason || gateAll)
                  ? p.blockedReason || gateAll
                  : seq.state !== 'idle' && seq.message
                    ? seq.message
                    : p.blockedReason
                      ? p.blockedReason
                      : gateAll
                        ? gateAll
                        : runs.length > 0
                          ? 'Reset first to run all three again.'
                          : 'About 30 seconds when you press A on the gamepad after each run, which keeps its result. Without a press, each result waits 20 seconds: about 90 seconds in all.'}
              </span>
            </p>
            {paused && !runBusy && (
              <button
                ref={continueBtn}
                type="button"
                className="btn go small fade-in"
                disabled={!!p.blockedReason || !!gateAll}
                aria-describedby={`${id}-run-why`}
                onClick={() => seq.resume()}
                data-mech-char-continue
              >
                <Icon name="play" size={14} /> Continue
              </button>
            )}
            {drill && (
              <div className="tc-prompt" role="group" aria-label="Practice stop">
                <PracticeStop compact onPass={onDrillPass} />
              </div>
            )}
          </div>
        )}
        <ul className="mx-char-parts" aria-label="Parts measured">
          {TEST_PARTS.map((part) => {
            const s = status[part];
            const word = !s ? 'Not run yet' : s.kept > 0 ? `${s.kept} of ${s.samples} samples used` : 'No usable samples';
            return (
              <li key={part} className="mx-char-part" data-mech-char-part={part}>
                <LineIcon className="mx-ic" d={!s ? LINE_ICONS.clock : s.kept > 0 ? LINE_ICONS.check : LINE_ICONS.warn} size={14} />
                <span>
                  {PART_LABELS[part]}: {word}
                </span>
              </li>
            );
          })}
        </ul>
        {runs.length > 0 && (
          <div className="mx-actions">
            <button type="button" className="btn small" disabled={running || runBusy || seq.state === 'running'} onClick={reset} aria-describedby={`${id}-reset`} data-mech-char-reset>
              <Icon name="refresh" size={14} /> Reset
            </button>
            <span id={`${id}-reset`} className="mx-field-range">
              Forgets these runs so each can run again.
            </span>
          </div>
        )}
      </div>

      <TestCard
        cardKey={keys[0]}
        id="charQs"
        title="Run 1 of 3: slow ramp each way (quasistatic)"
        summary={`The volts rise slowly ${up}, then ${down}; the speed at each volt gives kS and kV${model === 'simple' ? '' : ', and gravity gives kG'}.`}
        test="RAMP"
        mechanism={name}
        kinetic={k}
        powered
        what={`The ${label} ramps ${up} slowly, coasts, then ramps ${down}.`}
        howFar={position ? `Until it nears a soft limit or reaches ${capPct}% of full power, each way.` : `Up to ${capPct}% of full power, each way.`}
        cap={TEST_POWER_CAP}
        onBlocks={p.onBlocks}
        startLabel={runLabels[0]}
        holdStartLabel="Hold to ramp"
        startRef={cardStarts[0]}
        onEnded={(e, why) => seq.ended(0, e, why)}
        blockedReason={cardBlock(0, qs)}
        inputs={[{ key: 'voltsPerS', label: 'Ramp rate', unit: 'V/s', default: 1, min: 0.25, max: 4, step: 0.05 }]}
        params={(v) => testParams(name, k, { voltsPerS: v.voltsPerS, reverse: true })}
        setup={<p className="mx-note"><span>{spinning ? 'Keep hands and game pieces clear of the wheel.' : `Start with the ${label} near the middle of its travel.`}</span></p>}
        result={(run) => <RunParts run={run} card="charQs" />}
        done={!!qs?.ok}
      />
      <TestCard
        cardKey={keys[1]}
        id="charDynF"
        title={`Run 2 of 3: quick step ${up} (dynamic)`}
        summary="A sudden constant push; how fast it gathers speed gives kA."
        test="STEP"
        mechanism={name}
        kinetic={k}
        powered
        what={`The ${label}, ${up}, at constant volts for a moment, then it coasts.`}
        howFar={stepHowFar}
        cap={TEST_POWER_CAP}
        onBlocks={p.onBlocks}
        startLabel={runLabels[1]}
        holdStartLabel={`Hold to step ${up}`}
        startRef={cardStarts[1]}
        onEnded={(e, why) => seq.ended(1, e, why)}
        blockedReason={cardBlock(1, dynF)}
        inputs={stepInputs}
        params={(v) => testParams(name, k, { volts: v.volts, durationS: v.durationS, direction: 1 })}
        result={(run) => <RunParts run={run} card="charDynF" />}
        done={!!dynF?.ok}
      />
      <TestCard
        cardKey={keys[2]}
        id="charDynR"
        title={`Run 3 of 3: quick step ${down} (dynamic)`}
        summary={model === 'simple' ? 'The same push the other way, so the fit sees both directions.' : 'The same push the other way, so friction and gravity can be told apart.'}
        test="STEP"
        mechanism={name}
        kinetic={k}
        powered
        what={`The ${label}, ${down}, at constant volts for a moment, then it coasts.`}
        howFar={stepHowFar}
        cap={TEST_POWER_CAP}
        onBlocks={p.onBlocks}
        startLabel={runLabels[2]}
        holdStartLabel={`Hold to step ${down}`}
        startRef={cardStarts[2]}
        onEnded={(e, why) => seq.ended(2, e, why)}
        blockedReason={cardBlock(2, dynR)}
        inputs={stepInputs}
        params={(v) => testParams(name, k, { volts: v.volts, durationS: v.durationS, direction: -1 })}
        result={(run) => <RunParts run={run} card="charDynR" />}
        done={!!dynR?.ok}
      />

      {measured && points && (
        <section className="mx-card mx-char-result" aria-labelledby={`${id}-fit`} data-mech-char-result>
          <h3 id={`${id}-fit`} className="mx-card-title">
            Measured values
          </h3>
          {points.x.length >= 5 && (
            <>
              <p className="mx-note">
                <span>
                  {`Each point is one sample: its speed, and the volts that went to speed (less what sped it up${model === 'simple' ? '' : ' and what held it against gravity'}), with both directions on one line. Drag a box over points that look wrong, then press E to exclude them or I to include them again; the values update at once.`}
                </span>
              </p>
              <ScatterFit
                x={points.x}
                y={points.y}
                xLabel={`Speed (${k.units}/s)`}
                yLabel="Volts for speed (V)"
                premark={false}
                onFit={(_f, mask) => {
                  const next = exclusionFromMask(points.ids, mask);
                  setExcluded((cur) => (cur.size === next.size && [...next].every((x) => cur.has(x)) ? cur : next));
                }}
              />
            </>
          )}
          <ul className="mx-verdicts" aria-label="Verdicts" data-mech-char-verdicts>
            {measured.diag.verdicts.map((v) => (
              <Verdict key={v.id} level={v.level}>
                {v.text}
              </Verdict>
            ))}
          </ul>
          <CompareTable m={measured} k={k} hold={hold} />
          <p className="mx-note">
            <span>{STARTING_POINT_NOTE}</span>
          </p>
          {write ? (
            <p className="mx-note">
              <span>
                Use these values sets {listText([...written])} now (the live gains go to the robot); Save writes them into{' '}
                <span className="mono">{mechanismClassName(name)}.java</span>.
              </span>
            </p>
          ) : (
            <p className="mx-note">
              <span>
                {measured.diag.refusal
                  ? 'Fix what the verdicts say, Reset, and run the tests again.'
                  : model === 'simple'
                    ? 'Nothing to use yet: run the tests again over more travel.'
                    : 'Nothing to use yet: run the hold probe, or run the tests again over more travel.'}
              </span>
            </p>
          )}
          <div className="mx-actions">
            <button
              type="button"
              className="btn primary small"
              disabled={!write || inUse}
              onClick={() => write && dispatch({ type: 'setGains', name, at: nowIso(), gains: write })}
              data-mech-char-use
            >
              <Icon name="check" size={14} /> {inUse ? 'In use' : 'Use these values'}
            </button>
            <button type="button" className="btn small" onClick={() => void exportCsv()} data-mech-char-csv>
              <Icon name="download" size={14} /> Export CSV
            </button>
            <button type="button" className="btn small" onClick={() => void exportSysId()} data-mech-char-sysid>
              <Icon name="download" size={14} /> Export for SysId
            </button>
          </div>
        </section>
      )}
      {spinning && <FlywheelIdCard name={name} kinetic={k} onBlocks={p.onBlocks} dispatch={dispatch} blockedReason={p.blockedReason} />}
    </section>
  );
}

/** A finished run's parts: samples recorded per part. */
function RunParts({ run, card }: { run: CardRun; card: CharCardId }) {
  if (!run.columns || run.rows.length < 3) {
    return (
      <p className="mx-note">
        <span>No samples came back. Run it again after Reset.</span>
      </p>
    );
  }
  const parts = CHAR_CARDS.find((c) => c.id === card)?.parts ?? [];
  return (
    <p className="mx-note">
      <span>{`${plural(run.rows.length, 'sample')} recorded for ${listText(parts.map((x) => PART_LABELS[x].toLowerCase()))}. The values are under Measured values.`}</span>
    </p>
  );
}

/** The hold probe against the fit, and the value "Use these values" would write. */
function CompareTable({ m, k, hold }: { m: Measured; k: KineticMechanism; hold: HoldProbeValues | null }) {
  const write = gainsToWrite(m);
  const rows = m.chosen.compare;
  return (
    <div className="mx-table-wrap">
      <table className="mx-table" data-mech-char-table>
        <caption className="mx-table-caption">{hold ? 'Hold probe and fit' : 'Fitted values'}</caption>
        <thead>
          <tr>
            <th scope="col">Gain</th>
            {hold && <th scope="col">Hold probe</th>}
            <th scope="col">Fitted</th>
            {hold && <th scope="col">Difference</th>}
            <th scope="col">New value</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const units = gainUnits(r.gain, k.units, k.type);
            const use = write?.[r.gain];
            return (
              <tr key={r.gain}>
                <th scope="row" className="mono">
                  {gainLabel(r.gain, k.type)}
                </th>
                {hold && <td className="mono">{r.holdProbe == null ? '—' : `${fmt(r.holdProbe)} ${units}`}</td>}
                <td className="mono">{r.fitted == null ? '—' : `${fmt(r.fitted)} ${units}`}</td>
                {hold && <td className="mono">{pctText(r.difference)}</td>}
                <td className="mono">{use === undefined ? 'Not changed' : `${fmt(use as number, 4)} ${units}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
