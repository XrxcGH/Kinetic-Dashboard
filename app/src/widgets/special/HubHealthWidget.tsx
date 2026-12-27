// Hub health: one row per REV hub with its input voltage and verdict, current, 5 V rail,
// temperature, bulk read mode, firmware, and how it is connected (HubTable), and the Motor current bars
// (MotorCurrentTable).  The Hardware page's Hubs card uses both; the Hub health widget shows the compact list (name,
// input, current, temperature, state), a firmware note with the "Update with REV Hardware Client 2" hand-off when a hub
// is below 1.8.2 or the hubs differ, and, when chosen, the motor current.  A visible card or widget asks for hub readings at 1 Hz
// (components/diag/useHubSampling.ts); the widget's one control is Hub readings, hub readings only.
// Every state is an icon and words, never color alone.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { hubTopic, type DeviceInfo, type HubTopicProp } from '@shared/protocol';
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { useRobot } from '../../robot/store';
import { activeOpModeName, useOldSince, useRobotLive } from '../../robot/selectors';
import { useHwMonitor } from '../../robot/hw';
import { LIVE_READINGS_COST } from './HardwareMonitorWidget';
import { useDiagFaults } from '../../robot/diagFaults';
import { blinkText, hasHubReadings, hubFirmwareStatus, hubRows, hubVerdict, motorCurrentBars, oneDecimal, type HubFirmwareStatus, type HubRow, type HubVerdict } from '../../robot/hubs';
import { BATTERY_TEXT, MOTOR_BAR_MAX_A } from '../../robot/powerLimits';
import { formatVolts } from '../../robot/format';
import { useDiagSettings } from '../../lib/appSettings';
import { formatNumber } from '../../lib/format';
import { useBoxSize } from '../../components/diag/useBoxSize';
import { Row } from '../../components/pickers';
import { InlineState } from '../../components/panelKit';
import { WidgetState } from '../basic/common';
import { HUB_LIMITS_TITLE, HubLedHelpButton } from '../../components/diag/HubLedHelp';
import { Switch } from '../../components/Switch';
import { Rhc2Handoff } from '../../components/diag/Rhc2Handoff';
import { useHubSampling } from '../../components/diag/useHubSampling';
import { hubLinkText } from '../../robot/deviceLinks';
import {
  BULK_SET_BY_OPMODE,
  bulkModeActive,
  firmwareNote,
  firmwareWarnings,
  hubTopicNames,
  motorCurrentTopics,
  NOT_REPORTED_AFTER_MS,
  NOT_REPORTED_TEXT,
  valuesOf,
} from '../../components/diag/diagSample';
import '../../components/panelKit.css';
import '../../components/diag/diag.css';

const NO_DEVICES: DeviceInfo[] = [];

// ------------------------------------------------------------------------------------------------ data

/** The device list, the hub rows with device readings, and the hub topic values (re-rendered only when one changes). */
function useHubData() {
  const devices = useRobot((s) => s.devices?.devices ?? NO_DEVICES);
  const names = useMemo(() => hubTopicNames(devices), [devices]);
  const raw = useTopicValues(names);
  const values = useMemo(() => valuesOf(names, raw), [names, raw]);
  const rows = useMemo(() => hubRows(devices, values), [devices, values]);
  return { devices, rows, old: useOldSince(names) != null };
}

/** true once hub readings have been arriving for NOT_REPORTED_AFTER_MS (a missing reading then is not reported). */
function useReadingsSettled(has: boolean): boolean {
  const since = useRef<number | null>(null);
  const [, tick] = useState(0);
  if (!has) since.current = null;
  else if (since.current == null) since.current = Date.now();
  const settled = since.current != null && Date.now() - since.current >= NOT_REPORTED_AFTER_MS;
  useEffect(() => {
    if (since.current == null || settled) return;
    const t = window.setTimeout(() => tick((n) => n + 1), NOT_REPORTED_AFTER_MS - (Date.now() - since.current) + 50);
    return () => window.clearTimeout(t);
  }, [has, settled]);
  return settled;
}

const volts = (v: number) => `${oneDecimal(v)} V`;
const amps = (v: number) => `${oneDecimal(v)} A`;
const smallAmps = (v: number) => `${formatNumber(v, 2)} A`;
const celsius = (v: number) => `${Math.round(v)} °C`;

/** One reading: the value, or "—" while it has not arrived, or "Not reported by this SDK" once it should have. */
function Reading({ row, prop, value, format, missing }: { row: HubRow; prop: HubTopicProp; value: number | null; format(v: number): string; missing(hub: string, prop: HubTopicProp): boolean }) {
  if (value != null) return <span className="mono">{format(value)}</span>;
  if (missing(row.name, prop)) return <span className="hint diag-nr">{NOT_REPORTED_TEXT}</span>;
  return (
    <span className="muted">
      <span aria-hidden>—</span>
      <span className="sr-only">No reading yet</span>
    </span>
  );
}

function hubRole(row: HubRow): string | null {
  if (row.parent == null) return null;
  return row.parent ? 'Parent' : 'Child (RS485)';
}

function Verdict({ v }: { v: { icon: string; text: string; tone: string } }) {
  return (
    <span className={`badge ${v.tone} diag-badge`}>
      <span aria-hidden>{v.icon}</span> {v.text}
    </span>
  );
}

// ------------------------------------------------------------------------------------------------ hub table

/**
 * The hubs: a table on a wide card, one block per hub on a narrow one, and the compact list (name, input, current,
 * temperature, state) for the widget.  It shows its own offline, older-library, and no-hubs states.
 */
export function HubTable({ compact, page }: { compact?: boolean; /** Page-style states (one row) instead of widget states. */ page?: boolean }) {
  const live = useRobotLive();
  const replay = useRobot((s) => s.source === 'replay');
  const hello = useRobot((s) => s.hello);
  const devicesListed = useRobot((s) => s.devices != null);
  const topics = useRobot((s) => s.topics);
  const opRunning = useRobot((s) => activeOpModeName(s.opModeState) != null);
  const faults = useDiagFaults((s) => s.faults);
  const { devices, rows, old } = useHubData();
  const settled = useReadingsSettled(hasHubReadings(rows));
  const status = useMemo(() => hubFirmwareStatus(devices), [devices]);
  // Not reported by this SDK: no hub at all has the reading once readings have been arriving for a while (a hub that
  // stopped responding has no readings either, but that is the hub, not the SDK).
  const reportedBySome = (prop: HubTopicProp) => rows.some((r) => topics[hubTopic(r.name, prop)] != null);
  const missing = (_hub: string, prop: HubTopicProp) => settled && !reportedBySome(prop);

  const state = (kind: 'offline' | 'waiting' | 'empty' | 'error', title: string, hint: string) =>
    page ? <InlineState kind={kind} title={title} hint={hint} icon={kind === 'empty' ? 'list' : undefined} what="its hubs" /> : <WidgetState kind={kind} title={title} hint={hint} compact={compact} />;

  if (!live) return state('offline', 'Waiting for the robot', 'Connect to the robot, or replay a recording, to see its hubs.');
  if (hello && !hello.features.diag && !replay)
    return state('error', 'No hub readings from this robot', 'The robot did not report hub readings. Update the Kinetic library in your project.');
  if (!devicesListed) return state('waiting', 'Waiting for the device list', 'The hubs show as soon as the robot lists its configuration.');
  if (!rows.length)
    return state(
      'empty',
      'No hubs in this configuration',
      'The active configuration lists no REV hub, for example the simulator without hubs or a phone Robot Controller without an Expansion Hub.',
    );

  const brownoutAt = (hub: string) => faults.find((f) => f.kind === 'brownout' && f.what === hub)?.at ?? null;
  // An old reading keeps its warning, but it is never "Good".
  const verdict = (r: HubRow): HubVerdict => {
    const v = hubVerdict(r, opRunning, brownoutAt(r.name));
    return old && (v.id === 'good' || v.id === 'underLoad') ? { ...v, icon: BATTERY_TEXT.old.icon, text: BATTERY_TEXT.old.word, tone: BATTERY_TEXT.old.tone } : v;
  };

  if (compact) {
    const firmware = firmwareWarnings(status);
    return (
      <>
        <ul className="diag-hub-list" aria-label="Hub health">
          {rows.map((r) => {
            const v = verdict(r);
            return (
              <li key={r.name} className="diag-hub-item">
                <div className="diag-hub-item-head">
                  <span className="diag-hub-name" title={r.name}>
                    {r.name}
                  </span>
                  <Verdict v={v} />
                </div>
                {r.notResponding && <HubLedHelpButton small label="LED codes" ariaLabel={`LED codes: ${r.name} is not responding`} className="diag-hub-item-led" />}
                <div className="diag-hub-item-vals">
                  <span>
                    <span className="hint">Input </span>
                    <Reading row={r} prop="inputV" value={r.inputV} format={formatVolts} missing={missing} />
                  </span>
                  <span>
                    <span className="hint">Current </span>
                    <Reading row={r} prop="currentA" value={r.currentA} format={amps} missing={missing} />
                  </span>
                  <span>
                    <span className="hint">Temp. </span>
                    <Reading row={r} prop="tempC" value={r.tempC} format={celsius} missing={missing} />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        {firmware.length > 0 && (
          <div className="sp-warn" data-firmware-note>
            <span aria-hidden>!</span>
            <span className="diag-stack">
              {/* The live region holds only the words; the button sits outside it, so a screen reader announces the warning, not the button. */}
              <span className="diag-stack" role="status">
                {firmware.map((w) => (
                  <span key={w.text}>{w.text}</span>
                ))}
              </span>
              <Rhc2Handoff small />
            </span>
          </div>
        )}
      </>
    );
  }

  return <HubGrid rows={rows} status={status} opRunning={opRunning} verdict={verdict} old={old} missing={missing} />;
}

/** The Hubs card's table is used from this width of the card (CSS px); narrower, one block per hub. */
const HUB_TABLE_MIN_PX = 780;

interface HubGridProps {
  rows: readonly HubRow[];
  status: HubFirmwareStatus;
  opRunning: boolean;
  verdict(row: HubRow): HubVerdict;
  /** The readings are not live. */
  old: boolean;
  missing(hub: string, prop: HubTopicProp): boolean;
}

/**
 * The Hubs card's hubs: a table on a wide card, one block per hub (a list of name and value pairs) on a narrow one.  The
 * table never scrolls sideways: when it does not fit (a long hub name or serial, a larger UI scale), the blocks are
 * used up to that width.  The box is measured whenever it mounts (a callback ref), also when HubTable showed a state
 * first.
 */
function HubGrid({ rows, status, opRunning, verdict, old, missing }: HubGridProps) {
  const [boxRef, size] = useBoxSize<HTMLDivElement>();
  const tableRef = useRef<HTMLDivElement>(null);
  // the widest card width at which the table did not fit; the blocks are used up to there
  const [overflowAt, setOverflowAt] = useState(0);
  const wide = size.width >= HUB_TABLE_MIN_PX && size.width > overflowAt;
  useLayoutEffect(() => {
    const box = tableRef.current;
    if (wide && box && box.scrollWidth > box.clientWidth + 1) setOverflowAt(size.width);
  });
  const hubCell = (r: HubRow) => {
    const role = hubRole(r);
    const blink = blinkText(r.address, r.parent);
    return (
      <div className="diag-hub-id">
        <span className="diag-hub-name" title={r.name}>
          {r.name}
        </span>
        <span className="hint">{[role, r.address != null ? `Address ${r.address}` : null, blink].filter(Boolean).join(' · ') || 'Not reported'}</span>
        {r.notResponding && <HubLedHelpButton small label="LED codes" ariaLabel={`LED codes: ${r.name} is not responding`} />}
      </div>
    );
  };
  const inputCell = (r: HubRow) => (
    <div className="diag-stack">
      <Reading row={r} prop="inputV" value={r.inputV} format={formatVolts} missing={missing} />
      {r.minInputV != null && <span className="hint">Min {formatVolts(r.minInputV)} since INIT</span>}
      <Verdict v={verdict(r)} />
    </div>
  );
  const currentCell = (r: HubRow) => (
    <div className="diag-stack" title={HUB_LIMITS_TITLE}>
      <Reading row={r} prop="currentA" value={r.currentA} format={amps} missing={missing} />
      {r.gpioA != null && <span className="hint diag-nowrap">GPIO {smallAmps(r.gpioA)}</span>}
      {r.i2cA != null && <span className="hint diag-nowrap">I2C {smallAmps(r.i2cA)}</span>}
    </div>
  );
  // Each OpMode sets its own bulk read mode (the SDK resets the hubs to OFF for every OpMode): OFF is only worth a warning
  // while an OpMode is in INIT or running.
  const bulkCell = (r: HubRow) =>
    r.bulkMode ? (
      !bulkModeActive(opRunning) ? (
        <span className="hint" title={`Now ${r.bulkMode}. Each OpMode sets its own bulk read mode when it starts.`}>
          {BULK_SET_BY_OPMODE}
        </span>
      ) : r.bulkMode === 'OFF' ? (
        <span className="badge warn diag-badge" title="Each read costs one hub command. The FTC community guide (gm0) recommends AUTO.">
          <span aria-hidden>!</span> OFF
        </span>
      ) : (
        <span className="mono">{r.bulkMode}</span>
      )
    ) : missing(r.name, 'bulkMode') ? (
      <span className="hint diag-nr">{NOT_REPORTED_TEXT}</span>
    ) : (
      <span className="muted">—</span>
    );
  const firmwareCell = (r: HubRow) => {
    const fw = status.hubs.find((h) => h.name === r.name);
    const note = firmwareNote(status, r.name);
    const link = hubLinkText(r, rows);
    return (
      <div className="diag-stack">
        <span className="mono">{fw?.version?.text ?? r.firmware ?? '—'}</span>
        {note && <Verdict v={note} />}
        {link?.kind === 'serial' && (
          <span className="hint">
            Serial <span className="mono diag-serial">{link.serial}</span>
          </span>
        )}
        {link?.kind === 'text' && <span className="hint">{link.text}</span>}
      </div>
    );
  };

  return (
    <div ref={boxRef} className={`diag-hubs ${old ? 'is-old' : ''}`}>
      {wide ? (
        <div ref={tableRef} className="table-box">
          <table className="table diag-hub-table" aria-label="Hubs">
            <thead>
              <tr>
                <th scope="col">Hub</th>
                <th scope="col">Input</th>
                <th scope="col">5 V rail</th>
                <th scope="col" title={HUB_LIMITS_TITLE}>
                  Current
                </th>
                <th scope="col">Temp.</th>
                <th scope="col">Bulk reads</th>
                <th scope="col">Firmware</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <td>{hubCell(r)}</td>
                  <td className="diag-col-input">{inputCell(r)}</td>
                  <td>
                    <Reading row={r} prop="auxV" value={r.auxV} format={volts} missing={missing} />
                  </td>
                  <td>{currentCell(r)}</td>
                  <td>
                    <Reading row={r} prop="tempC" value={r.tempC} format={celsius} missing={missing} />
                  </td>
                  <td>{bulkCell(r)}</td>
                  <td>{firmwareCell(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="diag-hub-cards" aria-label="Hubs">
          {rows.map((r) => (
            <li key={r.name} className="diag-hub-card">
              {hubCell(r)}
              <dl className="diag-kv">
                <div>
                  <dt>Input</dt>
                  <dd>{inputCell(r)}</dd>
                </div>
                <div>
                  <dt>5 V rail</dt>
                  <dd>
                    <Reading row={r} prop="auxV" value={r.auxV} format={volts} missing={missing} />
                  </dd>
                </div>
                <div>
                  <dt>Current</dt>
                  <dd>{currentCell(r)}</dd>
                </div>
                <div>
                  <dt>Temperature</dt>
                  <dd>
                    <Reading row={r} prop="tempC" value={r.tempC} format={celsius} missing={missing} />
                  </dd>
                </div>
                <div>
                  <dt>Bulk reads</dt>
                  <dd>{bulkCell(r)}</dd>
                </div>
                <div>
                  <dt>Firmware</dt>
                  <dd>{firmwareCell(r)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ motor current

/** The highest monitor rate at which the robot still reads each motor's current. */
const MOTOR_CURRENT_MAX_HZ = 5;

/**
 * One bar per motor, grouped by hub and sorted by port, on a 0 to 10 A scale with a marker at the "Motor current warning" setting.
 * A motor above the setting on two readings in a row gets an "Over-current" chip (the latched fault).  Shown while
 * the Hardware page's Device readings run at 5 Hz or slower; otherwise a hint says so, with a button that turns them on
 * at 5 Hz in place and their cost beside it.  With `page` (the Hardware page itself) the hint also points to the
 * control at the top of the page instead of naming the page.
 */
export function MotorCurrentTable({
  title,
  page,
}: {
  /** A heading over the bars or the hint (the Hubs card). */
  title?: string;
  /** Shown on the Hardware page, where its Device readings control is. */
  page?: boolean;
}) {
  const live = useRobotLive();
  const replay = useRobot((s) => s.source === 'replay');
  const devices = useRobot((s) => s.devices?.devices ?? NO_DEVICES);
  const { enabled, hz, busy } = useHwMonitor();
  const { motorWarnAmps } = useDiagSettings();
  const faults = useDiagFaults((s) => s.faults);
  const names = useMemo(() => motorCurrentTopics(devices), [devices]);
  const raw = useTopicValues(names);
  const values = useMemo(() => valuesOf(names, raw), [names, raw]);
  const old = useOldSince(names) != null;
  const groups = useMemo(() => motorCurrentBars(devices, values, motorWarnAmps), [devices, values, motorWarnAmps]);
  if (!live || !names.length) return null;
  const withTitle = (node: ReactNode) =>
    title ? (
      <div className="sp-col" style={{ gap: 8 }}>
        <h3 className="sp-section-title">{title}</h3>
        {node}
      </div>
    ) : (
      node
    );
  const any = groups.some((g) => g.bars.some((b) => b.amps != null));
  const reading = replay || (enabled && hz <= MOTOR_CURRENT_MAX_HZ);
  if (!reading && !any) {
    const fast = enabled && hz > MOTOR_CURRENT_MAX_HZ;
    // The button turns the Hardware page's Device readings on at 5 Hz right here (also while an OpMode runs); the note
    // names what they cost.
    return withTitle(
      <div className="sp-note diag-motor-hint">
        <span aria-hidden>ⓘ</span>
        <span className="sp-col" style={{ gap: 6, alignItems: 'flex-start' }}>
          <span>
            {fast
              ? `Motor current shows at ${MOTOR_CURRENT_MAX_HZ} Hz or slower. Device readings run at ${hz} Hz now.`
              : page
                ? `Motor current needs Device readings at ${MOTOR_CURRENT_MAX_HZ} Hz or slower, here or at the top of this page.`
                : `Motor current needs the Hardware page's Device readings at ${MOTOR_CURRENT_MAX_HZ} Hz or slower.`}
          </span>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px' }}>
            <button type="button" className="btn small" disabled={busy} onClick={() => void useHwMonitor.getState().set(true, MOTOR_CURRENT_MAX_HZ)}>
              {fast ? `Slow device readings to ${MOTOR_CURRENT_MAX_HZ} Hz` : `Turn on device readings (${MOTOR_CURRENT_MAX_HZ} Hz)`}
            </button>
            <span className="hint">{LIVE_READINGS_COST}</span>
          </span>
        </span>
      </div>
    );
  }
  const markerPct = Math.min(100, Math.max(0, (motorWarnAmps / MOTOR_BAR_MAX_A) * 100));
  return withTitle(
    <div className={`diag-motors ${old ? 'is-old' : ''}`} style={{ ['--diag-mark' as string]: `${markerPct}%` }}>
      {groups.map((g) => (
        <div key={g.hub ?? '?'} className="diag-motor-group" role="group" aria-label={g.hub ?? 'Hub not reported'}>
          <h4 className="diag-motor-hub">{g.hub ?? 'Hub not reported'}</h4>
          {g.bars.map((b) => {
            const tripped = faults.some((f) => f.kind === 'overCurrent' && f.what === b.name);
            return (
              <div key={b.name} className="diag-motor-row">
                <span className="diag-motor-name" title={b.name}>
                  <span className="mono">{b.name}</span>
                  {b.port != null && <span className="hint"> port {b.port}</span>}
                </span>
                <span className={`diag-bar ${b.above ? 'above' : ''}`} aria-hidden>
                  <span className="diag-bar-fill" style={{ width: `${(b.frac * 100).toFixed(1)}%` }} />
                  <span className="diag-bar-mark" />
                </span>
                <span className="diag-motor-val">
                  <span className="mono">{b.amps != null ? amps(b.amps) : '—'}</span>
                  {b.above && !tripped && (
                    <span className="badge warn diag-badge">
                      <span aria-hidden>!</span> Above {oneDecimal(motorWarnAmps)} A
                    </span>
                  )}
                  {tripped && (
                    <span className="badge err diag-badge">
                      <span aria-hidden>✕</span> Over-current
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      ))}
      <p className="hint diag-motor-scale">
        Bars run from 0 to {MOTOR_BAR_MAX_A} A. The line marks the warning at {oneDecimal(motorWarnAmps)} A (Settings &gt; Network &gt; Robot health).
      </p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ widget

export interface HubHealthConfig {
  showMotors: boolean;
}

export const HUB_HEALTH_DEFAULTS: HubHealthConfig = { showMotors: false };

function HubHealthWidget({ config: raw }: WidgetProps<HubHealthConfig>) {
  const config = { ...HUB_HEALTH_DEFAULTS, ...raw };
  const ref = useRef<HTMLDivElement>(null);
  const { live, setLive } = useHubSampling(ref, 'hubHealthWidget');
  const robotLive = useRobotLive();
  return (
    <div ref={ref} className={`sp-col sp-fill diag-widget ${robotLive ? '' : 'ws-host'}`}>
      {robotLive && (
        <div className="diag-widget-bar">
          <Switch checked={live} onChange={setLive} label="Hub readings" title="Read the hubs once a second while this is on screen" />
        </div>
      )}
      <div className="sp-grow diag-widget-body">
        <HubTable compact />
        {config.showMotors && robotLive && <MotorCurrentTable />}
      </div>
    </div>
  );
}

function HubHealthSettings({ config: raw, setConfig }: WidgetSettingsProps<HubHealthConfig>) {
  const config = { ...HUB_HEALTH_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Motor current">
        <label className="checkbox">
          <input type="checkbox" checked={config.showMotors} onChange={(e) => setConfig({ showMotors: e.target.checked })} /> Show each motor's current under the hubs
        </label>
      </Row>
    </div>
  );
}

export const hubHealthWidget: WidgetDefinition<HubHealthConfig> = {
  type: 'hubHealth',
  name: 'Hub health',
  category: 'Robot',
  description: 'Each REV hub: input voltage with a plain verdict, current, temperature, and state. Optional motor current.',
  defaultSize: { w: 4, h: 3 },
  minSize: { w: 3, h: 3 },
  icon: 'cpu',
  defaultConfig: () => ({ ...HUB_HEALTH_DEFAULTS }),
  fit: (t) => (/^HW\/[^/]+\/(inputV|minInputV|currentA|tempC|notResponding)$/.test(t.name) ? 3 : 0),
  component: HubHealthWidget,
  settings: HubHealthSettings,
};
