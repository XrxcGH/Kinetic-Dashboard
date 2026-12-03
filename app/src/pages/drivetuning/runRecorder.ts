// Keeps every drive test the page started (item 7 plan S11c): when a test the safety column started ends (done,
// stopped, or faulted), its testResult values and sample rows are kept with the card's variant and params, and kept up
// to date while late sample chunks or the result arrive.  A validation run (VALIDATE) also adds its tracking errors to
// the Confirm step.  Mounted once by the page, so runs started from any step are kept.
import { useEffect } from 'react';
import type { DriveTestKind } from '@shared/protocol';
import { testSession } from '../../robot/testSession';
import type { TestSessionState } from '../../robot/testSessionCore';
import type { TestRun } from './analyze';
import { validationMetrics } from './confirmModel';
import { drivePage, useDrivePage, type ArmedTest } from './pageStore';

interface Current {
  startedAt: number;
  armed: ArmedTest;
  runId: number | null;
  version: number;
  result: unknown;
  validationAdded: boolean;
}

const TERMINAL = new Set(['done', 'stopped', 'fault']);

export function useRunRecorder(): void {
  useEffect(() => {
    let cur: Current | null = null;
    const onState = (st: TestSessionState) => {
      if (st.target?.kind !== 'drive' || st.startedAt == null) return;
      if (!cur || cur.startedAt !== st.startedAt) {
        const armed = useDrivePage.getState().armed;
        cur = armed && armed.spec.test === st.test ? { startedAt: st.startedAt, armed, runId: null, version: -1, result: null, validationAdded: false } : null;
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
      if (cur.runId == null) {
        cur.runId = drivePage.addRun({ test, variant: cur.armed.variant, run, params: cur.armed.spec.params as Record<string, unknown>, stopReason: st.stopReason, inputs: cur.armed.inputs }).id;
      } else {
        drivePage.updateRun(cur.runId, run);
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
