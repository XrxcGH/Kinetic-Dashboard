// The Pedro AutoTune bridge's start card: the robot address and the procedures the robot lists.
import { useId } from 'react';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { pedroProcedureFor } from '../../tuning/drive/pedroAutoTune';
import { useBridge } from './bridgeStore';

export function ProcedurePicker({ host, disabled, onList, onStart }: { host: string; disabled: boolean; onList(): void; onStart(): void }) {
  const tuners = useBridge((s) => s.tuners);
  const tunersError = useBridge((s) => s.tunersError);
  const picked = useBridge((s) => s.picked);
  const busy = useBridge((s) => s.busy);
  const id = useId();
  return (
    <section className="dt-card dt-bridge-picker" aria-labelledby={`${id}-t`} data-bridge-picker>
      <h3 id={`${id}-t`} className="dt-card-title">
        Choose a Pedro procedure
      </h3>
      <div className="dt-bridge-host">
        <label className="dt-field">
          <span>Robot address</span>
          <input className="input small" value={host} onChange={(e) => useBridge.setState({ host: e.target.value })} spellCheck={false} disabled={disabled} />
        </label>
        <button type="button" className="btn small" onClick={onList} disabled={disabled || busy === 'tuners' || !host.trim()} data-bridge-list>
          <LineIcon className="dt-ic" d={LINE_ICONS.list} size={14} />
          {busy === 'tuners' ? 'Listing…' : 'List procedures'}
        </button>
      </div>
      <p className="dt-small-note">Robot code with Pedro’s tuning library must be running. Kinetic finds each procedure by its name, because Pedro gives them new ids on every scan.</p>
      {tunersError && (
        <p className="dt-bridge-error" role="alert">
          <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
          <span>{tunersError}</span>
        </p>
      )}
      {tuners && tuners.length === 0 && <p className="dt-small-note">The robot lists no Pedro procedures.</p>}
      {tuners && tuners.length > 0 && (
        <fieldset className="dt-bridge-tuners" disabled={disabled}>
          <legend className="dt-legend">Procedures on the robot</legend>
          {tuners.map((t) => {
            const known = !!pedroProcedureFor(t.name);
            return (
              <label key={t.id} className="dt-checkline">
                <input type="radio" name={`${id}-p`} value={t.name} checked={picked === t.name} onChange={() => useBridge.setState({ picked: t.name })} />
                <span>
                  <span className="dt-value-label">{t.name}</span>
                  {t.description && <span className="dt-estimator">{t.description}</span>}
                  <span className="dt-estimator">{known ? 'Kinetic knows its results.' : 'Kinetic does not know its results; you can bind each one to a field.'}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      <div className="dt-actions">
        <button type="button" className="btn small primary" onClick={onStart} disabled={disabled || !picked || busy === 'start'} data-bridge-start>
          <LineIcon className="dt-ic" d={LINE_ICONS.play} size={14} />
          {picked ? `Start ${picked}` : 'Start'}
        </button>
      </div>
    </section>
  );
}
