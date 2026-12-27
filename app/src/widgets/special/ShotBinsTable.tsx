// The shot log's distance bins with "Promote", on the Shooter & Vision page under the shot table.
import { useMemo } from 'react';
import { Icon, InlineState } from '../../components/panelKit';
import { notify } from '../../components/toast';
import { useActiveSeason } from '../../lib/season';
import { plural } from '../../lib/text';
import { useRobot } from '../../robot/store';
import { recordRow, useShotTable } from '../../tuning/shotTable';
import { WidgetState } from '../basic/common';
import { pct, PROMOTE_MIN_RATE, PROMOTE_MIN_SHOTS, shotBins, shotsInUnit, type BinStatus, type ShotBin } from './shotBins';
import { useGroupTopics, type ShotTableWidgetConfig } from './shotTableConfig';
import { setupText, useLogShots, useShotMeta } from './shotTableMeta';
import { fixed } from '../../lib/num';

/** Each bin status as an icon and words (never color alone); the tone only adds the badge color. */
const BIN_STATUS: Record<BinStatus, { icon: string; text: string; tone: 'ok' | 'warn' | 'info' | '' }> = {
  ready: { icon: '✓', text: 'Ready', tone: 'ok' },
  inTable: { icon: '✓', text: 'In the table', tone: 'info' },
  stale: { icon: '▲', text: 'Stale', tone: 'warn' },
  few: { icon: '○', text: 'More shots needed', tone: '' },
  low: { icon: '✕', text: 'Scores too low', tone: '' },
  noSpeed: { icon: '○', text: 'No speed recorded', tone: '' },
};

/**
 * The shot log's distance bins for the shot table, each with its shots since the setup changed, make rate, speed, and
 * status, and "Promote" for a bin that reaches the hit-rate threshold (it adds the row to the draft, or replaces the
 * nearest row; Try (live) then uses it).  Shown on the Shooter & Vision page under the shot table.
 */
export function ShotBinsTable({ config: raw }: { config: ShotTableWidgetConfig }) {
  const st = useShotTable(useGroupTopics(raw));
  const connected = useRobot((s) => s.status === 'connected');
  const meta = useShotMeta((s) => (st.id ? s.tables[st.id] : undefined));
  const shots = useLogShots();
  const pack = useActiveSeason().pack;
  const bins = useMemo(
    () => shotBins(shots, st.sorted, { pack, setupAt: meta?.setupAt ?? null, replaceWithin: st.config.replaceWithin, units: st.units }),
    [shots, st.sorted, pack, meta?.setupAt, st.config.replaceWithin, st.units],
  );
  const left = shots.length - shotsInUnit(shots, st.units).length;
  const leftText = left ? ` The table is in ${st.units}: ${plural(left, 'shot')} with a speed in another unit ${left === 1 ? 'is' : 'are'} left out.` : '';
  const rule = `A distance is ready at ${PROMOTE_MIN_SHOTS} or more shots that score ${pct(PROMOTE_MIN_RATE)} or better since the setup last changed.`;
  // Promoting writes into the robot's table: without one, say why instead of leaving the panel empty.
  if (!st.field) {
    return (
      <div className="ws-host" style={{ minHeight: 150 }} data-shot-bins>
        {connected ? (
          <WidgetState
            kind="missing"
            icon="list"
            title="No shot table to promote into"
            hint="Choose the table in the shot table's settings above. Then a distance that scores can become a row."
            action={null}
          />
        ) : (
          <WidgetState kind="offline" hint="Connect to the robot to promote a distance to its shot table." />
        )}
      </div>
    );
  }
  if (!bins.length) {
    return (
      <div data-shot-bins>
        <InlineState kind="empty" icon="target" title={left ? 'No shots with a speed in this unit' : 'No shots with a distance yet'} hint={`Record shots in the shot session below, and choose each result. ${rule}${leftText}`} />
      </div>
    );
  }
  const promote = (b: ShotBin) => {
    if (b.status !== 'ready' || b.d === null || b.v === null) return;
    const res = recordRow(st.sorted, b.d, b.v, st.config.replaceWithin, st.scale.digits);
    st.setRows(res.rows, res.index);
    useShotMeta.getState().tagRows(st.id, [{ d: res.rows[res.index].d, batteryV: b.batteryV }]);
    notify(`${res.replaced ? 'Replaced' : 'Added'} row {${fixed(b.d, 1)}, ${fixed(b.v, st.scale.digits)}} from ${b.label}. Press Try (live) to use it.`, 'ok');
  };
  return (
    <div className="col" style={{ gap: 10, minWidth: 0 }} data-shot-bins>
      <p className="hint" style={{ margin: 0 }}>
        {rule} {meta?.setup ? `Current setup: ${setupText(meta.setup)}.` : 'Name the hardware setup in the shot table to mark older shots stale after a change.'}
        {leftText}
      </p>
      {/* minWidth 0: in this column the box takes its card's width, not its table's (narrow windows wrap the cells) */}
      <div className="table-box" style={{ maxHeight: 320, minWidth: 0 }}>
        <table className="table" aria-label="Shot log by distance">
          <thead>
            <tr>
              <th>Distance</th>
              <th>Shots</th>
              {/* the unit on a line of its own, so the table fits a narrow window without scrolling sideways */}
              <th>
                Speed
                <br />
                ({st.units})
              </th>
              <th>Battery</th>
              <th>Status</th>
              <th>
                <span className="sp-sr-only">Promote</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {bins.map((b) => {
              const s = BIN_STATUS[b.status];
              return (
                <tr key={b.label} data-shot-bin={b.status}>
                  <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                    {b.label}
                  </td>
                  <td>
                    {b.n ? `${b.hits} of ${b.n} (${pct(b.rate ?? 0)})` : 'None since the change'}
                    {b.older > 0 && <span className="muted">{` · ${b.older} older`}</span>}
                  </td>
                  <td className="mono">{b.v != null ? b.v : '—'}</td>
                  <td className="mono">{b.batteryV != null ? `${fixed(b.batteryV, 1)} V` : '—'}</td>
                  <td>
                    <span className={s.tone ? `badge ${s.tone}` : 'muted'} title={b.why} style={{ whiteSpace: 'nowrap' }}>
                      <span aria-hidden>{s.icon}</span> {s.text}
                    </span>
                    <span className="sp-sr-only">{`: ${b.why}`}</span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {b.status === 'ready' && (
                      <button
                        type="button"
                        className="btn small primary"
                        onClick={() => promote(b)}
                        title={b.why}
                        aria-label={`Promote ${b.label} to a table row: ${b.why}`}
                        disabled={st.field?.readOnly}
                      >
                        <Icon name="plus" size={13} /> {b.row >= 0 ? `Replace row ${b.row + 1}` : 'Add as row'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
