// Hardware monitor widget: compact live table of HW/<device>/<prop> topics, with the monitor switch and rate.
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useThrottledTopic } from '../../dashboard/widgetEnv';
import { Switch } from '../../components/Switch';
import { useNamesWithPrefix } from '../../robot/discover';
import { groupHwNames, HW_PREFIX, sortProps, useHwMonitor } from '../../robot/hw';
import { useRobot } from '../../robot/store';
import { useRobotLive } from '../../robot/selectors';
import { Row } from '../../components/pickers';
import { WidgetState } from '../basic/common';
import { fixed } from '../../lib/num';
import '../../components/panelKit.css';

export interface HwMonitorConfig {
  filter: string;
  showControls: boolean;
}

export const HW_MONITOR_DEFAULTS: HwMonitorConfig = { filter: '', showControls: true };

export function HwValue({ name, digits }: { name: string; digits?: number }) {
  const v = useThrottledTopic(name);
  let text = '—';
  if (typeof v === 'number') text = fixed(v, digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2));
  else if (typeof v === 'boolean') text = v ? 'true' : 'false';
  else if (v != null) text = String(v);
  return <span className="mono">{text}</span>;
}

/** The cost of device readings, said once beside the switch (the monitor's hub commands share the bus with the OpMode). */
export const LIVE_READINGS_COST = "Adds to the robot's loop time";

/**
 * The one Device readings control: a switch with its rate beside it (enabled only while on) and the cost in one
 * short line.  The switch is the user's request for every device's readings (scope 'all', robot/hw.ts), the same
 * request as before; the Robot health cards' own Hub readings switch asks for hub readings only.
 * Disabled while no robot is connected live: a replay or competition mode (no robot connection) sends nothing.
 */
export function HwMonitorSwitch({ small, cost = true }: { /** Compact controls for a widget card. */ small?: boolean; /** Show the cost line. */ cost?: boolean }) {
  const { enabled, hz, busy, set } = useHwMonitor();
  const connected = useRobot((s) => s.status === 'connected' && s.source === 'live');
  const off = busy || !connected;
  return (
    <div className="row hw-live" style={{ gap: small ? '6px 10px' : '6px 12px', minWidth: 0, flexWrap: 'wrap' }}>
      <span className="row" style={{ gap: 8, flexWrap: 'nowrap', minWidth: 0 }}>
        <Switch checked={enabled} disabled={off} onChange={(v) => set(v)} label="Device readings" title={connected ? 'Read every device at the chosen rate' : 'Connect to the robot to turn on device readings'} />
        <select
          className="select small"
          value={hz}
          disabled={off || !enabled}
          onChange={(e) => set(true, Number(e.target.value))}
          aria-label="Device readings rate"
          title={enabled ? 'How often the robot sends the readings' : 'Turn on Device readings to change the rate'}
        >
          {[1, 2, 5, 10, 20].map((r) => (
            <option key={r} value={r}>
              {r} Hz
            </option>
          ))}
        </select>
        {busy && <span className="spinner" role="status" aria-label="Waiting for the robot" />}
      </span>
      {cost && <span className="hint">{LIVE_READINGS_COST}</span>}
    </div>
  );
}

export function HwMonitorTable({ filter }: { filter: string }) {
  const names = useNamesWithPrefix(HW_PREFIX);
  const monitorOn = useHwMonitor((s) => s.enabled);
  const monitorBusy = useHwMonitor((s) => s.busy);
  const live = useRobotLive();
  const replay = useRobot((s) => s.source === 'replay');
  const groups = groupHwNames(names);
  const f = filter.trim().toLowerCase();
  const devices = Array.from(groups.keys())
    .filter((d) => !f || d.toLowerCase().includes(f))
    .sort();
  const props = sortProps(Array.from(new Set(devices.flatMap((d) => groups.get(d) ?? []))));
  if (!devices.length) {
    if (f && groups.size)
      return <WidgetState kind="empty" icon="gauge" title="No device matches the filter" hint={`No device name contains "${filter.trim()}". Change the filter in the card settings.`} />;
    if (!live) return <WidgetState kind="offline" hint="Connect to the robot, or replay a recording, to see its motors and sensors." />;
    if (monitorOn || replay)
      return <WidgetState kind="waiting" icon="gauge" title="No readings yet" hint="Device readings are on. Motors and sensors show as soon as the robot sends them." />;
    return (
      <WidgetState
        kind="empty"
        icon="gauge"
        title="Device readings are off"
        hint="Turn them on to see the power, position, velocity, and current of every device. They use some of the robot's bus time."
        action={{ label: monitorBusy ? 'Turning on…' : 'Turn on device readings', onClick: () => void useHwMonitor.getState().set(true), icon: 'play' }}
      />
    );
  }
  return (
    <div className="table-box" style={{ maxHeight: '100%' }}>
      <table className="table sp-dense-table" aria-label="Live hardware readings">
        <thead>
          <tr>
            <th>Device</th>
            {props.map((p) => (
              <th key={p} style={{ textAlign: 'right' }}>
                {p}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {devices.map((d) => (
            <tr key={d}>
              <td className="mono sp-ellipsis" title={d} style={{ maxWidth: 170, fontWeight: 600 }}>
                {d}
              </td>
              {props.map((p) => (
                <td key={p} style={{ textAlign: 'right' }}>
                  {groups.get(d)?.includes(p) ? <HwValue name={`${HW_PREFIX}${d}/${p}`} /> : <span className="muted">·</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HardwareMonitorWidget({ config: raw }: WidgetProps<HwMonitorConfig>) {
  const config = { ...HW_MONITOR_DEFAULTS, ...raw };
  const live = useRobotLive();
  return (
    <div className={`sp-col sp-fill ${live ? '' : 'ws-host'}`} style={{ gap: 10 }}>
      {config.showControls && <HwMonitorSwitch small />}
      <div className="sp-grow" style={{ display: 'flex', flexDirection: 'column' }}>
        <HwMonitorTable filter={config.filter} />
      </div>
    </div>
  );
}

function HardwareMonitorSettings({ config: raw, setConfig }: WidgetSettingsProps<HwMonitorConfig>) {
  const config = { ...HW_MONITOR_DEFAULTS, ...raw };
  return (
    <div className="form-grid">
      <Row label="Device filter" hint="Only devices whose name contains this text.">
        <input className="input" value={config.filter} onChange={(e) => setConfig({ filter: e.target.value })} aria-label="Device filter" />
      </Row>
      <Row label="Controls">
        <label className="checkbox">
          <input type="checkbox" checked={config.showControls} onChange={(e) => setConfig({ showControls: e.target.checked })} /> Show the on/off switch and rate
        </label>
      </Row>
    </div>
  );
}

export const hardwareMonitorWidget: WidgetDefinition<HwMonitorConfig> = {
  type: 'hardwareMonitor',
  name: 'Hardware monitor',
  category: 'Robot',
  description: 'Live power, position, velocity, and current of every device (HW/ topics), with the monitor switch.',
  defaultSize: { w: 6, h: 4 },
  minSize: { w: 3, h: 3 },
  icon: 'cpu',
  defaultConfig(topic) {
    if (topic?.name.startsWith(HW_PREFIX)) return { ...HW_MONITOR_DEFAULTS, filter: topic.name.split('/')[1] ?? '' };
    return { ...HW_MONITOR_DEFAULTS };
  },
  fit: (t) => (t.kind === 'hardware' || t.name.startsWith(HW_PREFIX) ? 4 : 0),
  component: HardwareMonitorWidget,
  settings: HardwareMonitorSettings,
};
