// Shot table widget: edits a double[][] {distance_in, speed_tps} tunable (by default the first one named SHOT_TABLE),
// charts it with the robot's interpolation, marks the live range and speeds, records rows from the robot's live
// values, sends them live, saves them on the robot, and writes them back into the code.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TunableField } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useRobot } from '../../robot/store';
import { notify } from '../../components/toast';
import { findShotTable } from '../../robot/discover';
import {
  checkRows, inRange, isSorted, recordRow, rowsToJava, rowsToValue, sortRows, useShotDrafts, velocityAt, type ShotRow,
} from '../../tuning/shotTable';
import { useWriteToCode } from '../../tuning/writeCode';
import { useOpenSettings, useTopicValues } from '../../dashboard/widgetEnv';
import { shortName, WidgetState } from '../basic/common';
import { useShooterTopic } from '../../tuning/shooterTopics';
import { NumberInput, Row, TopicInput, TunablePicker } from '../../components/pickers';
import { monoFont, palette, prepCanvas, uiFont, useCanvasLoop, useElementSize, useStyleVersion, withAlpha } from '../../lib/canvas';
import { fx, num } from '../../lib/num';
import { errorText } from '../../lib/text';
import { Icon } from '../../components/panelKit';
import '../../components/panelKit.css';

export interface ShotTableConfig {
  /** null = automatic: the first tunable named SHOT_TABLE. */
  tunableId: string | null;
  rangeTopic: string;
  targetTopic: string;
  actualTopic: string;
  /** Robot button pressed together with "Record row" (so the robot logs it too) when pressRobotButton is on. */
  recordButtonTopic: string;
  pressRobotButton: boolean;
  minSpeed: number;
  maxSpeed: number;
  /** "Record row" replaces the nearest row when it is closer than this (in); otherwise it adds a row. */
  replaceWithin: number;
  showChart: boolean;
}

export const SHOT_TABLE_DEFAULTS: ShotTableConfig = {
  tunableId: null,
  rangeTopic: 'Shooter/RangeIn',
  targetTopic: 'Shooter/TargetTps',
  actualTopic: 'Shooter/VelocityTps',
  recordButtonTopic: 'Shooter/Record row',
  pressRobotButton: false,
  minSpeed: 200,
  maxSpeed: 2800,
  replaceWithin: 1.0,
  showChart: true,
};

/** Everything about the bound shot table: robot value, shared draft, and the actions. */
export function useShotTable(raw: ShotTableConfig) {
  const merged = { ...SHOT_TABLE_DEFAULTS, ...raw };
  // Still on the built-in Shooter/ names and this robot has none of them: read its own range and speed topics.
  const range = useShooterTopic(merged.rangeTopic, SHOT_TABLE_DEFAULTS.rangeTopic, 'range');
  const target = useShooterTopic(merged.targetTopic, SHOT_TABLE_DEFAULTS.targetTopic, 'target');
  const actual = useShooterTopic(merged.actualTopic, SHOT_TABLE_DEFAULTS.actualTopic, 'actual');
  const config = { ...merged, rangeTopic: range.name, targetTopic: target.name, actualTopic: actual.name };
  const byId = useRobot((s) => s.tunableById);
  const field: TunableField | undefined = config.tunableId ? byId[config.tunableId] : findShotTable(byId);
  const id = field?.id ?? config.tunableId ?? '';
  const draft = useShotDrafts((s) => (id ? s.drafts[id] : undefined));
  const robotValue = field?.value;
  useEffect(() => {
    if (id && field) useShotDrafts.getState().sync(id, robotValue);
  }, [id, field, robotValue]);
  const rows = draft?.rows ?? [];
  const sorted = useMemo(() => (isSorted(rows) ? rows : sortRows(rows.filter((r) => Number.isFinite(r.d) && Number.isFinite(r.v)))), [rows]);
  const problems = useMemo(() => checkRows(rows, config.minSpeed, config.maxSpeed), [rows, config.minSpeed, config.maxSpeed]);
  const hasErrors = problems.some((p) => p.level === 'err');

  function setRows(next: ShotRow[], flash = -1) {
    if (id) useShotDrafts.getState().setRows(id, next, flash);
  }

  async function send(): Promise<boolean> {
    if (!field) return false;
    if (field.readOnly) {
      notify(`${field.name} is read-only on the robot: ${field.readOnlyReason ?? 'it cannot be changed live.'}`, 'err');
      return false;
    }
    if (hasErrors) {
      notify('Fix the red problems in the table first (the robot would refuse it).', 'err');
      return false;
    }
    const value = rowsToValue(sortRows(rows));
    try {
      const r = await useRobot.getState().tune(field.id, value);
      if (!r.ok) throw new Error(r.error || 'refused');
      useShotDrafts.getState().reset(field.id, value);
      notify(`Sent ${rows.length} rows to the robot (live, not saved yet).`, 'ok');
      return true;
    } catch (e) {
      notify(`Send failed: ${errorText(e)}`, 'err');
      return false;
    }
  }

  async function save() {
    if (!field) return;
    if (draft?.dirty && !(await send())) return;
    try {
      const r = await useRobot.getState().tuneSave([field.id]);
      if (!r.ok) throw new Error(r.error || 'refused');
      notify('Saved on the robot. It is used at every robot start until you revert it.', 'ok');
    } catch (e) {
      notify(`Save failed: ${errorText(e)}`, 'err');
    }
  }

  /** Records {current range, current target speed}; returns what was recorded or null. */
  function record(): { d: number; v: number; actual?: number; index: number; replaced: boolean } | null {
    const st = useRobot.getState();
    const d = num(st.values[config.rangeTopic]);
    const v = num(st.values[config.targetTopic]);
    if (d == null || v == null) {
      notify(`Need live values for ${config.rangeTopic} and ${config.targetTopic} to record a row.`, 'warn');
      return null;
    }
    if (!id) {
      notify('No shot table tunable found. Pick one in the widget settings.', 'warn');
      return null;
    }
    if (!(v > 0)) {
      notify('The target speed is 0. Spin the flywheel up to the speed that scores, then record.', 'warn');
      return null;
    }
    const res = recordRow(rows, d, v, config.replaceWithin);
    setRows(res.rows, res.index);
    if (config.pressRobotButton && config.recordButtonTopic && st.topics[config.recordButtonTopic]?.writable) {
      st.setTopic(config.recordButtonTopic, true).catch(() => undefined);
    }
    return { d: res.rows[res.index].d, v: res.rows[res.index].v, actual: num(st.values[config.actualTopic]), index: res.index, replaced: res.replaced };
  }

  return { config, field, id, draft, rows, sorted, problems, hasErrors, setRows, send, save, record };
}

/** Why there is no table to edit: offline, or no double[][] tunable named SHOT_TABLE (or the chosen one) on the robot. */
function NoShotTable({ tunableId, onSettings, page }: { tunableId: string | null; onSettings?: () => void; page?: boolean }) {
  const connected = useRobot((s) => s.status === 'connected');
  const cardSettings = useOpenSettings();
  const openSettings = onSettings ?? cardSettings;
  // On a page (no card around it) the state gets a box of its own.
  const box = page ? { height: 220 } : undefined;
  if (!connected)
    return (
      <div className="sp-fill ws-host" style={box}>
        <WidgetState kind="offline" hint="Connect to the robot to edit its shot table." />
      </div>
    );
  return (
    <div className="sp-fill ws-host" style={box}>
      <WidgetState
        kind="missing"
        icon="list"
        title={tunableId ? `${tunableId.split('.').pop()} isn't on this robot` : 'No shot table on this robot'}
        hint={
          tunableId
            ? `The robot has no tunable ${tunableId}. Pick another table in the settings.`
            : 'Make a double[][] of distance and speed rows named SHOT_TABLE tunable, or pick your table in the settings.'
        }
        action={openSettings ? { label: 'Choose table', onClick: openSettings, icon: 'gear' } : null}
      />
    </div>
  );
}

/** One line under the live strip when a topic Record row needs is not on this robot. */
function ShotTopicsNote({ rangeTopic, targetTopic }: { rangeTopic: string; targetTopic: string }) {
  const missing = useRobot((s) => {
    if (!s.topicsListed || s.source !== 'live') return '';
    const out: string[] = [];
    for (const t of [rangeTopic, targetTopic]) if (t && !(t in s.topics) && s.values[t] === undefined) out.push(t);
    return out.join('\n');
  });
  if (!missing) return null;
  const names = missing.split('\n');
  return (
    <WidgetState
      kind="missing"
      compact
      title={names.length > 1 ? `${shortName(names[0])} and ${shortName(names[1])} aren't published` : `${shortName(names[0])} isn't published`}
      hint={`Record row needs the live range and target speed. Pick your topics for ${names.join(' and ')} in the settings.`}
    />
  );
}

export function ShotTableEditor({
  config: raw,
  onSettings,
  page,
}: {
  config: ShotTableConfig;
  setConfig?(p: Partial<ShotTableConfig>): void;
  /** Opens the shot table settings (pages); on a dashboard card the card's own settings are used. */
  onSettings?: () => void;
  /** On a page: the empty state gets a box of its own. */
  page?: boolean;
}) {
  const st = useShotTable(raw);
  const { config, field, rows, sorted, problems, draft } = st;
  const wc = useWriteToCode();
  const [boxRef, box] = useElementSize<HTMLDivElement>();
  const [busy, setBusy] = useState<'' | 'send' | 'save'>('');
  // narrow subscription: re-render only when the nearest row changes (not at 50 Hz)
  const nearIdx = useRobot((state) => {
    const range = num(state.values[config.rangeTopic]);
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
  const narrow = box.width < 400;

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

  const update = (i: number, patch: Partial<ShotRow>) => st.setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const addRow = () => {
    const last = sorted[sorted.length - 1];
    const d = last ? last.d + 5 : 36;
    const v = last ? Math.round(velocityAt(sorted, d)) : 1200;
    st.setRows([...rows, { d, v }], rows.length);
  };
  const sortedNow = isSorted(rows);
  const rowErr = new Set(problems.filter((p) => p.row >= 0 && p.level === 'err').map((p) => p.row));

  return (
    <div ref={boxRef} className="sp-fill">
      <div className={`sp-col ${narrow ? 'sp-bleed' : 'sp-fill'}`} style={{ gap: 10 }}>
        <div className="sp-toolbar">
          <span className="mono sp-ellipsis" title={field.id} style={{ fontWeight: 700, maxWidth: narrow ? '100%' : '34%' }}>
            {field.name}
          </span>
          {draft?.dirty ? (
            <span className="badge warn" title="The rows here differ from the robot's. Send live to try them.">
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
              if (r) notify(`${r.replaced ? 'Replaced' : 'Added'} row {${r.d.toFixed(1)}, ${r.v.toFixed(0)}}. Send live to use it.`, 'ok');
            }}
            title={`Take the current range (${config.rangeTopic}) and target speed (${config.targetTopic}) as a row`}
          >
            <Icon name="record" size={13} /> Record row
          </button>
          <button className={`btn small go ${busy === 'send' ? 'busy' : ''}`} disabled={!draft?.dirty || !!busy || st.hasErrors || field.readOnly} onClick={() => run('send')} title="Send these rows to the robot now (live)">
            <Icon name="send" size={14} /> Send live
          </button>
          <button className={`btn small ${busy === 'save' ? 'busy' : ''}`} disabled={!!busy || field.readOnly} onClick={() => run('save')} title="Keep these rows on the robot across restarts">
            <Icon name="save" size={14} /> Save on robot
          </button>
          <button
            className={`btn small ${wc.busy ? 'busy' : ''}`}
            disabled={wc.busy || st.hasErrors}
            onClick={() => wc.start([{ field, value: rowsToValue(sortRows(rows)) }])}
            title="Write these rows into the Java source (shows the change first)"
          >
            <Icon name="code" size={14} /> Write to code
          </button>
          {draft?.dirty && (
            <button className="btn small ghost" onClick={() => useShotDrafts.getState().reset(field.id, field.value)} title="Throw away the draft and show the robot's rows">
              <Icon name="undo" size={14} /> Revert
            </button>
          )}
        </div>

        <ShotLive config={config} rows={sorted} />
        <ShotTopicsNote rangeTopic={config.rangeTopic} targetTopic={config.targetTopic} />

        <div style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', gap: 12, flex: narrow ? 'none' : 1, minHeight: 0, minWidth: 0 }}>
          <div className="sp-col" style={narrow ? { flex: 'none' } : { flex: '0 0 auto', width: 'clamp(244px, 38%, 328px)', overflow: 'auto', padding: 4, margin: -4 }}>
            <div className="table-box" style={narrow ? { maxHeight: 264 } : { flex: '1 1 auto', minHeight: 96 }}>
              <table className="table sp-edit-table" aria-label="Shot table rows">
                <thead>
                  <tr>
                    <th style={{ width: 30 }}>#</th>
                    <th>Distance (in)</th>
                    <th>Speed (ticks/s)</th>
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
                      title={i === nearIdx ? 'Closest row to the live range' : undefined}
                    >
                      <td className="muted mono">{i + 1}</td>
                      <td>
                        <NumberInput className={`sp-cell-input ${rowErr.has(i) ? 'bad' : ''}`} value={r.d} onChange={(v) => update(i, { d: v })} step={0.5} width="100%" title="Distance (in)" ariaLabel={`Row ${i + 1} distance (in)`} />
                      </td>
                      <td>
                        <NumberInput className={`sp-cell-input ${rowErr.has(i) ? 'bad' : ''}`} value={r.v} onChange={(v) => update(i, { v })} step={10} width="100%" title="Speed (ticks/s)" ariaLabel={`Row ${i + 1} speed (ticks/s)`} />
                      </td>
                      <td>
                        <button className="btn ghost small icon" aria-label={`Delete row ${i + 1}`} title="Delete row" onClick={() => st.setRows(rows.filter((_, k) => k !== i))}>
                          <Icon name="x" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={4} className="muted" style={{ textAlign: 'center', padding: '14px 8px' }}>
                        No rows yet. Add one, or record one from the live values.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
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
                title="Copy the rows as Java ({30.0, 1150.0}, ...)"
              >
                <Icon name="copy" size={14} /> Copy as Java
              </button>
            </div>
            {problems.length > 0 && (
              <ul className="col" style={{ gap: 4, margin: 0, padding: 0, listStyle: 'none', flex: 'none' }} aria-label="Problems">
                {problems.map((p, i) => (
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
            <div style={narrow ? { flex: 'none', height: 220, minWidth: 0 } : { flex: 1, minWidth: 0, minHeight: 0 }}>
              <ShotChart rows={sorted} rangeTopic={config.rangeTopic} targetTopic={config.targetTopic} actualTopic={config.actualTopic} />
            </div>
          )}
        </div>
      </div>
      {wc.dialog}
    </div>
  );
}

/** Live range and speeds (its own component so only this line re-renders at the data rate). */
function ShotLive({ config, rows }: { config: ShotTableConfig; rows: ShotRow[] }) {
  // One throttled subscription (the widget's update period) for the three fast topics.
  const [rangeRaw, targetRaw, actualRaw] = useTopicValues([config.rangeTopic, config.targetTopic, config.actualTopic]);
  const range = num(rangeRaw);
  const target = num(targetRaw);
  const actual = num(actualRaw);
  const tableV = range != null ? velocityAt(rows, range) : NaN;
  const inside = range != null && rows.length > 0 ? inRange(rows, range) : null;
  return (
    <div className="sp-strip" aria-label="Live shooter values">
      <span className="kv1">
        Range <b>{fx(range)}</b> in
      </span>
      <span className="kv1" title="Speed the table gives for this range (same math as the robot)">
        Table <b>{fx(tableV, 0)}</b>
      </span>
      <span className="kv1">
        Target <b>{fx(target, 0)}</b>
      </span>
      <span className="kv1">
        Actual <b>{fx(actual, 0)}</b> ticks/s
      </span>
      {inside != null && <span className={`badge ${inside ? 'ok' : 'warn'}`}>{inside ? '✓ Inside table' : '▲ Outside table (clamped)'}</span>}
    </div>
  );
}

/** Speed vs distance: rows, the robot's interpolation (flat beyond the ends), live range and speeds. */
export function ShotChart({ rows, rangeTopic, targetTopic, actualTopic }: { rows: ShotRow[]; rangeTopic: string; targetTopic: string; actualTopic: string }) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const topicsRef = useRef({ rangeTopic, targetTopic, actualTopic });
  topicsRef.current = { rangeTopic, targetTopic, actualTopic };

  const markDirty = useCanvasLoop(() => {
    const c = canvasRef.current;
    const { width: sw, height: sh } = sizeRef.current;
    if (!c || sw < 20 || sh < 20) return;
    // Lay out in the canvas's own CSS px; the backing store follows its size on screen (larger under a browser's CSS
    // zoom from the UI scale), so the labels grow with the UI scale like the rest of the page.
    const w = c.clientWidth || sw;
    const h = c.clientHeight || sh;
    const ctx = prepCanvas(c, sw, sh);
    if (!ctx) return;
    if (Math.abs(sw - w) > 0.5 || Math.abs(sh - h) > 0.5) ctx.scale(sw / w, sh / h);
    ctx.clearRect(0, 0, w, h);
    const P = palette();
    const rs = rowsRef.current;
    const vals = useRobot.getState().values;
    const t = topicsRef.current;
    const range = num(vals[t.rangeTopic]);
    const target = num(vals[t.targetTopic]);
    const actual = num(vals[t.actualTopic]);
    const ds = rs.map((r) => r.d);
    const vs = rs.map((r) => r.v);
    if (range != null) ds.push(range);
    // live speeds widen the chart only when they are near the table (not while spinning up from 0)
    const minRow = rs.length ? Math.min(...rs.map((r) => r.v)) : 0;
    if (target != null && target > minRow * 0.6) vs.push(target);
    if (actual != null && actual > minRow * 0.6) vs.push(actual);
    if (!ds.length || !vs.length) {
      ctx.fillStyle = P.muted;
      ctx.font = uiFont(13, 500);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No rows yet', w / 2, h / 2);
      return;
    }
    let d0 = Math.min(...ds);
    let d1 = Math.max(...ds);
    let v0 = Math.min(...vs);
    let v1 = Math.max(...vs);
    const dp = Math.max(4, (d1 - d0) * 0.12);
    const vp = Math.max(50, (v1 - v0) * 0.15);
    d0 -= dp;
    d1 += dp;
    v0 -= vp;
    v1 += vp;
    const L = 54;
    const R = 12;
    const T = 12;
    const B = 34;
    const X = (d: number) => L + ((d - d0) / (d1 - d0)) * (w - L - R);
    const Y = (v: number) => T + (1 - (v - v0) / (v1 - v0)) * (h - T - B);
    // rounded plot area, then grid + axes
    ctx.fillStyle = withAlpha(P.panel, 0.7);
    ctx.strokeStyle = P.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = P.muted;
    ctx.font = monoFont(11);
    const ticks = (a: number, b: number, n: number) => {
      const step = Math.pow(10, Math.floor(Math.log10((b - a) / n)));
      const m = [1, 2, 5, 10].find((k) => (b - a) / (k * step) <= n) ?? 10;
      const s = m * step;
      const out: number[] = [];
      for (let x = Math.ceil(a / s) * s; x <= b; x += s) out.push(x);
      return out;
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const d of ticks(d0, d1, Math.max(2, Math.floor((w - L) / 70)))) {
      ctx.strokeStyle = P.border;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(X(d), T);
      ctx.lineTo(X(d), h - B);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(Math.round(d * 10) / 10), X(d), h - B + 5);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of ticks(v0, v1, Math.max(2, Math.floor((h - T - B) / 36)))) {
      ctx.strokeStyle = P.border;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(L, Y(v));
      ctx.lineTo(w - R, Y(v));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillText(String(Math.round(v)), L - 7, Y(v));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.font = uiFont(11, 500);
    ctx.fillText('Distance (in)', L + (w - L - R) / 2, h - 2);
    // interpolation (clipped to the rounded plot area)
    const accent = P.accent;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(L, T, w - L - R, h - T - B, P.radius);
    ctx.clip();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (rs.length) {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(X(d0), Y(rs[0].v));
      ctx.lineTo(X(rs[0].d), Y(rs[0].v));
      ctx.moveTo(X(rs[rs.length - 1].d), Y(rs[rs.length - 1].v));
      ctx.lineTo(X(d1), Y(rs[rs.length - 1].v));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      rs.forEach((r, i) => (i ? ctx.lineTo(X(r.d), Y(r.v)) : ctx.moveTo(X(r.d), Y(r.v))));
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.strokeStyle = P.bg2;
      ctx.lineWidth = 2;
      for (const r of rs) {
        ctx.beginPath();
        ctx.arc(X(r.d), Y(r.v), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    // live
    if (range != null) {
      const x = X(range);
      ctx.strokeStyle = P.text2;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x, T);
      ctx.lineTo(x, h - B);
      ctx.stroke();
      ctx.setLineDash([]);
      if (rs.length) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, Y(velocityAt(rs, range)), 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = P.bg2;
      ctx.lineWidth = 1.5;
      if (target != null && target > 0) {
        ctx.fillStyle = P.warn;
        const y = Y(target);
        ctx.beginPath();
        ctx.moveTo(x, y - 7);
        ctx.lineTo(x + 7, y);
        ctx.lineTo(x, y + 7);
        ctx.lineTo(x - 7, y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      if (actual != null && actual > 0) {
        ctx.fillStyle = P.alt;
        ctx.beginPath();
        ctx.arc(x, Y(actual), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  });

  useEffect(
    () =>
      useRobot.subscribe((s, p) => {
        const t = topicsRef.current;
        if (s.values[t.rangeTopic] !== p.values[t.rangeTopic] || s.values[t.targetTopic] !== p.values[t.targetTopic] || s.values[t.actualTopic] !== p.values[t.actualTopic]) markDirty();
      }),
    [markDirty],
  );
  useEffect(markDirty, [rows, size.width, size.height, markDirty]);

  useStyleVersion(); // re-render the legend after a theme or team-color change
  const P = palette();
  return (
    <div className="sp-col sp-fill" style={{ gap: 6 }}>
      <div className="sp-plot sp-grow">
        <div ref={ref} className="sp-abs">
          <canvas
            ref={canvasRef}
            className="sp-canvas"
            role="img"
            aria-label={`Shot table chart: ${rows.length} rows from ${rows[0]?.d ?? '-'} to ${rows[rows.length - 1]?.d ?? '-'} in, with the live range and speeds.`}
          />
        </div>
      </div>
      <div className="sp-legend" aria-hidden>
        <span className="item">
          <span className="swatch" style={{ color: P.accent }} />
          Table (robot math)
        </span>
        <span className="item">
          <span className="swatch diamond" style={{ color: P.warn }} />
          Target
        </span>
        <span className="item">
          <span className="swatch dot" style={{ color: P.alt }} />
          Actual
        </span>
      </div>
    </div>
  );
}

function ShotTableWidget({ config, setConfig }: WidgetProps<ShotTableConfig>) {
  return <ShotTableEditor config={config} setConfig={setConfig} />;
}

export function ShotTableSettings({ config: raw, setConfig }: WidgetSettingsProps<ShotTableConfig>) {
  const config = { ...SHOT_TABLE_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Table tunable" hint="A double[][] of {distance_in, speed_tps} rows.">
        <TunablePicker value={config.tunableId} onChange={(v) => setConfig({ tunableId: v })} accept={(f) => f.type === 'double[][]' || f.type === 'int[][]'} autoLabel="(automatic: SHOT_TABLE)" />
      </Row>
      <Row label="Range topic">
        <TopicInput value={config.rangeTopic} onChange={(v) => setConfig({ rangeTopic: v })} />
      </Row>
      <Row label="Target speed topic">
        <TopicInput value={config.targetTopic} onChange={(v) => setConfig({ targetTopic: v })} />
      </Row>
      <Row label="Actual speed topic">
        <TopicInput value={config.actualTopic} onChange={(v) => setConfig({ actualTopic: v })} />
      </Row>
      <Row label="Robot record button" hint="When on, Record row also presses this robot button so the robot logs the row.">
        <div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
          <input type="checkbox" checked={config.pressRobotButton} onChange={(e) => setConfig({ pressRobotButton: e.target.checked })} aria-label="Also press the robot button" />
          <TopicInput value={config.recordButtonTopic} onChange={(v) => setConfig({ recordButtonTopic: v })} />
        </div>
      </Row>
      <Row label="Speed limits (ticks/s)" hint="Rows outside get a warning.">
        <div className="row">
          <NumberInput value={config.minSpeed} onChange={(v) => setConfig({ minSpeed: v })} ariaLabel="Lowest speed (ticks/s)" /> to{' '}
          <NumberInput value={config.maxSpeed} onChange={(v) => setConfig({ maxSpeed: v })} ariaLabel="Highest speed (ticks/s)" />
        </div>
      </Row>
      <Row label="Replace within (in)" hint="Record row replaces the nearest row closer than this; otherwise it adds a row.">
        <NumberInput value={config.replaceWithin} onChange={(v) => setConfig({ replaceWithin: v })} min={0} step={0.5} ariaLabel="Replace within (in)" />
      </Row>
      <Row label="Chart">
        <label className="checkbox">
          <input type="checkbox" checked={config.showChart} onChange={(e) => setConfig({ showChart: e.target.checked })} /> Show the chart
        </label>
      </Row>
    </div>
  );
}

export const shotTableWidget: WidgetDefinition<ShotTableConfig> = {
  type: 'shotTable',
  name: 'Shot table',
  category: 'Tuning',
  description: 'Edit the distance-to-speed shot table, record rows from live values, chart it, send it live, save it, and write it to code.',
  defaultSize: { w: 9, h: 7 },
  minSize: { w: 4, h: 4 },
  icon: '📋',
  defaultConfig: () => ({ ...SHOT_TABLE_DEFAULTS }),
  fit: (t) => (/range/i.test(t.name) && /shoot/i.test(t.name) ? 3 : 0),
  component: ShotTableWidget,
  settings: ShotTableSettings,
};
