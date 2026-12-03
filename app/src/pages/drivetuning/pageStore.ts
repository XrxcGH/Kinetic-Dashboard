// The Drive Tuning page's session state (item 7 plan S11a): the step on screen, how far the student got, and the
// per-session acknowledgments.  Kept in memory for this app session (leaving the page and coming back keeps the step and
// the Space cards already acknowledged); never stored, so a new session asks again (DRIVE-TUNING-SPEC §9 "Space").
// The Setup, Run tests, Apply, and Confirm parts (S11b to S11d) set the facts; the rules are in pageState.ts.
import { create } from 'zustand';
import type { ProfileId } from '../../tuning/drive/targetMap';
import { ackSpace, NO_ACKS, settleStep, stepLockReason, type DriveAcks, type DriveStepFacts, type DriveStepId } from './pageState';

export interface DrivePageState {
  step: DriveStepId;
  /** The profile chosen in Setup (detected or picked); null before Setup reads the project. */
  profile: ProfileId | null;
  setupDone: boolean;
  accepted: number;
  applied: boolean;
  validated: boolean;
  acks: DriveAcks;
}

const initial: DrivePageState = {
  step: 'setup',
  profile: null,
  setupDone: false,
  accepted: 0,
  applied: false,
  validated: false,
  acks: NO_ACKS,
};

export const useDrivePage = create<DrivePageState>(() => initial);

/** The step facts for pageState.ts from the page state and whether a test runs. */
export function stepFacts(s: DrivePageState, testActive: boolean): DriveStepFacts {
  return { current: s.step, setupDone: s.setupDone, accepted: s.accepted, applied: s.applied, validated: s.validated, testActive };
}

export const drivePage = {
  /** Opens a step; returns why it cannot open (and stays put), or null. */
  goTo(step: DriveStepId, testActive: boolean): string | null {
    const s = useDrivePage.getState();
    const reason = stepLockReason(stepFacts(s, testActive), step);
    if (!reason) useDrivePage.setState({ step });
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
};
