// The Drive Tuning page's session state (item 7 plan S11a to S11d): the step on screen, how far the student got, the
// per-session acknowledgments, and the work of each step: the Setup (project read, profile, hardware names), the test
// runs and the values accepted from them, what was applied live and written to the code, and the validation runs.
// Kept in memory for this app session (leaving the page and coming back keeps it all); never stored, so a new session
// asks again (DRIVE-TUNING-SPEC §9 "Space").  The rules are in pageState.ts, the models in setupModel.ts, testPlan.ts,
// analyze.ts, applyModel.ts, and confirmModel.ts.
import { create } from 'zustand';
import type { DriveLocalizerKind, DriveTestKind } from '@shared/protocol';
import type { TemplateProject } from '../../lib/templateProject';
import type { SetupValue } from '../../lib/templateSetup';
import type { DetectResult } from '../../tuning/drive/detect';
import type { ProfileId } from '../../tuning/drive/targetMap';
import type { ResultKey } from '../../tuning/drive/order';
import type { TestStartSpec } from '../../robot/testSessionCore';
import type { TestAnalysis, TestRun } from './analyze';
import type { DriveSetup } from './setupModel';
import type { ValidationRecord } from './confirmModel';
import { ackSpace, NO_ACKS, settleStep, stepLockReason, type DriveAcks, type DriveStepFacts, type DriveStepId } from './pageState';

/** What Setup read from the project folder. */
export interface ProjectRead {
  dir: string;
  detect: DetectResult;
  /** kinetic.project.json, parsed, and the folder it is in (assets/kinetic, or the project root). */
  projectJson: Record<string, unknown> | null;
  projectJsonFolder: string | null;
  /** Java files read. */
  sourceCount: number;
  time: number;
  /** The Kinetic starter template's map (lib/templateProject.ts), when the project has one. */
  template?: TemplateProject | null;
  /** The localizer the template's code picks (RobotConstants.Localizer.TYPE in the template), when it can be read. */
  templateLocalizer?: DriveLocalizerKind | null;
  /** What the template's code holds for its selectors, derivable ticks, and drive geometry (lib/templateSetup.ts). */
  templateValues?: Record<string, SetupValue>;
}

/** One finished (or stopped) test run, kept with its samples. */
export interface RunRecord {
  id: number;
  test: DriveTestKind;
  variant: string;
  time: number;
  run: TestRun;
  params: Record<string, unknown>;
  stopReason: string | null;
  /** The card's analysis inputs when it started (the tape-measure distance, typed gains). */
  inputs?: { typedDistanceIn?: number; typedGains?: Record<string, number> };
}

/** One value the student accepted. */
export interface AcceptedValue {
  key: string;
  label: string;
  value: number | string | boolean;
  units: string;
  test: DriveTestKind;
  variant: string;
  estimator: string;
  r2?: number;
  time: number;
  /** Typed by the student (rr1 FEEDBACK, Kinetic gains), not measured. */
  typed?: boolean;
  /** Where the value came from when it is not a test run ("Setup" for Pedro 2.x's typed robot mass); shown in Apply. */
  source?: string;
}

/** What happened to one target in Apply. */
export interface TargetLog {
  /** The value on the robot before Kinetic's first apply (for Revert), when read. */
  liveBefore?: unknown;
  /** The value Kinetic last applied live, and what the robot read back. */
  liveApplied?: unknown;
  readBack?: unknown;
  liveTime?: number;
  /** The value in the code before Kinetic's first write (for Revert). */
  codeBefore?: number | string | boolean;
  /** The value Kinetic last wrote to the code. */
  lastWritten?: number | string | boolean;
  writtenTime?: number;
  /** Where the code edit went (file and line) and the backup. */
  where?: string;
  backup?: string;
}

/**
 * The test the Run or Confirm card shows (set by those steps; the card starts it from its own TestControls).  The run
 * recorder reads it to keep the card's variant and analysis inputs with each run.
 */
export interface ArmedTest {
  spec: TestStartSpec;
  /** The test is powered (a latched or hold-to-run run, not one moved by hand). */
  holdToRun: boolean;
  blockedReason: string | null;
  label: string;
  /** The test card's variant ("left"), kept with the run. */
  variant: string;
  /** Extra analysis inputs the card set (the tape-measure distance, typed gains). */
  inputs?: { typedDistanceIn?: number; typedGains?: Record<string, number> };
}

/** The accept state an automatic accept replaced (its Undo puts it back). */
export type AcceptSnapshot = Pick<DrivePageState, 'acceptedValues' | 'accepted' | 'canon' | 'acceptedVariants' | 'resultKeys' | 'doneTests'>;

export interface DrivePageState {
  step: DriveStepId;
  /** The profile chosen in Setup (detected or picked); null before Setup reads the project. */
  profile: ProfileId | null;
  setupDone: boolean;
  /** How many values were accepted (acceptedValues). */
  accepted: number;
  applied: boolean;
  validated: boolean;
  acks: DriveAcks;

  // Setup
  project: ProjectRead | null;
  setup: DriveSetup | null;
  /** The student checked the safety card. */
  safetyChecked: boolean;
  /** Current values by target id: from the code preview or kinetic.project.json (Setup), updated on writes. */
  codeValues: Record<string, unknown>;
  /** File and line of each target in the code (Setup's source summary). */
  codeWhere: Record<string, string>;

  // Run tests
  selectedTest: DriveTestKind | null;
  runs: RunRecord[];
  acceptedValues: Record<string, AcceptedValue>;
  resultKeys: ResultKey[];
  doneTests: DriveTestKind[];
  /** Variants accepted per test (DECEL forward and left). */
  acceptedVariants: Record<string, string[]>;
  /** Inch and volt values later tests reuse (analyze.ts TestAnalysis.canon). */
  canon: Record<string, number>;
  armed: ArmedTest | null;
  /**
   * The gamepad chord target (SOLO-TESTING-SPEC §2.7): the test (or `VALIDATE:<run>`) the person last picked or started
   * at the laptop.  "Next" and step changes clear it, so a chord never starts a test the laptop only moved to.
   */
  chordKey: string | null;
  /** Run ids whose automatic accept was decided (accepted or not), so a result shown again is never accepted by itself. */
  autoHandled: number[];
  /** Per run id: what its automatic accept replaced, for Undo. */
  autoUndo: Record<number, AcceptSnapshot>;
  /**
   * The FEEDBACK refine the student started (item 10 S47; tuning/drive/feedbackSearch.ts): it starts from the best
   * trial up to run `startAfterId`; the gain history itself is the FEEDBACK runs above.  Null: not refining.
   */
  refine: { startAfterId: number } | null;

  // Apply and Confirm
  targetLog: Record<string, TargetLog>;
  /** ms of the latest live apply or code write (validation runs before it are "before"). */
  applyTime: number | null;
  deployed: boolean;
  validations: ValidationRecord[];
}

const initial: DrivePageState = {
  step: 'setup',
  profile: null,
  setupDone: false,
  accepted: 0,
  applied: false,
  validated: false,
  acks: NO_ACKS,
  project: null,
  setup: null,
  safetyChecked: false,
  codeValues: {},
  codeWhere: {},
  selectedTest: null,
  runs: [],
  acceptedValues: {},
  resultKeys: [],
  doneTests: [],
  acceptedVariants: {},
  canon: {},
  armed: null,
  chordKey: null,
  autoHandled: [],
  autoUndo: {},
  refine: null,
  targetLog: {},
  applyTime: null,
  deployed: false,
  validations: [],
};

export const useDrivePage = create<DrivePageState>(() => initial);

/** The step facts for pageState.ts from the page state and whether a test runs. */
export function stepFacts(s: DrivePageState, testActive: boolean): DriveStepFacts {
  return { current: s.step, setupDone: s.setupDone, accepted: s.accepted, applied: s.applied, validated: s.validated, testActive };
}

let nextRunId = 1;

/** What a profile change clears: the results and the apply log belong to the old profile (the runs stay for CSV). */
const PROFILE_WORK: Partial<DrivePageState> = {
  setupDone: false,
  accepted: 0,
  applied: false,
  validated: false,
  acceptedValues: {},
  resultKeys: [],
  doneTests: [],
  acceptedVariants: {},
  canon: {},
  targetLog: {},
  applyTime: null,
  deployed: false,
  selectedTest: null,
  armed: null,
  chordKey: null,
  autoUndo: {},
  refine: null,
};

export const drivePage = {
  /** Opens a step; returns why it cannot open (and stays put), or null. */
  goTo(step: DriveStepId, testActive: boolean): string | null {
    const s = useDrivePage.getState();
    const reason = stepLockReason(stepFacts(s, testActive), step);
    if (!reason && step !== s.step) useDrivePage.setState({ step, armed: null, chordKey: null });
    return reason;
  },
  /** Sets progress facts, then moves back to a step that can still open (for example after a profile change). */
  update(patch: Partial<Omit<DrivePageState, 'step' | 'acks'>>, testActive: boolean): void {
    const next = { ...useDrivePage.getState(), ...patch };
    useDrivePage.setState({ ...patch, step: settleStep(stepFacts(next, testActive)) });
  },
  acknowledgeSpace(test: string): void {
    const s = useDrivePage.getState();
    if (s.profile) useDrivePage.setState({ acks: ackSpace(s.acks, s.profile, test) });
  },
  confirmFullPower(): void {
    useDrivePage.setState((s) => ({ acks: { ...s.acks, fullPower: true } }));
  },
  /** Back to the start (for example a different project folder); the acknowledgments stay for the session. */
  reset(): void {
    useDrivePage.setState((s) => ({ ...initial, acks: s.acks }));
  },
  /** A different profile: the old profile's results and apply log go, and Setup must be finished again. */
  chooseProfile(profile: ProfileId, testActive: boolean): void {
    if (useDrivePage.getState().profile === profile) return;
    drivePage.update({ ...PROFILE_WORK, profile }, testActive);
  },
  /** The start control's test (null: STOP and the status line only).  Same content: no store change. */
  setArmed(armed: ArmedTest | null): void {
    const cur = useDrivePage.getState().armed;
    if (cur === armed) return;
    if (
      cur &&
      armed &&
      cur.holdToRun === armed.holdToRun &&
      cur.blockedReason === armed.blockedReason &&
      cur.label === armed.label &&
      cur.variant === armed.variant &&
      JSON.stringify(cur.inputs) === JSON.stringify(armed.inputs) &&
      JSON.stringify(cur.spec) === JSON.stringify(armed.spec)
    )
      return;
    useDrivePage.setState({ armed });
  },
  /** Keeps a finished run; returns its record. */
  addRun(r: Omit<RunRecord, 'id' | 'time'>): RunRecord {
    const rec: RunRecord = { ...r, id: nextRunId++, time: Date.now() };
    useDrivePage.setState((s) => ({ runs: [...s.runs, rec].slice(-60) }));
    return rec;
  },
  /** Replaces a kept run's data (samples that arrived after the result). */
  updateRun(id: number, run: TestRun): void {
    useDrivePage.setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, run } : r)) }));
  },
  /**
   * Drops a run the person discarded on the gamepad (SOLO-TESTING-SPEC §5 Phase C review), and its validation record
   * when it added one; it is marked decided, so it is never accepted by itself.  Returns what was dropped, for Undo.
   */
  discardRun(id: number, validation: ValidationRecord | null): { run: RunRecord; validation: ValidationRecord | null } | null {
    const s = useDrivePage.getState();
    const run = s.runs.find((r) => r.id === id);
    if (!run) return null;
    const v = validation && s.validations.includes(validation) ? validation : null;
    useDrivePage.setState({
      runs: s.runs.filter((r) => r.id !== id),
      validations: v ? s.validations.filter((x) => x !== v) : s.validations,
      autoHandled: s.autoHandled.includes(id) ? s.autoHandled : [...s.autoHandled, id].slice(-200),
    });
    return { run, validation: v };
  },
  /** Undo of discardRun: the run (in id order) and its validation record come back, still never accepted by itself. */
  restoreRun(d: { run: RunRecord; validation: ValidationRecord | null }): void {
    useDrivePage.setState((s) => ({
      runs: s.runs.some((r) => r.id === d.run.id) ? s.runs : [...s.runs, d.run].sort((a, b) => a.id - b.id).slice(-60),
      validations: d.validation && !s.validations.includes(d.validation) ? [...s.validations, d.validation].slice(-40) : s.validations,
    }));
  },
  /**
   * Accepts a run's values: they replace earlier ones with the same key, the canonical values merge, and the results
   * count once every required variant was accepted (testPlan.ts requiredVariants).
   */
  accept(a: TestAnalysis, variant: string, required: readonly string[], testActive: boolean, typed = false): void {
    const s = useDrivePage.getState();
    const time = Date.now();
    const acceptedValues = { ...s.acceptedValues };
    for (const v of a.values) {
      acceptedValues[v.key] = { key: v.key, label: v.label, value: v.value, units: v.units, test: a.test, variant, estimator: v.estimator, r2: v.r2, time, typed };
    }
    const variants = [...new Set([...(s.acceptedVariants[a.test] ?? []), variant])];
    const complete = required.every((r) => variants.includes(r));
    const resultKeys = complete ? [...new Set([...s.resultKeys, ...a.produces])] : s.resultKeys;
    const doneTests = complete && !s.doneTests.includes(a.test) ? [...s.doneTests, a.test] : s.doneTests;
    drivePage.update(
      {
        acceptedValues,
        accepted: Object.keys(acceptedValues).length,
        canon: { ...s.canon, ...a.canon },
        acceptedVariants: { ...s.acceptedVariants, [a.test]: variants },
        resultKeys,
        doneTests,
      },
      testActive,
    );
  },
  /**
   * Values typed outside a test (Pedro 2.x's robot mass on Setup): they join the accepted values for Apply, but mark no
   * test done and give no order.ts result.
   */
  acceptTyped(values: readonly Omit<AcceptedValue, 'time' | 'typed'>[], testActive: boolean): void {
    const s = useDrivePage.getState();
    const time = Date.now();
    const acceptedValues = { ...s.acceptedValues };
    for (const v of values) acceptedValues[v.key] = { ...v, time, typed: true };
    drivePage.update({ acceptedValues, accepted: Object.keys(acceptedValues).length }, testActive);
  },
  /** Drops one accepted value (a typed value the student cleared). */
  dropAccepted(key: string, testActive: boolean): void {
    const s = useDrivePage.getState();
    if (!s.acceptedValues[key]) return;
    const acceptedValues = { ...s.acceptedValues };
    delete acceptedValues[key];
    drivePage.update({ acceptedValues, accepted: Object.keys(acceptedValues).length }, testActive);
  },
  /**
   * Accepts a powered run's values by itself (D4), keeping what they replaced for Undo.  Decided once per run: a run whose
   * automatic accept was already decided is left alone.  Returns whether it accepted.
   */
  autoAccept(runId: number, a: TestAnalysis, variant: string, required: readonly string[], testActive: boolean): boolean {
    const s = useDrivePage.getState();
    if (s.autoHandled.includes(runId)) return false;
    const before: AcceptSnapshot = {
      acceptedValues: s.acceptedValues,
      accepted: s.accepted,
      canon: s.canon,
      acceptedVariants: s.acceptedVariants,
      resultKeys: s.resultKeys,
      doneTests: s.doneTests,
    };
    useDrivePage.setState({ autoHandled: [...s.autoHandled, runId].slice(-200), autoUndo: { ...s.autoUndo, [runId]: before } });
    drivePage.accept(a, variant, required, testActive);
    return true;
  },
  /** Marks a run's automatic accept as decided without accepting (a flagged or hand result). */
  autoSkip(runId: number): void {
    const s = useDrivePage.getState();
    if (!s.autoHandled.includes(runId)) useDrivePage.setState({ autoHandled: [...s.autoHandled, runId].slice(-200) });
  },
  /**
   * Undo of an automatic accept: only what that accept changed goes back (its values, canonical values, variant, and the
   * results it completed); anything accepted since from other tests stays.
   */
  undoAutoAccept(runId: number, a: TestAnalysis, testActive: boolean): boolean {
    const s = useDrivePage.getState();
    const before = s.autoUndo[runId];
    if (!before) return false;
    const autoUndo = { ...s.autoUndo };
    delete autoUndo[runId];
    const acceptedValues = { ...s.acceptedValues };
    for (const v of a.values) {
      if (before.acceptedValues[v.key]) acceptedValues[v.key] = before.acceptedValues[v.key];
      else delete acceptedValues[v.key];
    }
    const canon = { ...s.canon };
    for (const k of Object.keys(a.canon)) {
      if (k in before.canon) canon[k] = before.canon[k];
      else delete canon[k];
    }
    const acceptedVariants = { ...s.acceptedVariants };
    if (before.acceptedVariants[a.test]) acceptedVariants[a.test] = before.acceptedVariants[a.test];
    else delete acceptedVariants[a.test];
    const added = new Set(a.produces.filter((k) => !before.resultKeys.includes(k)));
    const resultKeys = s.resultKeys.filter((k) => !added.has(k));
    const doneTests = before.doneTests.includes(a.test) ? s.doneTests : s.doneTests.filter((t) => t !== a.test);
    useDrivePage.setState({ autoUndo });
    drivePage.update({ acceptedValues, accepted: Object.keys(acceptedValues).length, canon, acceptedVariants, resultKeys, doneTests }, testActive);
    return true;
  },
  /** Records an apply, read, or write for one target; the first value seen before Kinetic changed it stays (Revert). */
  logTarget(id: string, patch: Partial<TargetLog>): void {
    useDrivePage.setState((s) => {
      const prev = s.targetLog[id] ?? {};
      const next: TargetLog = { ...prev, ...patch };
      if (prev.liveBefore !== undefined) next.liveBefore = prev.liveBefore;
      if (prev.codeBefore !== undefined) next.codeBefore = prev.codeBefore;
      return { targetLog: { ...s.targetLog, [id]: next } };
    });
  },
  /** Starts the FEEDBACK refine from the trials up to run `startAfterId` (never on by default). */
  startRefine(startAfterId: number): void {
    useDrivePage.setState({ refine: { startAfterId } });
  },
  stopRefine(): void {
    useDrivePage.setState({ refine: null });
  },
  addValidation(rec: ValidationRecord): void {
    useDrivePage.setState((s) => ({ validations: [...s.validations, rec].slice(-40) }));
  },
};
