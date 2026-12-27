// Hardware page: Robot health, the expected device names, wiring hints, the configured devices with device readings (and
// Copy device report: plain text, nothing sent), the Device Tester, the Robot check, and the settings snapshot.
import { useRobot } from '../robot/store';
import { ANY_VALUES } from '../robot/contact';
import { useOldSince } from '../robot/selectors';
import { notify, notifyError } from '../components/toast';
import { HW_PREFIX, useHwMonitor } from '../robot/hw';
import { HwMonitorSwitch } from '../widgets/special/HardwareMonitorWidget';
import { LastValues } from '../components/LastValues';
import { HeadButton, PanelCard } from '../components/panelKit';
import { HealthSection } from './hardware/HealthSection';
import { WiringHints } from './hardware/WiringHints';
import { RobotCheckCard } from './hardware/RobotCheckCard';
import { SettingsSnapshot } from './hardware/SettingsSnapshot';
import { deviceReportText } from './hardware/deviceReport';
import { DevicesTable } from './hardware/DevicesTable';
import { DeviceTester } from './hardware/DeviceTester';
import { ExpectedNames } from './hardware/ExpectedNames';
import { ReadingsOffNote } from './hardware/ReadingsOffNote';
import '../components/panelKit.css';
import './hardware/hardware.css';

export default function HardwarePage() {
  const devicesMsg = useRobot((s) => s.devices);
  const devices = devicesMsg?.devices ?? [];
  const monitorOn = useHwMonitor((s) => s.enabled);
  const connected = useRobot((s) => s.status === 'connected');
  const oldAt = useOldSince([ANY_VALUES]);
  const copyReport = () => {
    const st = useRobot.getState();
    const readings: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(st.values)) if (k.startsWith(HW_PREFIX)) readings[k] = v;
    const text = deviceReportText(st.devices?.devices ?? [], readings, {
      configName: st.devices?.configName,
      library: st.hello?.server,
      sdk: st.hello?.robot.sdk,
      rcApp: st.hello?.robot.rcApp,
      sim: st.hello?.robot.sim,
      monitorOn: useHwMonitor.getState().enabled,
    });
    // no await before the write: the clipboard needs the click's user activation
    navigator.clipboard.writeText(text).then(
      () => notify(`Copied the device report (${devices.length} device${devices.length === 1 ? '' : 's'}) to the clipboard.`, 'ok'),
      (e) => notifyError('Could not copy the device report', e),
    );
  };
  return (
    <div className="sp-page">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <h1>Hardware</h1>
        <LastValues since={oldAt} />
        <span className="page-sub">{devicesMsg ? `Configuration "${devicesMsg.configName ?? '?'}": ${devices.length} device${devices.length === 1 ? '' : 's'}` : 'Not connected'}</span>
        <div className="toolbar">
          <HwMonitorSwitch />
        </div>
      </div>
      <HealthSection />
      <ExpectedNames devices={devices} checked={!!devicesMsg} />
      <WiringHints />
      <PanelCard
        icon="usb"
        title="Configured devices"
        sub={monitorOn ? 'Device readings are on' : undefined}
        actions={
          <HeadButton
            icon="copy"
            label="Copy device report"
            showLabel
            onClick={copyReport}
            disabled={!devicesMsg}
            title={devicesMsg ? 'Copies the devices and their latest readings as plain text (nothing is sent)' : 'Connect to the robot to list its devices first'}
          />
        }
      >
        <div className="sp-col" style={{ gap: 12 }}>
          {!monitorOn && devices.length > 0 && <ReadingsOffNote>to see power, position, velocity, and current.</ReadingsOffNote>}
          <DevicesTable devices={devices} connected={connected} />
        </div>
      </PanelCard>
      <DeviceTester devices={devices} />
      <RobotCheckCard devices={devices} />
      <SettingsSnapshot devices={devices} />
    </div>
  );
}
