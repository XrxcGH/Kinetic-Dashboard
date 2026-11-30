// Hardware monitor widget: compact live table of HW/<device>/<prop> topics, with the monitor switch and rate.
import type { WidgetDefinition, WidgetProps, WidgetSettingsProps } from '../../dashboard/types';
import { useTopicValue } from '../../robot/store';
import { Switch } from '../../components/Switch';
import { useNamesWithPrefix } from '../../special/discover';
import { groupHwNames, HW_PREFIX, sortProps, useHwMonitor } from '../../special/hw';
import { Row } from '../../special/pickers';
import '../../special/special.css';

export interface HwMonitorConfig {
  filter: string;
  showControls: boolean;
}

export const HW_MONITOR_DEFAULTS: HwMonitorConfig = { filter: '', showControls: true };

export function HwValue({ name, digits }: { name: string; digits?: number }) {
  const v = useTopicValue(name);
  let text = '—';
  if (typeof v === 'number') text = v.toFixed(digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2));
  else if (typeof v === 'boolean') text = v ? 'true' : 'false';
  else if (v != null) text = String(v);
  return <span className="mono">{text}</span>;
}

export function HwMonitorSwitch() {
  const { enabled, hz, busy, set } = useHwMonitor();
  return (
    <div className="row" style={{ gap: 8 }}>
      <Switch checked={enabled} disabled={busy} onChange={(v) => set(v)} label="Live readings" title="Ask the robot to publish HW/<device>/<property> (costs bus time)" />
      <label className="row" style={{ gap: 4 }}>
        <span className="hint">Rate</span>
        <select className="select" value={hz} disabled={busy} onChange={(e) => set(enabled, Number(e.target.value))} aria-label="Hardware monitor rate (Hz)">
          {[1, 2, 5, 10, 20].map((r) => (
            <option key={r} value={r}>
              {r} Hz
            </option>
          ))}
        </select>
      </label>
      {busy && <span className="spinner" aria-label="Waiting for the robot" />}
    </div>
  );
}

export function HwMonitorTable({ filter }: { filter: string }) {
  const names = useNamesWithPrefix(HW_PREFIX);
  const groups = groupHwNames(names);
  const f = filter.trim().toLowerCase();
  const devices = Array.from(groups.keys())
    .filter((d) => !f || d.toLowerCase().includes(f))
    .sort();
  const props = sortProps(Array.from(new Set(devices.flatMap((d) => groups.get(d) ?? []))));
  if (!devices.length) return <div className="nodata">No HW/ readings yet. Turn on live readings.</div>;
  return (
    <table className="table" aria-label="Live hardware readings">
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
            <td className="mono sp-ellipsis" title={d} style={{ maxWidth: 160 }}>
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
  );
}

function HardwareMonitorWidget({ config: raw }: WidgetProps<HwMonitorConfig>) {
  const config = { ...HW_MONITOR_DEFAULTS, ...raw };
  return (
    <div className="sp-col sp-fill">
      {config.showControls && <HwMonitorSwitch />}
      <div className="sp-grow scroll">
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
        <input className="input" value={config.filter} onChange={(e) => setConfig({ filter: e.target.value })} />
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
  name: 'Hardware Monitor',
  category: 'Robot',
  description: 'Live power, position, velocity, and current of every device (HW/ topics), with the monitor switch.',
  defaultSize: { w: 6, h: 4 },
  minSize: { w: 3, h: 2 },
  defaultConfig(topic) {
    if (topic?.name.startsWith(HW_PREFIX)) return { ...HW_MONITOR_DEFAULTS, filter: topic.name.split('/')[1] ?? '' };
    return { ...HW_MONITOR_DEFAULTS };
  },
  fit: (t) => (t.kind === 'hardware' || t.name.startsWith(HW_PREFIX) ? 4 : 0),
  component: HardwareMonitorWidget,
  settings: HardwareMonitorSettings,
};
