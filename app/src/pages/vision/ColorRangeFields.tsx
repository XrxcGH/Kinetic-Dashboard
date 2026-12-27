// One color range of the color tuner: each channel's bounds, and the tunables they are sent to.
import { useId } from 'react';
import type { TunableField } from '@shared/protocol';
import { CHANNELS, channelMax, type ColorRange, type ColorSpace } from '../../lib/visionColor';
import { ChannelBox } from './ChannelBox';
import { type Binding, fieldOption, valuesText } from './colorTunerTunables';

export function ColorRangeFields({
  index: i,
  count,
  range: r,
  space,
  bounds,
  bind,
  byId,
  onChannel,
  onBind,
}: {
  index: number;
  /** How many ranges there are (red uses two). */
  count: number;
  range: ColorRange;
  space: ColorSpace;
  /** The tunables that can hold a bound. */
  bounds: readonly TunableField[];
  bind: Binding;
  byId: ReadonlyMap<string, TunableField>;
  onChannel(i: number, which: 'lower' | 'upper', channel: number, v: number): void;
  onBind(which: 'lower' | 'upper', i: number, id: string): void;
}) {
  const uid = useId();
  return (
    <div className="vp-ct-range" data-vp="color-range" role="group" aria-labelledby={`${uid}-range`}>
      <h4 className="vp-ct-legend" id={`${uid}-range`}>
        {count > 1 ? (i === 0 ? 'Range 1 (high hues)' : 'Range 2 (low hues)') : 'Range'}
      </h4>
      <table className="vp-ct-table">
        <thead>
          <tr>
            <th scope="col">Channel</th>
            <th scope="col">Min</th>
            <th scope="col">Max</th>
          </tr>
        </thead>
        <tbody>
          {CHANNELS[space].map((name, c) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>
                <ChannelBox value={r.lower[c]} min={0} max={channelMax(space, c)} label={`${name} min${count > 1 ? `, range ${i + 1}` : ''}`} onChange={(v) => onChannel(i, 'lower', c, v)} />
              </td>
              <td>
                <ChannelBox value={r.upper[c]} min={0} max={channelMax(space, c)} label={`${name} max${count > 1 ? `, range ${i + 1}` : ''}`} onChange={(v) => onChannel(i, 'upper', c, v)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="vp-ct-binds">
        {(['lower', 'upper'] as const).map((which) => {
          const f = byId.get(bind[which][i]);
          return (
            <label className="vp-ct-bind" key={which}>
              <span className="vp-ct-label">{which === 'lower' ? 'Lower tunable' : 'Upper tunable'}</span>
              <select className="select small" value={bind[which][i]} onChange={(e) => onBind(which, i, e.target.value)}>
                <option value="">None</option>
                {bounds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {fieldOption(b)}
                  </option>
                ))}
              </select>
              {f && <span className="hint mono vp-ct-now">Robot: {valuesText(f.value)}</span>}
            </label>
          );
        })}
      </div>
    </div>
  );
}
