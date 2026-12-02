// Shot session panel: record shots with the live range and speed, write the taped distance and the
// result for each, keep the list for the day, and export it as Markdown or CSV.
import { useState } from 'react';
import { useRobot } from '../../robot/store';
import { getSeries } from '../../robot/history';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { fileStamp, saveTextFile } from '../../lib/files';
import { useShotTable, type ShotTableConfig } from '../../widgets/special/ShotTableWidget';
import { sortRows } from '../../tuning/shotTable';
import { computeStepStats } from '../../tuning/stepResponse';
import { NumberInput } from '../../components/pickers';
import { fx } from '../../lib/num';
import { usePersistentState } from '../../lib/storage';
import { Empty, Icon } from '../../components/panelKit';
import '../../components/panelKit.css';

export type ShotResult = '' | 'score' | 'high' | 'low' | 'miss';

export interface SessionShot {
  id: number;
  time: number; // Date.now()
  rangeIn: number; // robot range when recorded
  targetTps: number;
  actualTps?: number;
  dipPct?: number;
  tapedIn: number | null;
  result: ShotResult;
  note: string;
}

const RESULTS: { value: ShotResult; label: string; cls: string }[] = [
  { value: 'score', label: '✓ Score', cls: 'ok' },
  { value: 'high', label: '↑ High', cls: 'warn' },
  { value: 'low', label: '↓ Low', cls: 'warn' },
  { value: 'miss', label: '✕ Miss', cls: 'err' },
];

/** Last "dip on feed" (% of target) after the flywheel reached speed, from the recent history. */
function recentDip(targetTopic: string, actualTopic: string): number | undefined {
  const a = getSeries(actualTopic);
  if (!a || !a.t.length) return undefined;
  const s = computeStepStats(getSeries(targetTopic), a, { bandFrac: 0.06, bandFloor: 20, minStep: 50, lookbackS: 60, now: a.t[a.t.length - 1] });
  return s.dipPct ?? undefined;
}

function toMarkdown(shots: SessionShot[], tableId: string): string {
  const lines = [
    `# Shot session ${new Date().toLocaleString()}`,
    '',
    '| # | Time | Robot range (in) | Taped (in) | Diff (in) | Target (ticks/s) | Actual | Dip | Result | Note |',
    '|---|------|------------------|------------|-----------|------------------|--------|-----|--------|------|',
    ...shots.map((s, i) => {
      const diff = s.tapedIn != null ? (s.tapedIn - s.rangeIn).toFixed(1) : '';
      return `| ${i + 1} | ${new Date(s.time).toLocaleTimeString()} | ${s.rangeIn.toFixed(1)} | ${s.tapedIn ?? ''} | ${diff} | ${s.targetTps.toFixed(0)} | ${fx(s.actualTps, 0)} | ${s.dipPct != null ? s.dipPct.toFixed(1) + '%' : ''} | ${s.result} | ${s.note.replace(/\|/g, '/')} |`;
    }),
    '',
  ];
  const scoring = shots.filter((s) => s.result === 'score');
  if (scoring.length) {
    const rows = sortRows(scoring.map((s) => ({ d: s.tapedIn ?? s.rangeIn, v: s.targetTps })));
    lines.push(`Scoring rows for ${tableId || 'the shot table'} (taped distance when written down):`, '', '```java');
    for (const r of rows) lines.push(`{${r.d.toFixed(1)}, ${r.v.toFixed(1)}},`);
    lines.push('```', '');
  }
  return lines.join('\n');
}

function toCsv(shots: SessionShot[]): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [
    'n,time,robot_range_in,taped_in,target_tps,actual_tps,dip_pct,result,note',
    ...shots.map((s, i) =>
      [i + 1, new Date(s.time).toISOString(), s.rangeIn.toFixed(2), s.tapedIn ?? '', s.targetTps.toFixed(0), s.actualTps?.toFixed(0) ?? '', s.dipPct?.toFixed(1) ?? '', s.result, esc(s.note)].join(','),
    ),
  ].join('\n');
}

export function ShotSession({ tableConfig }: { tableConfig: ShotTableConfig }) {
  const table = useShotTable(tableConfig);
  const [shots, setShots] = usePersistentState<SessionShot[]>('kinetic.shotSession', []);
  const [showGuide, setShowGuide] = usePersistentState<boolean>('kinetic.shotSession.guide', true);
  const [lastId, setLastId] = useState(-1);
  const connected = useRobot((s) => s.status === 'connected');

  const update = (id: number, patch: Partial<SessionShot>) => setShots((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  function record() {
    const r = table.record();
    if (!r) return;
    const shot: SessionShot = {
      id: Date.now(),
      time: Date.now(),
      rangeIn: r.d,
      targetTps: r.v,
      actualTps: r.actual,
      dipPct: recentDip(table.config.targetTopic, table.config.actualTopic),
      tapedIn: null,
      result: '',
      note: '',
    };
    setShots((list) => [...list, shot]);
    setLastId(shot.id);
    notify(`Shot recorded: ${r.d.toFixed(1)} in at ${r.v.toFixed(0)} ticks/s. ${r.replaced ? 'Replaced the nearest table row.' : 'Added a table row.'} Send live when ready.`, 'ok');
  }

  function applyTape(s: SessionShot) {
    if (s.tapedIn == null) return;
    const rows = table.rows;
    let idx = rows.findIndex((r) => Math.abs(r.d - s.rangeIn) < 0.06 && Math.abs(r.v - s.targetTps) < 0.6);
    if (idx < 0) idx = rows.findIndex((r) => Math.abs(r.d - s.rangeIn) < 0.06);
    const next = idx >= 0 ? rows.map((r, i) => (i === idx ? { d: s.tapedIn!, v: r.v } : r)) : [...rows, { d: s.tapedIn, v: s.targetTps }];
    const sorted = sortRows(next);
    table.setRows(sorted, sorted.findIndex((r) => r.d === s.tapedIn));
    notify(`Table row now uses the taped ${s.tapedIn} in (speed kept). Send live when ready.`, 'ok');
  }

  async function exportAs(kind: 'md' | 'csv') {
    if (!shots.length) return;
    const text = kind === 'md' ? toMarkdown(shots, table.field?.id ?? '') : toCsv(shots);
    const name = `shot-session_${fileStamp()}.${kind}`;
    const path = await saveTextFile(name, text, [{ name: kind === 'md' ? 'Markdown' : 'CSV', extensions: [kind] }], kind === 'md' ? 'text/markdown' : 'text/csv');
    if (path) notify(path === 'download' ? `Saved ${name} to Downloads.` : `Saved ${path}`, 'ok');
  }

  return (
    <div className="col" style={{ gap: 14, minHeight: 0, minWidth: 0 }}>
      <div className="sp-toolbar">
        <button className="btn primary" onClick={record} disabled={!connected} title="Take the live range and target speed: adds a session shot and a shot table row">
          <Icon name="record" size={14} /> Record shot
        </button>
        <span className="badge off" aria-live="polite">
          {shots.length} shot{shots.length === 1 ? '' : 's'} this session
        </span>
        <span className="spacer" />
        <button className="btn small" disabled={!shots.length} onClick={() => exportAs('md')}>
          <Icon name="download" size={14} /> Markdown
        </button>
        <button className="btn small" disabled={!shots.length} onClick={() => exportAs('csv')}>
          <Icon name="download" size={14} /> CSV
        </button>
        <button
          className="btn small ghost"
          disabled={!shots.length}
          onClick={() =>
            navigator.clipboard?.writeText(toMarkdown(shots, table.field?.id ?? '')).then(
              () => notify('Session copied as Markdown.', 'ok'),
              () => notify('Could not copy.', 'err'),
            )
          }
          title="Copy the session as Markdown"
        >
          <Icon name="copy" size={14} /> Copy
        </button>
        <button
          className="btn small ghost"
          disabled={!shots.length}
          onClick={async () => {
            if (await askConfirm({ title: 'Start a new session?', message: `This clears the ${shots.length} recorded shots here (the shot table is not changed). Export first if you need them.`, okLabel: 'Clear shots', danger: true }))
              setShots([]);
          }}
        >
          New session
        </button>
      </div>
      <details className="sp-details" open={showGuide} onToggle={(e) => setShowGuide((e.target as HTMLDetailsElement).open)}>
        <summary>How to run a shot session</summary>
        <ol className="hint sp-details-body" style={{ margin: 0, paddingLeft: 30, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
          <li>Robot on the start place, 1 ball loaded, nobody behind the robot.</li>
          <li>Run the shooter tuner OpMode (INIT, START), spin up, wait for At speed, and feed one ball.</li>
          <li>Find the lowest speed that scores, then press Record shot.</li>
          <li>Tape the distance from the ball exit to the middle of the opening; type it in Taped and mark the result.</li>
          <li>Repeat at 2 or 3 other distances, then Send live, Save on robot, and Write to code.</li>
        </ol>
      </details>
      {shots.length === 0 ? (
        <Empty icon="🎯" title="No shots recorded yet" page>
          {connected ? 'Spin up, find the speed that scores, and press Record shot.' : 'Connect to the robot, then press Record shot after a scoring shot.'}
        </Empty>
      ) : (
        <div className="table-box" style={{ maxHeight: 380 }}>
          <table className="table" aria-label="Shots recorded this session">
            <thead>
              <tr>
                <th>#</th>
                <th>Range</th>
                <th title="Distance measured with the tape (in)">Taped</th>
                <th title="Taped minus robot range">Diff</th>
                <th>Speed</th>
                <th title="Last speed dip while feeding, after the flywheel reached speed">Dip</th>
                <th>Result</th>
                <th>Note</th>
                <th>
                  <span className="sp-sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="stagger">
              {shots.map((s, i) => {
                const diff = s.tapedIn != null ? s.tapedIn - s.rangeIn : undefined;
                return (
                  <tr key={s.id} className={s.id === lastId ? 'sp-row-flash' : ''}>
                    <td className="mono muted" title={new Date(s.time).toLocaleTimeString()}>
                      {i + 1}
                    </td>
                    <td className="mono">{s.rangeIn.toFixed(1)}</td>
                    <td>
                      <NumberInput
                        className="sp-cell-input"
                        value={s.tapedIn ?? NaN}
                        onChange={(v) => update(s.id, { tapedIn: v })}
                        step={0.1}
                        width={84}
                        title="Taped distance (in)"
                      />
                    </td>
                    <td className={`mono ${diff != null && Math.abs(diff) > 0.5 ? 'text-warn' : ''}`}>{diff != null ? (diff > 0 ? '+' : '') + diff.toFixed(1) : '—'}</td>
                    <td className="mono">{s.targetTps.toFixed(0)}</td>
                    <td className="mono">{s.dipPct != null ? `${s.dipPct.toFixed(1)}%` : '—'}</td>
                    <td>
                      {/* Toggle buttons (a second press clears the result), so not radios. */}
                      <div className="seg" role="group" aria-label={`Result of shot ${i + 1}`} style={{ flexWrap: 'nowrap' }}>
                        {RESULTS.map((r) => (
                          <button type="button" key={r.value} className={s.result === r.value ? 'active' : ''} aria-pressed={s.result === r.value} onClick={() => update(s.id, { result: s.result === r.value ? '' : r.value })}>
                            {r.label}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td style={{ minWidth: 140 }}>
                      <input className="sp-cell-input" style={{ fontFamily: 'var(--font-ui)' }} value={s.note} onChange={(e) => update(s.id, { note: e.target.value })} placeholder="note" aria-label={`Note for shot ${i + 1}`} />
                    </td>
                    <td>
                      <div className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
                        <button className="btn small" disabled={s.tapedIn == null} onClick={() => applyTape(s)} title="Use the taped distance for this row in the shot table (keeps the speed)">
                          Use tape
                        </button>
                        <button className="btn small ghost icon" aria-label={`Delete shot ${i + 1}`} title="Delete" onClick={() => setShots((l) => l.filter((x) => x.id !== s.id))}>
                          <Icon name="x" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
