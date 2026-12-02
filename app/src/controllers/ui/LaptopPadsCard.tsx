// "Controllers on this laptop" (CONTROLLERS-SPEC section 4.1 item 6, source This laptop only): every connected pad
// with its index, id, mapping, and detected family; "Show as gamepad 1" and "Show as gamepad 2"; and, for a pad
// without the standard mapping, a raw view of every button and axis (updated per frame through refs, no React render).
import { useId, useRef } from 'react';
import { FAMILIES } from '../families.ts';
import { fmtValue } from '../text.ts';
import { useLaptopFrame, type LaptopFrame, type LaptopPad } from '../laptopInput';
import { CardHead } from '../../components/pageKit';

export interface LaptopPadsCardProps {
  list: LaptopFrame;
  slots: { 1: number | null; 2: number | null };
  onPick(slot: 1 | 2, index: number | null): void;
}

const RAW_NOTE = 'This controller has no standard mapping in this browser; button names may be wrong.';

export function LaptopPadsCard({ list, slots, onPick }: LaptopPadsCardProps) {
  const id1 = useId();
  const id2 = useId();
  const options = list.pads.map((pad) => ({ value: String(pad.index), label: `${pad.index}: ${FAMILIES[pad.detection.variant].name}` }));
  const pick = (slot: 1 | 2, id: string) => (
    <div className="ctl-lp-pick">
      <label className="label" htmlFor={id}>
        Show as gamepad {slot}
      </label>
      <select id={id} className="select" value={slots[slot] == null ? '' : String(slots[slot])} onChange={(e) => onPick(slot, e.target.value === '' ? null : Number(e.target.value))}>
        <option value="">None</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <section className="panel pg-card ctl-laptop" aria-labelledby="ctl-laptop-title">
      <CardHead icon="usb" title="Controllers on this laptop" id="ctl-laptop-title" sub={list.supported ? `${list.pads.length} connected` : 'No controller support'} />
      {!list.supported ? (
        <p className="hint">This browser has no controller support.</p>
      ) : list.pads.length === 0 ? (
        <p className="hint">No controller found. Plug one in with USB (or pair it over Bluetooth for bench testing), then press any button.</p>
      ) : (
        <>
          <div className="ctl-lp-picks">
            {pick(1, id1)}
            {pick(2, id2)}
          </div>
          <ul className="ctl-lp-list">
            {list.pads.map((pad) => (
              <LaptopPadRow key={pad.index} pad={pad} slot={slots[1] === pad.index ? 1 : slots[2] === pad.index ? 2 : null} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function LaptopPadRow({ pad, slot }: { pad: LaptopPad; slot: 1 | 2 | null }) {
  const fam = FAMILIES[pad.detection.variant];
  return (
    <li className="ctl-lp-item">
      <div className="ctl-lp-head">
        <span className="badge info">Index {pad.index}</span>
        <span className="ctl-lp-family">{fam.name}</span>
        <span className={`badge ${pad.mapping === 'standard' ? 'ok' : 'warn'}`}>{pad.mapping === 'standard' ? 'Standard mapping' : 'No standard mapping'}</span>
        {slot && <span className="badge off">Shown as gamepad {slot}</span>}
      </div>
      <span className="mono ctl-lp-id" title={pad.id}>
        {pad.id}
      </span>
      {pad.detection.raw && <RawView index={pad.index} />}
    </li>
  );
}

/** Every buttons[i] and axes[i] of one pad, live. */
function RawView({ index }: { index: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLaptopFrame(true, (f) => {
    const raw = f.pads.find((p) => p.index === index)?.input.raw;
    const el = ref.current;
    if (!raw || !el) return;
    const text = [
      ...raw.buttons.map((v, i) => `B${i} ${v >= 0.5 ? 'pressed' : 'up'} ${fmtValue(v)}`),
      ...raw.axes.map((v, i) => `Axis ${i} ${fmtValue(v)}`),
    ].join(' · ');
    if (el.textContent !== text) el.textContent = text;
  });
  return (
    <div className="ctl-lp-raw">
      <p className="ctl-warn">{RAW_NOTE}</p>
      <div className="mono ctl-lp-raw-values" ref={ref}>
        Press a button to see its values.
      </div>
    </div>
  );
}
