// The results of a Pedro procedure, mapped onto the profile's targets and accepted into the same Apply step as Kinetic's
// own tests.  Pedro's generated code is shown read-only and never pasted; unknown keys are shown raw with "Bind to a
// field".
import { useId, useState } from 'react';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { notify } from '../../components/toast';
import { mapPedroResults, type PedroSession } from '../../tuning/drive/pedroAutoTune';
import { bridgeAlphaText, resolveFollowerConstants } from '../../tuning/drive/estimators';
import { useTeamTuner } from './teamTuner';
import { valueText } from './applyModel';
import { useTargets } from './driveData';
import { drivePage, useDrivePage } from './pageStore';
import { bridgeAnalyses, bridgeBindable, type BridgeResultRow, bridgeResultRows } from './bridgeModel';
import { bridge, useBridge } from './bridgeStore';

const ROW_WORDS: Record<BridgeResultRow['kind'], { icon: string; text: string }> = {
  apply: { icon: LINE_ICONS.check, text: 'Ready to apply' },
  bound: { icon: LINE_ICONS.check, text: 'Bound, ready to apply' },
  noTarget: { icon: LINE_ICONS.info, text: 'Not used by this drive and localizer' },
  invalid: { icon: LINE_ICONS.warn, text: 'Never written' },
  info: { icon: LINE_ICONS.info, text: 'Shown only' },
  unknown: { icon: LINE_ICONS.pencil, text: 'Bind to a field' },
};

export function ResultsCard({ session, testActive }: { session: PedroSession; testActive: boolean }) {
  const targets = useTargets();
  const bindings = useBridge((s) => s.bindings);
  const accepted = useBridge((s) => s.accepted);
  const setup = useDrivePage((p) => p.setup);
  const [note, setNote] = useState<string | null>(null);
  const id = useId();
  const map = mapPedroResults(session.procedure, session.results ?? {});
  const rows = bridgeResultRows(map, targets, bindings);
  const procedure = map.procedure?.pedroName ?? session.procedure ?? 'Pedro AutoTune';
  const analyses = bridgeAnalyses(rows, procedure, { drive: setup?.drive ?? 'mecanum', localizer: setup?.localizer ?? null, usesImu: setup?.usesImu });
  const count = analyses.reduce((n, a) => n + a.values.length, 0);
  const bindable = bridgeBindable(targets);
  // One read-only line with the heading α the team's tuner copy uses, and ζ in words
  const tuner = useTeamTuner();
  const alphaLine = map.procedure?.kind === 'foresight' && 'heading kP' in (session.results ?? {}) ? bridgeAlphaText(resolveFollowerConstants(tuner)) : null;

  const acceptAll = () => {
    for (const a of analyses) drivePage.accept(a, 'default', [], testActive);
    useBridge.setState({ accepted: true });
    notify(count === 1 ? 'Accepted one value from Pedro AutoTune.' : `Accepted ${count} values from Pedro AutoTune.`, 'ok', { timeoutMs: 2500 });
  };
  const openApply = () => {
    const reason = drivePage.goTo('apply', testActive);
    setNote(reason);
    if (!reason) bridge.setOpen(false);
  };

  return (
    <section className="dt-result dt-bridge-results" aria-labelledby={`${id}-t`} data-bridge-card="complete">
      <header className="dt-result-head">
        <LineIcon className="dt-ic" d={LINE_ICONS.check} size={16} />
        <h3 id={`${id}-t`} className="dt-result-title">
          Results from {procedure}
        </h3>
      </header>
      {rows.length === 0 ? (
        <p className="dt-small-note">Pedro returned no results.</p>
      ) : (
        <div className="table-box dt-table-box">
          <table className="table dt-table dt-table-stack">
            <thead>
              <tr>
                <th scope="col">Pedro result</th>
                <th scope="col">Value</th>
                <th scope="col">Field</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const words = ROW_WORDS[r.kind];
                return (
                  <tr key={r.key} data-bridge-row={r.kind}>
                    <td>
                      <span className="dt-value-label dt-bridge-key mono">{r.key}</span>
                    </td>
                    <td className="mono" data-label="Value">
                      {r.value !== undefined ? valueText(r.value) : r.raw || '—'}
                      {r.value !== undefined && r.target?.units ? <span className="dt-units"> {r.target.units}</span> : null}
                    </td>
                    <td data-label="Field">
                      {r.kind === 'unknown' || r.kind === 'bound' || (r.kind === 'invalid' && bindings[r.key]) ? (
                        <select
                          className="select small"
                          value={bindings[r.key] ?? ''}
                          aria-label={`Bind ${r.key} to a field`}
                          disabled={accepted}
                          onChange={(e) => useBridge.setState((s) => ({ bindings: { ...s.bindings, [r.key]: e.target.value } }))}
                          data-bridge-bind
                        >
                          <option value="">Bind to a field</option>
                          {bindable.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label ?? t.member}
                              {t.units ? ` (${t.units})` : ''}
                            </option>
                          ))}
                        </select>
                      ) : r.target ? (
                        <span className="dt-value-label">{r.target.label ?? r.target.member}</span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td data-label="Status">
                      <span className="dt-inline-note">
                        <LineIcon className="dt-ic" d={words.icon} size={14} />
                        {r.reason ? (/never written/i.test(r.reason) ? r.reason : `${words.text}. ${r.reason}`) : words.text}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {alphaLine && (
        <p className="dt-small-note" data-bridge-alpha>
          {alphaLine}
        </p>
      )}
      <div className="dt-actions">
        <button type="button" className="btn small primary" onClick={acceptAll} disabled={!count || accepted || testActive} data-bridge-accept>
          <LineIcon className="dt-ic" d={LINE_ICONS.check} size={14} />
          {accepted ? 'Accepted' : count ? `Accept ${count === 1 ? 'one value' : `all ${count} values`}` : 'Nothing to accept'}
        </button>
        {accepted && (
          <button type="button" className="btn small" onClick={openApply} data-bridge-apply>
            <LineIcon className="dt-ic" d={LINE_ICONS.chevron} size={14} />
            Next: Apply
          </button>
        )}
        {note && (
          <span className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            {note}
          </span>
        )}
      </div>
      {session.resultCode && (
        <section className="dt-bridge-code" aria-labelledby={`${id}-c`} data-bridge-code>
          <h4 id={`${id}-c`} className="dt-sub-title">
            Pedro’s generated code, for reference
          </h4>
          <p className="dt-small-note">Kinetic never pastes this code. Apply writes each value through its own writer, with a diff and a backup.</p>
          <pre className="mono" tabIndex={0} aria-label="Pedro’s generated code, read only">
            {session.resultCode}
          </pre>
        </section>
      )}
    </section>
  );
}
