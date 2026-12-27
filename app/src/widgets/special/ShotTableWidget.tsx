// Shot table widget: edits a double[][] {distance_in, speed_tps} tunable (by default the first one named SHOT_TABLE),
// charts it with the robot's interpolation, marks the live range and speeds, records rows from the robot's live
// values, sends them live, saves them on the robot, and writes them back into the code.  Each row shows its evidence
// from the shot log (shots and hits near it) and a stale tag when it was captured on another hardware setup; a line or
// curve fit over the chart is a guide only.
import { useMemo, useState } from 'react';
import { resolveRoleTopic } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { notify } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { revertField } from '../../components/tunables/revertAll';
import {
  batterySpread, compareShotFits, fillOutputs, isSorted, liveGoalDistance, markStale, outputCount, rowEvidence, rowsToJava, rowsToValue, SHOT_TABLE_DEFAULTS, sortRows, staleText, useShotDrafts, useShotTable, velocityAt,
  type ShotRow,
} from '../../tuning/shotTable';
import { useWriteToCode } from '../../tuning/writeCode';
import { NumberInput } from '../../components/pickers';
import { useElementSize } from '../../lib/canvas';
import { num } from '../../lib/num';
import { useActiveSeason } from '../../lib/season';
import { Icon } from '../../components/panelKit';
import { roundSpeed } from '../../tuning/speedUnits';
import { ShotChart } from './ShotChart';
import { ShotSetupDialog } from './ShotSetupDialog';
import { useGroupTopics, type FitMode, type ShotTableWidgetConfig } from './shotTableConfig';
import { setupText, useLogShots, useShotMeta, withMeta } from './shotTableMeta';
import { EvidenceCell, NoShotTable, outputText, ShotFitBar, ShotLive, ShotTopicsNote } from './ShotTableParts';
import { ShotTableSettings } from './ShotTableSettings';
import '../../components/panelKit.css';

/** The robot's battery volts now (role batteryVolts, else Robot/Battery), or null. */
function batteryNow(): number | null {
  const st = useRobot.getState();
  const t = resolveRoleTopic(st.topics, 'batteryVolts');
  const v = t ? num(st.values[t]) : null;
  return v != null && v > 0 ? Math.round(v * 100) / 100 : null;
}

export function ShotTableEditor({
  config: raw,
  setConfig,
  onSettings,
  page,
}: {
  config: ShotTableWidgetConfig;
  setConfig?(p: Partial<ShotTableWidgetConfig>): void;
  /** Opens the shot table settings (pages); on a dashboard card the card's own settings are used. */
  onSettings?: () => void;
  /** On a page: the empty state gets a box of its own. */
  page?: boolean;
}) {
  const st = useShotTable(useGroupTopics(raw));
  const { config, field, rows, sorted, problems, draft, units, scale } = st;
  const wc = useWriteToCode();
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const [busy, setBusy] = useState<'' | 'send' | 'save' | 'restore'>('');
  const [setupOpen, setSetupOpen] = useState(false);
  // The fit overlay is saved with the card (or page) settings; without a setter it is this view's own choice.
  const [ownFit, setOwnFit] = useState<FitMode>('off');
  const fitMode: FitMode = setConfig ? (raw.fit ?? 'off') : ownFit;
  const setFitMode = (m: FitMode) => (setConfig ? setConfig({ fit: m }) : setOwnFit(m));
  // Each row's evidence from the shot log, its setup status, and the battery spread.
  const meta = useShotMeta((s) => (st.id ? s.tables[st.id] : undefined));
  const shots = useLogShots();
  const pack = useActiveSeason().pack;
  const extras = useMemo(() => {
    const tableRows = withMeta(rows, meta);
    const evidence = rowEvidence(tableRows, shots, { pack });
    return { tableRows, evidence, status: markStale(tableRows, meta?.setup), spread: batterySpread(tableRows, evidence) };
  }, [rows, meta, shots, pack]);
  const fits = useMemo(() => compareShotFits(sorted), [sorted]);
  const fit = fitMode === 'linear' ? fits.linear : fitMode === 'quadratic' ? fits.quadratic : null;
  // narrow subscription: re-render only when the nearest row changes (not at 50 Hz)
  const nearIdx = useRobot((state) => {
    const range = liveGoalDistance(state, config.rangeTopic);
    if (range == null || !rows.length) return -1;
    let best = -1;
    let bd = Infinity;
    rows.forEach((r, i) => {
      const d = Math.abs(r.d - range);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return bd <= Math.max(config.replaceWithin, 0.5) ? best : -1;
  });
  // side by side (rows at the left, chart at the right) when there is room; otherwise stacked, and the card scrolls
  // (the rows with their Shots column need about 312 px, and the chart about 200 px beside them); the table's other
  // columns, such as a hood angle, take 64 px each (more than two scroll sideways)
  const outputs = outputCount(rows);
  const more = 64 * Math.min(outputs, 2);
  const narrow = box.width < 530 + more;

  if (!field) return <NoShotTable tunableId={config.tunableId} onSettings={onSettings} page={page} />;

  const run = async (what: 'send' | 'save') => {
    setBusy(what);
    try {
      if (what === 'send') await st.send();
      else await st.save();
    } finally {
      setBusy('');
    }
  };

  // Once the robot is back on the code's rows it sends them, and the rows here follow.
  const restore = async () => {
    const ok = await askConfirm({
      title: "Restore the code's rows?",
      message: 'The robot goes back to the rows in its code. The rows you tried live or kept on the robot are removed.',
      okLabel: 'Restore',
      danger: true,
    });
    if (!ok) return;
    setBusy('restore');
    try {
      await revertField(field);
    } finally {
      setBusy('');
    }
  };

  const update = (i: number, patch: Partial<ShotRow>) => st.setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const addRow = () => {
    const last = sorted[sorted.length - 1];
    const d = last ? last.d + 5 : 36;
    const v = last ? roundSpeed(velocityAt(sorted, d), scale.digits) : scale.start;
    st.setRows([...rows, ...fillOutputs([{ d, v }], rows)], rows.length);
  };
  const sortedNow = isSorted(rows);
  const rowErr = new Set(problems.filter((p) => p.row >= 0 && p.level === 'err').map((p) => p.row));
  const allProblems = extras.spread.text ? [...problems, { row: -1, level: 'warn' as const, text: extras.spread.text }] : problems;

  return (
    <div ref={boxRef} className="sp-fill" data-shot-table={field.id}>
      <div className={`sp-col ${narrow ? 'sp-bleed' : 'sp-fill'}`} style={{ gap: 10 }}>
        <div className="sp-toolbar">
          <span className="mono sp-ellipsis" title={field.id} style={{ fontWeight: 700, maxWidth: narrow ? '100%' : '34%' }}>
            {field.name}
          </span>
          {draft?.dirty ? (
            <span className="badge warn" title="The rows here differ from the robot's. Try (live) sends them to the robot.">
              ● Draft, not sent
            </span>
          ) : (
            <span className="badge ok" title="The rows here are what the robot is using.">
              ✓ Same as robot
            </span>
          )}
          {field.saved && (
            <span className="badge info" title="An override is saved on the robot">
              Saved on robot
            </span>
          )}
          {field.readOnly && (
            <span className="badge err" title={field.readOnlyReason}>
              Read-only
            </span>
          )}
          <span className="spacer" />
          <button
            className="btn small primary"
            onClick={() => {
              const r = st.record();
              if (!r) return;
              // the row's battery volts and the current setup stay in the app (the robot's table is distance and speed)
              useShotMeta.getState().tagRows(st.id, [{ d: r.d, batteryV: batteryNow() }]);
              notify(`${r.replaced ? 'Replaced' : 'Added'} row {${r.d.toFixed(1)}, ${r.v.toFixed(scale.digits)}}. Press Try (live) to use it.`, 'ok');
            }}
            title={`Take the current goal distance (${config.rangeTopic}) and target speed (${config.targetTopic}) as a row`}
          >
            <Icon name="record" size={13} /> Record row
          </button>
          <button className={`btn small go ${busy === 'send' ? 'busy' : ''}`} disabled={!draft?.dirty || !!busy || st.hasErrors || field.readOnly} onClick={() => run('send')} title="Send these rows to the robot now (live)">
            <Icon name="send" size={14} /> Try (live)
          </button>
          <button className={`btn small ${busy === 'save' ? 'busy' : ''}`} disabled={!!busy || field.readOnly} onClick={() => run('save')} title="Keep these rows on the robot across restarts">
            <Icon name="save" size={14} /> Keep on robot
          </button>
          <button
            className={`btn small ${wc.busy ? 'busy' : ''}`}
            disabled={wc.busy || st.hasErrors}
            onClick={() => wc.start([{ field, value: rowsToValue(sortRows(rows)) }])}
            title="Write these rows into the Java source (shows the change first)"
          >
            <Icon name="code" size={14} /> Write to code
          </button>
          <button
            className="btn small ghost"
            onClick={() => setSetupOpen(true)}
            title={meta?.setup ? `Hardware setup: ${setupText(meta.setup)}` : 'Name the compression, wheel, and hood the rows are captured on'}
          >
            <Icon name="sliders" size={14} /> Hardware
          </button>
        </div>

        <ShotLive config={config} rows={sorted} narrow={narrow} units={units} />
        <ShotTopicsNote rangeTopic={config.rangeTopic} targetTopic={config.targetTopic} />

        <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', gap: 12, flex: narrow ? 'none' : 1, minHeight: 0, minWidth: 0 }}>
          <div className="sp-col" style={narrow ? { flex: 'none' } : { flex: '0 0 auto', width: `clamp(${312 + more}px, 44%, ${400 + more}px)`, overflow: 'auto', padding: 4, margin: -4 }}>
            {/* Beside the chart the box hugs its rows (and scrolls when the card is shorter): stretched to the chart's
                height it leaves a few pixels under the last row. */}
            <div className="table-box" style={narrow ? { maxHeight: 264 } : { flex: '0 1 auto', minHeight: 96 }}>
              <table className="table sp-edit-table" aria-label="Shot table rows">
                <thead>
                  <tr>
                    <th style={{ width: 30 }}>#</th>
                    {/* The unit sits on its own line under the name, so both headers keep one even height. */}
                    <th>
                      Distance <span className="th-unit">in</span>
                    </th>
                    <th>
                      Speed <span className="th-unit">{units}</span>
                    </th>
                    {Array.from({ length: outputs }, (_, k) => (
                      <th key={k} style={{ width: 64 }} title={`Column ${k + 3} of the table in your robot code`}>
                        Column <span className="th-unit">{k + 3}</span>
                      </th>
                    ))}
                    <th style={{ width: 64 }} title="Shots near the row in the shot log that scored, of those with a result">
                      Shots
                    </th>
                    <th style={{ width: 36 }}>
                      <span className="sp-sr-only">Delete</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="stagger">
                  {rows.map((r, i) => (
                    <tr
                      key={`${i}-${draft?.flash === i ? draft.flashKey : 0}`}
                      className={`${i === nearIdx ? 'sp-row-near' : ''} ${draft?.flash === i ? 'sp-row-flash' : ''}`}
                      title={i === nearIdx ? 'Closest row to the live goal distance' : undefined}
                    >
                      <td className="muted mono">{i + 1}</td>
                      <td>
                        <NumberInput className={`sp-cell-input ${rowErr.has(i) ? 'bad' : ''}`} value={r.d} onChange={(v) => update(i, { d: v })} step={0.5} width="100%" title="Distance (in)" ariaLabel={`Row ${i + 1} distance (in)`} />
                      </td>
                      <td>
                        <NumberInput className={`sp-cell-input ${rowErr.has(i) ? 'bad' : ''}`} value={r.v} onChange={(v) => update(i, { v })} step={scale.nudge} width="100%" title={`Speed (${units})`} ariaLabel={`Row ${i + 1} speed (${units})`} />
                      </td>
                      {Array.from({ length: outputs }, (_, k) => (
                        <td key={k} className="mono" title={r.out?.[k] == null ? undefined : String(r.out[k])}>
                          {outputText(r.out?.[k])}
                        </td>
                      ))}
                      <EvidenceCell evidence={extras.evidence[i]} row={extras.tableRows[i]} stale={staleText(extras.status[i])} />
                      <td>
                        <button className="btn ghost small icon" aria-label={`Delete row ${i + 1}`} title="Delete row" onClick={() => st.setRows(rows.filter((_, k) => k !== i))}>
                          <Icon name="x" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5 + outputs} className="muted" style={{ textAlign: 'center', padding: '14px 8px' }}>
                        No rows yet. Add one, or record one from the live values.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {outputs > 0 && (
              <p className="hint" style={{ flex: 'none', margin: 0 }}>
                {outputs === 1 ? 'Column 3 is' : 'The columns from 3 on are'} from your robot code and cannot be edited here. A new row gets values between its neighbors.
              </p>
            )}
            <div className="row" style={{ flex: 'none', gap: 6 }}>
              <button className="btn small" onClick={addRow}>
                <Icon name="plus" size={14} /> Add row
              </button>
              {!sortedNow && (
                <button className="btn small warn" onClick={() => st.setRows(sortRows(rows))}>
                  <Icon name="sort" size={14} /> Sort by distance
                </button>
              )}
              <button
                className="btn small ghost"
                onClick={() => {
                  navigator.clipboard?.writeText(rowsToJava(sortRows(rows))).then(
                    () => notify('Rows copied as Java.', 'ok'),
                    () => notify('Could not copy.', 'err'),
                  );
                }}
                title="Copy the rows as Java ({24.0, 1000.0}, …)"
              >
                <Icon name="copy" size={14} /> Copy as Java
              </button>
              {/* One or the other, here: the buttons above then keep to one line, and the rows keep their height. */}
              {draft?.dirty && (
                <button className="btn small ghost" onClick={() => useShotDrafts.getState().reset(field.id, field.value)} title="Throw away the draft and show the robot's rows">
                  <Icon name="undo" size={14} /> Revert
                </button>
              )}
              {!draft?.dirty && (field.modified || field.saved) && !field.readOnly && (
                <button className={`btn small ghost ${busy === 'restore' ? 'busy' : ''}`} disabled={!!busy} onClick={restore} title="Put the robot back on the rows in its code">
                  <Icon name="undo" size={14} /> Restore rows
                </button>
              )}
            </div>
            {allProblems.length > 0 && (
              <ul className="col" style={{ gap: 4, margin: 0, padding: 0, listStyle: 'none', flex: 'none' }} aria-label="Problems">
                {allProblems.map((p, i) => (
                  <li key={i} className={`sp-warn ${p.level === 'err' ? 'err' : ''}`}>
                    <span aria-hidden>{p.level === 'err' ? '✕' : '▲'}</span>
                    <span>
                      <b>{p.level === 'err' ? 'Error' : 'Warning'}:</b> {p.text}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {config.showChart && (
            <div className="sp-col" style={narrow ? { flex: 'none', minWidth: 0, gap: 6 } : { flex: 1, minWidth: 0, minHeight: 0, gap: 6, overflow: 'auto', padding: 4, margin: -4 }}>
              <ShotFitBar mode={fitMode} onMode={setFitMode} fit={fit} better={fits.better} units={units} />
              {/* In a low card the column scrolls, like the rows beside it: the chart keeps room for its axis labels. */}
              <div style={narrow ? { flex: 'none', height: 220, minWidth: 0 } : { flex: 1, minWidth: 0, minHeight: 132 }}>
                <ShotChart rows={sorted} rangeTopic={config.rangeTopic} targetTopic={config.targetTopic} actualTopic={config.actualTopic} fit={fit} scale={scale} units={units} />
              </div>
            </div>
          )}
        </div>
      </div>
      {wc.dialog}
      {setupOpen && <ShotSetupDialog id={st.id} rows={extras.tableRows} meta={meta} onClose={() => setSetupOpen(false)} />}
    </div>
  );
}

function ShotTableWidget({ config, setConfig }: WidgetProps<ShotTableWidgetConfig>) {
  return <ShotTableEditor config={config} setConfig={setConfig} />;
}

export const shotTableWidget: WidgetDefinition<ShotTableWidgetConfig> = {
  type: 'shotTable',
  name: 'Shot table',
  category: 'Tuning',
  description: 'Edit the distance-to-speed shot table, record rows from live values, chart it, try it live, keep it on the robot, and write it to code.',
  defaultSize: { w: 9, h: 7 },
  minSize: { w: 4, h: 4 },
  icon: 'clipboard',
  defaultConfig: () => ({ ...SHOT_TABLE_DEFAULTS }),
  fit: (t) => (/range/i.test(t.name) && /shoot/i.test(t.name) ? 3 : 0),
  component: ShotTableWidget,
  settings: ShotTableSettings,
};
