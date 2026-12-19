// Keeps every drive test the page started (item 7 plan S11c): when a test the safety column started ends (done,
// stopped, or faulted), its testResult values and sample rows are kept with the card's variant and params, and kept up
// to date while late sample chunks or the result arrive.  A validation run (VALIDATE) also adds its tracking errors to
// the Confirm step.  Mounted once by the page, so runs started from any step are kept.
// The robot's review (SOLO-TESTING-SPEC §5 Phase C; testResult values.review, never for a held run): "discard" drops the
// run (and its validation) with an Undo toast; "keep" lets the result be accepted as today and, once the test is done,
// makes the next ready test the selected test and the gamepad chord target; "again" changes nothing (the same test
// stays the chord target, and nothing is dropped).  No review: the result stands.
import { useEffect } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import { notify } from '../../components/toast';
import { testSession } from '../../robot/testSession';
import type { TestSessionState } from '../../robot/testSessionCore';
import { gateSteps } from '../../tuning/drive/order';
import { DISCARDED_TEXT, reviewOf } from '../../tuning/soloRun';
import type { TestRun } from './analyze';
import { validationMetrics } from './confirmModel';
import { drivePage, useDrivePage, type ArmedTest } from './pageStore';
import { orderContextFor } from './setupModel';

interface Current {
  startedAt: number;
  armed: ArmedTest;
  runId: number | null;
  version: number;
  result: unknown;
  validationAdded: boolean;
  /** The robot's review was handled (discard, or keep's advance armed). */
  reviewed: boolean;
}

const TERMINAL = new Set(['done', 'stopped', 'fault']);
/** A keep advances the selection only while its result is this fresh (it waits for the automatic accept). */
export const KEEP_ADVANCE_MS = 10000;

/** The next ready (or by-hand) test after `test` in the page's order, or null. */
function nextTestAfter(test: DriveTestKind): DriveTestKind | null {
  const s = useDrivePage.getState();
  const steps = gateSteps({ ...orderContextFor(s.profile, s.setup), results: s.resultKeys, done: s.doneTests, values: s.codeValues });
  const at = steps.findIndex((st) => st.test === test);
  return steps.slice(at + 1).find((st) => st.state === 'ready' || st.state === 'manual')?.test ?? null;
}

/**
 * A keep from the gamepad: once the page has decided the run's automatic accept and the test is done, the next ready test
 * becomes the selected test and the chord target, so LB and RB start it from the robot.  Gives up after KEEP_ADVANCE_MS
 * (a flagged result waits for the laptop), when the accept left the test not done, or when the person picks another test
 * first.
 */
function armKeepAdvance(runId: number, test: DriveTestKind): void {
  const picked = useDrivePage.getState().selectedTest;
  let off = () => {};
  const check = (s: ReturnType<typeof useDrivePage.getState>) => {
    if (s.selectedTest !== picked) return off();
    if (!s.autoHandled.includes(runId)) return;
    off();
    if (s.doneTests.includes(test)) advance(test);
  };
  const timer = setTimeout(() => off(), KEEP_ADVANCE_MS);
  const unsub = useDrivePage.subscribe(check);
  off = () => {
    clearTimeout(timer);
    unsub();
  };
  check(useDrivePage.getState());
}

function advance(test: DriveTestKind): void {
  const next = nextTestAfter(test);
  if (next && useDrivePage.getState().step === 'run') useDrivePage.setState({ selectedTest: next, chordKey: next });
}

export function useRunRecorder(): void {
  useEffect(() => {
    let cur: Current | null = null;
    const onState = (st: TestSessionState) => {
      if (st.target?.kind !== 'drive' || st.startedAt == null) return;
      if (!cur || cur.startedAt !== st.startedAt) {
        const armed = useDrivePage.getState().armed;
        cur = armed && armed.spec.test === st.test ? { startedAt: st.startedAt, armed, runId: null, version: -1, result: null, validationAdded: false, reviewed: false } : null;
        if (!cur) return;
      }
      if (!TERMINAL.has(st.phase)) return;
      if (cur.runId != null && cur.version === st.samplesVersion && cur.result === st.result) return;
      cur.version = st.samplesVersion;
      cur.result = st.result;
      const samples = testSession.getSamples();
      const test = cur.armed.spec.test as DriveTestKind;
      const run: TestRun = {
        test,
        ok: st.result?.ok ?? false,
        message: st.result?.message ?? st.stopReason ?? st.message,
        values: (st.result?.values as Record<string, unknown> | undefined) ?? {},
        columns: samples.columns,
        rows: samples.rows,
      };
      const review = st.soloAttend !== 'hold' ? reviewOf(run.values) : null;
      if (review === 'discard') {
        if (cur.reviewed) return;
        cur.reviewed = true;
        const record = { test, variant: cur.armed.variant, run, params: cur.armed.spec.params as Record<string, unknown>, stopReason: st.stopReason, inputs: cur.armed.inputs };
        const id = cur.runId ?? drivePage.addRun(record).id;
        cur.runId = id;
        const dropped = drivePage.discardRun(id, null);
        if (dropped) notify(DISCARDED_TEXT, 'info', { action: { label: 'Undo', onClick: () => drivePage.restoreRun(dropped) } });
        return;
      }
      if (cur.runId == null) {
        cur.runId = drivePage.addRun({ test, variant: cur.armed.variant, run, params: cur.armed.spec.params as Record<string, unknown>, stopReason: st.stopReason, inputs: cur.armed.inputs }).id;
      } else {
        drivePage.updateRun(cur.runId, run);
      }
      if (review === 'keep' && !cur.reviewed && test !== 'VALIDATE') {
        cur.reviewed = true;
        armKeepAdvance(cur.runId, test);
      }
      if (test === 'VALIDATE' && !cur.validationAdded) {
        const m = validationMetrics(run.values);
        if (m) {
          cur.validationAdded = true;
          drivePage.addValidation({ run: m.run, time: Date.now(), metrics: m });
          const s = useDrivePage.getState();
          if (s.applied && !s.validated) drivePage.update({ validated: true }, false);
        }
      }
    };
    onState(testSession.getState());
    return testSession.subscribe(onState);
  }, []);
}
