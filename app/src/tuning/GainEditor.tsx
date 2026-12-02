// Inline editor for one numeric tunable (a PID gain): a rounded stepper (minus, value, plus) and quick percent
// chips; every change is sent live with store.tune.
import { useState } from 'react';
import { useRobot } from '../robot/store';
import { notify } from '../components/toast';
import { NumberInput } from '../components/pickers';
import { niceStep, roundSig } from '../lib/num';
import { errorText } from '../lib/text';
import '../components/panelKit.css';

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
        <span className="sp-gain-name muted" title={id}>
          {id.split('.').pop()}
        </span>
        <span className="hint">Not on the robot</span>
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
  const chip = (label: string, v: number, title: string) => (
    <button type="button" className="sp-quick" disabled={ro || busy} onClick={() => send(v)} title={title} aria-label={`${field.name}: ${title}`}>
      {label}
    </button>
  );
  return (
    <div className="sp-gain">
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap', minWidth: 0 }}>
        <span className="sp-gain-name" title={`${field.id}${field.readOnly ? ` (read-only: ${field.readOnlyReason ?? ''})` : ''}`}>
          {field.name}
        </span>
        {field.modified && (
          <span className="text-warn" title="Changed from the value in the code" aria-label="Changed from the value in the code">
            ●
          </span>
        )}
        {ro && <span className="badge off">Read-only</span>}
        {busy && <span className="spinner" aria-label="Sending" />}
      </span>
      <div className="sp-stepper" role="group" aria-label={`${field.name} value`}>
        <button type="button" disabled={ro || busy} onClick={() => send(value - step)} title={`Minus ${step}`} aria-label={`${field.name}: minus ${step}`}>
          −
        </button>
        <NumberInput className="sp-stepper-input" value={value} onChange={send} disabled={ro || busy} width="auto" title={ro ? field.readOnlyReason : 'Type a value, then press Enter'} ariaLabel={field.name} />
        <button type="button" disabled={ro || busy} onClick={() => send(value + step)} title={`Plus ${step}`} aria-label={`${field.name}: plus ${step}`}>
          +
        </button>
      </div>
      <div className="sp-gain-quick">
        {quick === 'pid' && chip('×½', value * 0.5, 'halve')}
        {chip('−10%', value * 0.9, 'minus 10 percent')}
        {chip('+10%', value === 0 ? step : value * 1.1, 'plus 10 percent')}
        {quick === 'pid' && chip('×2', value === 0 ? step : value * 2, 'double')}
      </div>
    </div>
  );
}
