// The details strip under the Mechanism view's cells: the picked mechanism's numbers and its histogram.
import { formatNumber } from '../../lib/format';
import { Seg } from '../../components/pickers';
import { Icon } from '../../components/icons';
import { STRIP_HEADER_H, STRIP_ROW_H, stripLayout } from './mechanismCells';
import type { ErrorStats } from './mechanismStats';
import { treeErrors } from './mechanismTree';
import { STATS_WINDOWS, type StatsWindow } from './mechanismView';
import { type CellData, cellWords, withUnits } from './MechanismCell';

function Histogram({ stats, w, h }: { stats: ErrorStats | null; w: number; h: number }) {
  const bins = stats?.bins ?? [];
  const top = Math.max(1, ...bins);
  const bw = bins.length ? (w - 4) / bins.length : 0;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={stats ? `Error histogram over ${formatNumber(stats.seconds, 1)} s` : 'Error histogram: no data yet'} style={{ display: 'block', flex: 'none' }}>
      <line x1={w / 2} y1={2} x2={w / 2} y2={h - 2} stroke="var(--border-strong)" strokeWidth={1} strokeDasharray="3 3" />
      <line x1={2} y1={h - 1} x2={w - 2} y2={h - 1} stroke="var(--border-strong)" strokeWidth={1} />
      {bins.map((b, i) => {
        const bh = (b / top) * (h - 6);
        return <rect key={i} x={2 + i * bw + 1} y={h - 1 - bh} width={Math.max(1, bw - 2)} height={bh} fill="var(--accent)" fillOpacity={0.7} />;
      })}
    </svg>
  );
}

function Stat({ k, v, title }: { k: string; v: string; title?: string }) {
  return (
    <div className="sp-stat" title={title ?? `${k}: ${v}`} style={{ minWidth: 0, height: STRIP_ROW_H - 2, padding: '1px 2px', gap: 0, background: 'none', border: 'none' }}>
      <div className="k sp-ellipsis">{k}</div>
      <div className="v sp-ellipsis" style={{ fontSize: 13, fontFamily: 'var(--font-ui)' }}>
        {v}
      </div>
    </div>
  );
}

export function DetailsStrip({
  cells,
  sel,
  onSelect,
  win,
  onWindow,
  stats,
  layout,
  onCopy,
}: {
  cells: CellData[];
  sel: CellData;
  onSelect(id: string): void;
  win: StatsWindow;
  onWindow(w: StatsWindow): void;
  stats: ErrorStats | null | 'none';
  layout: ReturnType<typeof stripLayout>;
  onCopy(): void;
}) {
  const words = cellWords(sel);
  const u = sel.r.kind === 'tree' ? (sel.tree ? treeErrors(sel.tree)[0]?.units ?? sel.r.units : sel.r.units) : sel.r.units;
  const s = stats === 'none' ? null : stats;
  const tree0 = sel.r.kind === 'tree' && sel.tree ? treeErrors(sel.tree)[0] : undefined;
  const value = tree0 ? tree0.value : sel.value;
  const target = tree0 ? tree0.target : sel.target;
  const error = tree0 ? tree0.error : sel.error;
  const winTitle = STATS_WINDOWS.find((x) => x.value === win)?.title ?? '';
  const windowSeg = <Seg ariaLabel="Error statistics over" value={win} onChange={onWindow} options={STATS_WINDOWS.map((x) => ({ value: x.value, label: x.label, title: x.title }))} />;
  const choice =
    cells.length > 1 ? (
      <select className="input" aria-label="Details for" value={sel.r.item.id} onChange={(e) => onSelect(e.target.value)} style={{ width: 'auto', minWidth: 0, maxWidth: 180, flex: '0 1 auto' }}>
        {cells.map((c) => (
          <option key={c.r.item.id} value={c.r.item.id}>
            {c.r.label}
          </option>
        ))}
      </select>
    ) : null;
  const copyButton = (
    <button type="button" className="btn small" onClick={onCopy} title="Copy KineticMechanismView code for these mechanisms" data-mech-view-copy style={{ flex: 'none' }}>
      <Icon name="copy" size={14} /> Copy as Java
    </button>
  );
  const empty = stats === 'none' ? (win === 'auto' ? 'No AUTO run seen yet' : win === 'teleop' ? 'No TELEOP run seen yet' : 'No samples yet') : null;
  return (
    <div className="sp-col" style={{ gap: 6, flex: 'none', height: layout.h, minWidth: 0, borderTop: '1px solid var(--border)', paddingTop: 6, overflow: 'hidden' }} data-mech-view-details>
      {layout.headerRows > 1 ? (
        <>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0, height: STRIP_HEADER_H - 6 }}>
            {windowSeg}
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0, height: STRIP_HEADER_H - 6 }}>
            {choice}
            <span style={{ flex: '1 1 0', minWidth: 0 }} />
            {copyButton}
          </div>
        </>
      ) : (
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0, height: STRIP_HEADER_H - 6 }}>
          {windowSeg}
          {choice}
          <span style={{ flex: '1 1 0', minWidth: 0 }} />
          {copyButton}
        </div>
      )}
      <div className="row" style={{ gap: 10, alignItems: 'stretch', flexWrap: 'nowrap', minWidth: 0, minHeight: 0, flex: 1 }}>
        {layout.histogram && <Histogram stats={s} w={120} h={layout.rows * STRIP_ROW_H - 4} />}
        <div
          role="group"
          aria-label={`${sel.r.label} details, ${winTitle.toLowerCase()}`}
          style={{ display: 'grid', gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`, gap: '2px 6px', flex: 1, minWidth: 0, alignContent: 'start' }}
        >
          {[
            <Stat key="value" k="Value" v={withUnits(value, u)} />,
            <Stat key="target" k="Target" v={withUnits(target, u)} />,
            <Stat key="error" k="Error" v={withUnits(error, u)} />,
            <Stat key="at" k="At target" v={words.status ? `${words.status.icon} ${words.status.text}` : '—'} />,
            <Stat key="mean" k="Mean error" v={s ? withUnits(s.mean, u) : '—'} title={empty ?? undefined} />,
            <Stat key="rms" k="RMS error" v={s ? withUnits(s.rms, u) : '—'} title={empty ?? undefined} />,
            <Stat key="max" k="Max error" v={s ? withUnits(s.max, u) : '—'} title={empty ?? undefined} />,
            <Stat key="time" k="Time" v={s ? `${formatNumber(s.seconds, 1)} s` : empty ? 'None yet' : '—'} title={empty ?? `${winTitle}: the seconds with an error to measure`} />,
          ].slice(0, layout.count)}
        </div>
      </div>
      <span className="sp-sr-only" aria-live="polite">
        {empty ?? ''}
      </span>
    </div>
  );
}
