// The Drive Tuning page's session state (item 7 plan S11a to S11d): the step on screen, how far the student got, the
// per-session acknowledgments, and the work of each step: the Setup (project read, profile, hardware names), the test
// runs and the values accepted from them, what was applied live and written to the code, and the validation runs.
// Kept in memory for this app session (leaving the page and coming back keeps it all); never stored, so a new session
// asks again (DRIVE-TUNING-SPEC §9 "Space").  The rules are in pageState.ts, the models in setupModel.ts, testPlan.ts,
// analyze.ts, applyModel.ts, and confirmModel.ts.
import { create } from 'zustand';
import type { DriveTestKind } from '@shared/protocol';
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

/** The test the safety column's start control runs (set by the Run and Confirm steps). */
export interface ArmedTest {
  spec: TestStartSpec;
  holdToRun: boolean;
  blockedReason: string | null;
  label: string;
  /** The test card's variant ("left"), kept with the run. */
  variant: string;
  /** Extra analysis inputs the card set (the tape-measure distance, typed gains). */
  inputs?: { typedDistanceIn?: number; typedGains?: Record<string, number> };
}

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
  refine: null,
};

export const drivePage = {
  /** Opens a step; returns why it cannot open (and stays put), or null. */
  goTo(step: DriveStepId, testActive: boolean): string | null {
    const s = useDrivePage.getState();
    const reason = stepLockReason(stepFacts(s, testActive), step);
    if (!reason && step !== s.step) useDrivePage.setState({ step, armed: null });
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
