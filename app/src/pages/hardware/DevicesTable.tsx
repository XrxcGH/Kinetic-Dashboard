// The robot configuration's devices, one table per type, with their live readings.
import { useMemo } from 'react';
import type { DeviceInfo, DeviceType } from '@shared/protocol';
import { useNamesWithPrefix } from '../../robot/discover';
import { connectionText } from '../../robot/deviceLinks';
import { useOldSince } from '../../robot/selectors';
import { groupHwNames, HW_PREFIX, sortProps } from '../../robot/hw';
import { HwValue } from '../../widgets/special/HardwareMonitorWidget';
import { Empty } from '../../components/panelKit';
import { StateIcon } from '../../widgets/basic/common';
import { NotConnected } from '../../components/notConnected';
import { DEVICE_TYPE_LABEL as TYPE_LABEL, DEVICE_TYPE_ORDER as TYPE_ORDER } from './deviceReport';

/** Width of one reading's column (px): its name in the header, such as "velocity", and a value. */
const READING_W = 92;

export function DevicesTable({ devices, connected }: { devices: DeviceInfo[]; connected: boolean }) {
  const hwNames = useNamesWithPrefix(HW_PREFIX);
  const hw = useMemo(() => groupHwNames(hwNames), [hwNames]);
  const old = useOldSince(hwNames) != null;
  const byType = useMemo(() => {
    const m = new Map<DeviceType, DeviceInfo[]>();
    for (const d of devices) m.set(d.type, [...(m.get(d.type) ?? []), d]);
    return TYPE_ORDER.filter((t) => m.has(t)).map((t) => [t, m.get(t)!.sort((a, b) => a.name.localeCompare(b.name))] as const);
  }, [devices]);
  if (!devices.length)
    return connected ? (
      <Empty icon={<StateIcon name="list" size={24} />} title="No devices yet" page>
        The robot has not listed its active configuration yet, or the configuration has no devices.
      </Empty>
    ) : (
      <NotConnected icon="usb" what="the devices of the robot's active configuration" compact />
    );
  return (
    <div className="col" style={{ gap: 18 }}>
      {byType.map(([type, list]) => {
        // a hub's nine readings are in the Hubs card (Robot health) above, with their units and verdicts: here they
        // would only make the table scroll sideways
        const props = type === 'LynxModule' ? [] : sortProps(Array.from(new Set(list.flatMap((d) => hw.get(d.name) ?? []))));
        return (
          <div key={type} className="col" style={{ gap: 8 }}>
            <h3 className="sp-section-title">
              {TYPE_LABEL[type] ?? type} <span className="badge off">{list.length}</span>
            </h3>
            {type === 'LynxModule' && <div className="hint">Readings for each hub are in the Hubs card above.</div>}
            <div className="table-box sp-dev-box">
              {/* The same first two widths in every table, so the columns start at the same places down the card. */}
              <table className={`table sp-dev-table ${props.length > 1 ? 'many' : ''}`} style={{ minWidth: 480 + props.length * READING_W }} aria-label={TYPE_LABEL[type] ?? type}>
                <colgroup>
                  <col className="sp-dev-col-name" />
                  <col className="sp-dev-col-class" />
                  <col />
                  {props.map((p) => (
                    <col key={p} style={{ width: READING_W }} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Class</th>
                    <th>Connection</th>
                    {props.map((p) => (
                      <th key={p} style={{ textAlign: 'right' }}>
                        {p}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => (
                    <tr key={d.name}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {d.name}
                      </td>
                      <td className="muted" title={d.className}>
                        {d.className.split('.').pop()}
                      </td>
                      <td className="muted" title={d.connection ? `SDK: ${d.connection}` : undefined}>
                        {connectionText(d, devices)}
                      </td>
                      {props.map((p) => (
                        <td key={p} style={{ textAlign: 'right' }}>
                          {hw.get(d.name)?.includes(p) ? <span className={old ? 'is-old' : undefined}><HwValue name={`${HW_PREFIX}${d.name}/${p}`} /></span> : <span className="muted">·</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
