// The gains FEEDBACK sets: their fields on the test's card, and the card of a step done by hand in the library's own
// tuner.
import { useState } from 'react';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { errorText } from '../../lib/text';
import { testSession } from '../../robot/testSession';
import type { GatedStep } from '../../tuning/drive/order';
import { targetsFor, toTestValueTarget, type DriveTarget, type ProfileId } from '../../tuning/drive/targetMap';
import type { TestAnalysis } from './analysisTypes';
import { getProjectValue, targetKey, valueText } from './applyModel';
import { drivePage, useDrivePage } from './pageStore';
import { profileTargets, type DriveSetup } from './setupModel';
import { numOrUndef } from '../../lib/num';

/** The gains FEEDBACK sets: the profile's targets measured by FEEDBACK (unresolved ones too, to show their names). */
export function feedbackTargetsFor(profile: ProfileId, setup: DriveSetup | null, resolved: readonly DriveTarget[]): DriveTarget[] {
  const fromResolved = resolved.filter((t) => t.measuredBy?.includes('FEEDBACK'));
  if (fromResolved.length) return fromResolved;
  const list = profileTargets(profile, setup);
  return list.length ? targetsFor(list, { drive: setup?.drive, localizer: setup?.localizer ?? undefined }).filter((t) => t.measuredBy?.includes('FEEDBACK')) : [];
}

export function initialGains(targets: readonly DriveTarget[], accepted: Record<string, { value: unknown }>, codeValues: Record<string, unknown>, projectJson: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of targets) {
    const key = targetKey(t);
    const v = accepted[key]?.value ?? codeValues[t.id] ?? (t.shape === 'projectJson' ? getProjectValue(projectJson, t.classChain, t.member) : undefined);
    out[key] = typeof v === 'number' ? String(v) : '';
  }
  return out;
}

export function GainInputs({
  targets,
  gains,
  onChange,
  sendLive,
  testActive,
}: {
  targets: readonly DriveTarget[];
  gains: Record<string, string>;
  onChange(g: Record<string, string>): void;
  sendLive?: boolean;
  testActive: boolean;
}) {
  const [sending, setSending] = useState(false);
  const send = async () => {
    setSending(true);
    let n = 0;
    try {
      for (const t of targets) {
        const v = numOrUndef(gains[targetKey(t)] ?? '');
        const target = toTestValueTarget(t);
        if (v === undefined || !target) continue;
        await testSession.apply(target, v, 'drive');
        n++;
      }
      notify(n ? `Sent ${n === 1 ? 'one gain' : `${n} gains`} to the robot.` : 'No gain here can change on the running robot.', n ? 'ok' : 'info', { timeoutMs: 2500 });
    } catch (e) {
      notify(`The robot refused a gain: ${errorText(e)}`, 'err');
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="dt-gains">
      <div className="dt-form-grid">
        {targets.map((t) => {
          const key = targetKey(t);
          return (
            <label key={t.id} className="dt-field">
              <span>
                {t.label ?? t.member} {t.units ? <span className="dt-units">({t.units})</span> : null}
              </span>
              <input className="input small" inputMode="decimal" value={gains[key] ?? ''} onChange={(e) => onChange({ ...gains, [key]: e.target.value })} />
            </label>
          );
        })}
      </div>
      {sendLive && (
        <button type="button" className="btn small" disabled={sending || testActive} onClick={() => void send()}>
          <LineIcon className="dt-ic" d={LINE_ICONS.upload} size={14} />
          {sending ? 'Sending…' : 'Send these gains to the robot'}
        </button>
      )}
    </div>
  );
}

export function ManualFeedbackCard({ step, targets, testActive }: { step: GatedStep; targets: DriveTarget[]; testActive: boolean }) {
  const state = useDrivePage((s) => s);
  const [gains, setGains] = useState<Record<string, string>>(() => initialGains(targets, state.acceptedValues, state.codeValues, null));
  const typed = targets
    .map((t) => ({ t, v: numOrUndef(gains[targetKey(t)] ?? '') }))
    .filter((x): x is { t: DriveTarget; v: number } => x.v !== undefined);
  const accept = () => {
    const a: TestAnalysis = {
      test: 'FEEDBACK',
      ok: true,
      reason: null,
      values: typed.map(({ t, v }) => ({ key: targetKey(t), label: t.label ?? t.member, value: v, units: t.units, estimator: "Typed from Road Runner's ManualFeedbackTuner" })),
      produces: ['feedback'],
      notes: [],
      warnings: [],
      canon: {},
    };
    drivePage.accept(a, 'default', [], testActive, true);
    notify(`Accepted ${typed.length === 1 ? 'one gain' : `${typed.length} gains`}.`, 'ok', { timeoutMs: 2500 });
  };
  return (
    <div className="dt-manual" data-manual-feedback>
      <p className="dt-small-note">{step.message}</p>
      {targets.length ? (
        <>
          <div className="table-box dt-table-box">
            <table className="table dt-table">
              <thead>
                <tr>
                  <th scope="col">Gain</th>
                  <th scope="col">In your code</th>
                  <th scope="col">Where</th>
                </tr>
              </thead>
              <tbody>
                {targets.map((t) => (
                  <tr key={t.id}>
                    <td>{t.label ?? t.member}</td>
                    <td className="mono">{valueText(state.codeValues[t.id])}</td>
                    <td className="dt-where">{state.codeWhere[t.id] ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <GainInputs targets={targets} gains={gains} onChange={setGains} testActive={testActive} />
          <button type="button" className="btn small primary" disabled={!typed.length || testActive} onClick={accept}>
            <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
            Accept the typed gains
          </button>
        </>
      ) : (
        <p className="dt-small-note">This drive has no feedback gains Kinetic knows.</p>
      )}
    </div>
  );
}
