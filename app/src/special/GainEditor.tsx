// Inline editor for one numeric tunable (a PID gain): value box + quick step buttons, sends live with store.tune.
import { useState } from 'react';
import { useRobot } from '../robot/store';
import { notify } from '../components/toast';
import { NumberInput } from './pickers';
import { errorText, niceStep, roundSig } from './util';

export async function tuneValue(id: string, value: number): Promise<boolean> {
  try {
    const r = await useRobot.getState().tune(id, value);
    if (!r.ok) throw new Error(r.error || 'refused');
    return true;
  } catch (e) {
    notify(`Could not set ${id.split('.').pop()}: ${errorText(e)}`, 'err');
    return false;
  }
}

export function GainEditor({ id, quick, onSent }: { id: string; quick: 'pid' | 'step'; onSent?(id: string, value: number): void }) {
  const field = useRobot((s) => s.tunableById[id]);
  const [busy, setBusy] = useState(false);
  if (!field) {
    return (
      <div className="sp-gain">
        <span className="mono sp-ellipsis muted" title={id}>
          {id.split('.').pop()}
        </span>
        <span className="hint">not on the robot</span>
        <span />
      </div>
    );
  }
  const value = typeof field.value === 'number' ? field.value : Number(field.value);
  const isInt = field.type === 'int' || field.type === 'long';
  const ro = !!field.readOnly;
  const send = async (v: number) => {
    const nv = isInt ? Math.round(v) : roundSig(v, 8);
    if (nv === value) return;
    setBusy(true);
    const ok = await tuneValue(id, nv);
    setBusy(false);
    if (ok) onSent?.(id, nv);
  };
  const step = isInt ? Math.max(1, niceStep(value)) : niceStep(value);
  const btn = (label: string, v: number, title: string) => (
    <button className="btn small" disabled={ro || busy} onClick={() => send(v)} title={title} aria-label={`${field.name}: ${title}`}>
      {label}
    </button>
  );
  return (
    <div className="sp-gain">
      <span className="mono sp-ellipsis" title={`${field.id}${field.readOnly ? ` (read-only: ${field.readOnlyReason ?? ''})` : ''}`} style={{ fontWeight: 600 }}>
        {field.name}
        {field.modified && <span className="text-warn" title="Changed from the value in the code"> ●</span>}
      </span>
      <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
        <NumberInput value={value} onChange={send} disabled={ro || busy} width="100%" title={ro ? field.readOnlyReason : 'Type a value, then Enter'} />
        {busy && <span className="spinner" aria-label="Sending" />}
      </div>
      <div className="sp-gain-btns">
        {quick === 'pid' && btn('×½', value * 0.5, 'halve')}
        {btn('−10%', value * 0.9, 'minus 10 percent')}
        {btn('−', value - step, `minus ${step}`)}
        {btn('+', value + step, `plus ${step}`)}
        {btn('+10%', value === 0 ? step : value * 1.1, 'plus 10 percent')}
        {quick === 'pid' && btn('×2', value === 0 ? step : value * 2, 'double')}
      </div>
    </div>
  );
}
