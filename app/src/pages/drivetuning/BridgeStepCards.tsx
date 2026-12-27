// The cards of a Pedro step that asks for values (one field per input, with its type, its bounds, and the error next to
// the field) and of a step that runs.
import { useId, useState } from 'react';
import type { PedroRequestId } from '@shared/ipc';
import { LINE_ICONS, LineIcon } from '../../components/LineIcon';
import { pedroInputErrors, type PedroCard, type PedroInputValue } from '../../tuning/drive/pedroAutoTune';
import { BRIDGE_NO_STOP_TEXT, bridgeFieldHint, bridgeInputText, bridgeInputValues } from './bridgeModel';

export function InputsCard({
  card,
  disabled,
  onSend,
}: {
  card: Extract<PedroCard, { kind: 'inputs' }>;
  disabled: boolean;
  onSend(id: PedroRequestId, values: Record<string, PedroInputValue>): void;
}) {
  const [text, setText] = useState(() => bridgeInputText(card.fields));
  const id = useId();
  const values = bridgeInputValues(card.fields, text);
  const errors = pedroInputErrors(card.fields, values);
  const bad = Object.keys(errors).length;
  return (
    <article className="dt-card dt-bridge-card" aria-labelledby={`${id}-t`} data-bridge-card="inputs">
      <h3 id={`${id}-t`} className="dt-card-title">
        Pedro needs these values
      </h3>
      {card.fields.length === 0 && <p className="dt-small-note">This step has no values to fill in.</p>}
      <div className="dt-bridge-fields">
        {card.fields.map((f, i) => {
          const fid = `${id}-f${i}`;
          const err = errors[f.key];
          const label = f.label || f.key;
          const described = `${fid}-h${err ? ` ${fid}-e` : ''}`;
          const t = text[f.key];
          return (
            <div key={f.key} className="dt-bridge-field" data-bridge-field={f.type}>
              {f.type === 'BOOLEAN' ? (
                <label className="dt-checkline">
                  <input id={fid} type="checkbox" checked={t === true} onChange={(e) => setText({ ...text, [f.key]: e.target.checked })} aria-describedby={described} aria-invalid={!!err || undefined} />
                  <span>{label}</span>
                </label>
              ) : (
                <>
                  <label htmlFor={fid} className="dt-bridge-label">
                    {label}
                  </label>
                  {f.type === 'ENUM' ? (
                    <select id={fid} className="select small" value={typeof t === 'string' ? t : ''} onChange={(e) => setText({ ...text, [f.key]: e.target.value })} aria-describedby={described} aria-invalid={!!err || undefined}>
                      {(f.options ?? []).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={fid}
                      className="input small"
                      inputMode={f.type === 'INT' ? 'numeric' : f.type === 'DOUBLE' ? 'decimal' : undefined}
                      value={typeof t === 'string' ? t : ''}
                      onChange={(e) => setText({ ...text, [f.key]: e.target.value })}
                      aria-describedby={described}
                      aria-invalid={!!err || undefined}
                      spellCheck={false}
                    />
                  )}
                </>
              )}
              <span id={`${fid}-h`} className="dt-estimator">
                {bridgeFieldHint(f)}
              </span>
              {err && (
                <span id={`${fid}-e`} className="dt-bridge-field-err" data-bridge-field-error>
                  <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={14} />
                  {err}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="dt-actions">
        <button type="button" className="btn small primary" onClick={() => onSend(card.requestId, values)} disabled={disabled || bad > 0} data-bridge-send>
          <LineIcon className="dt-ic" d={LINE_ICONS.upload} size={14} />
          Send to Pedro
        </button>
        {bad > 0 && (
          <span className="dt-inline-note dt-note-warn">
            <LineIcon className="dt-ic" d={LINE_ICONS.lock} size={14} />
            {bad === 1 ? 'Fix the value marked above first.' : `Fix the ${bad} values marked above first.`}
          </span>
        )}
      </div>
    </article>
  );
}

export function RunningCard({ card }: { card: Extract<PedroCard, { kind: 'running' }> }) {
  const id = useId();
  return (
    <article className="dt-card dt-bridge-card" aria-labelledby={`${id}-t`} data-bridge-card="running">
      <div className="dt-bridge-running-head">
        <LineIcon className="dt-ic" d={LINE_ICONS.play} size={16} />
        <h3 id={`${id}-t`} className="dt-card-title">
          Running: {card.name || 'Pedro step'}
        </h3>
        <span className={`badge ${card.canStop ? 'ok' : 'err'}`}>{card.canStop ? 'STOP works here' : 'Driver Station STOP only'}</span>
      </div>
      {card.warnNow && (
        <div className="dt-bridge-danger" role="alert" data-bridge-warn-now>
          <div className="dt-bridge-danger-head">
            <LineIcon className="dt-ic" d={LINE_ICONS.warn} size={18} />
            <span className="dt-bridge-danger-text">{BRIDGE_NO_STOP_TEXT}</span>
          </div>
        </div>
      )}
      <p className="dt-small-note">
        {card.canStop
          ? 'Watch the robot. STOP ends this step and the procedure; Pedro shows its numbers on the Driver Station.'
          : 'Watch the robot with a hand on the Driver Station STOP. Pedro shows its numbers on the Driver Station.'}
      </p>
    </article>
  );
}
