// Settings snapshot, a Hardware page card under the Robot check (MECHANISM-TOOLS-SPEC T25; item 11 S47): pick a motor,
// servo, or continuous servo of the active configuration, press Read settings, and the Kinetic Device Tester reads it on
// its OpMode thread and publishes Tester/Snapshot/<device> once (hwSet {name, prop: 'snapshot'}).  The card lists what
// the robot reported (a setting the SDK does not report is left out) and "Copy as Java" writes it as setter lines
// (snapshotJava.ts).  Read-only: nothing moves.  Requests go only while the tester is in INIT or running, the connection
// is live, and competition mode is off (R704; the robot refuses it too).  Nothing is stored: the snapshot lives in the
// robot's topic for this connection, and the picked device in this card's state.
import { useId, useState } from 'react';
import { DEVICE_TESTER_OPMODE, testerSnapshotTopic, type ClientMsg, type DeviceInfo } from '@shared/protocol';
import { useRobot, useTopicValue } from '../../robot/store';
import { useCompetitionOff } from '../../robot/selectors';
import { Empty, Icon, PanelCard } from '../../components/panelKit';
import { NotConnected } from '../../components/notConnected';
import { notify, notifyError } from '../../components/toast';
import { StateIcon } from '../../widgets/basic/common';
import { errorText } from '../../lib/text';
import { parseTesterSnapshot, robotTimeText, snapshotJava, snapshotRows } from './snapshotJava';

/** The device types the Device Tester reads settings from. */
const SNAPSHOT_TYPES: ReadonlySet<string> = new Set(['DcMotor', 'Servo', 'CRServo']);

/** The robot request for one device's snapshot (the value is ignored). */
function snapshotRequest(name: string): ClientMsg {
  return { t: 'hwSet', name, prop: 'snapshot', value: 1 };
}

export function SettingsSnapshot({ devices }: { devices: DeviceInfo[] }) {
  const devicesMsg = useRobot((s) => s.devices);
  const has = useRobot((s) => s.opModes.some((o) => o.name === DEVICE_TESTER_OPMODE));
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const live = useRobot((s) => s.source === 'live');
  const competitionOff = useCompetitionOff();
  const active = state?.name === DEVICE_TESTER_OPMODE && (state.state === 'INIT' || state.state === 'RUNNING');
  // R704: never a robot request in competition mode (the tester's own guard)
  const canSend = connected && live && !competitionOff;
  const statusId = useId();
  const pickId = useId();

  const targets = devices.filter((d) => SNAPSHOT_TYPES.has(d.type)).map((d) => d.name);
  const [picked, setPicked] = useState('');
  const name = targets.includes(picked) ? picked : (targets[0] ?? '');
  const raw = useTopicValue(name ? testerSnapshotTopic(name) : undefined);
  const parsed = parseTesterSnapshot(raw);
  const snap = parsed && parsed.device === name ? parsed : null;
  const [reading, setReading] = useState(false);

  // why Read settings cannot send (null when it can)
  const gate = competitionOff
    ? 'Competition mode is on: the settings snapshot sends nothing to the robot'
    : !canSend
      ? 'Needs a live connection to the robot'
      : !has
        ? `The robot has no "${DEVICE_TESTER_OPMODE}" OpMode`
        : !active
          ? 'Start the Device Tester above first: it reads the settings while it runs'
          : null;

  async function read() {
    if (!name || gate) return;
    setReading(true);
    try {
      const r = await useRobot.getState().request(snapshotRequest(name), 2000);
      if (!r.ok) notify(`Read settings: ${r.error ?? 'refused'}`, 'err');
    } catch (e) {
      notify(`Read settings: ${errorText(e)}`, 'err');
    } finally {
      setReading(false);
    }
  }

  function copy() {
    if (!snap) return;
    // no await before the write: the clipboard needs the click's user activation
    navigator.clipboard.writeText(snapshotJava(snap)).then(
      () => notify(`Copied the settings of ${snap.device} as Java.`, 'ok'),
      (e) => notifyError('Could not copy the settings', e),
    );
  }

  let body;
  if (!devicesMsg) {
    body = connected ? (
      <div className="sp-note" role="status">
        <span aria-hidden>ⓘ</span>
        <span>The robot has not listed its active configuration yet.</span>
      </div>
    ) : (
      <NotConnected icon="robot" what="the motors and servos in its active configuration" compact />
    );
  } else if (!targets.length) {
    body = (
      <Empty icon={<StateIcon name="gear" size={24} />} title="No motors or servos">
        The active configuration has none to read settings from.
      </Empty>
    );
  } else {
    const rows = snap ? snapshotRows(snap) : [];
    body = (
      <div className="sp-col" style={{ gap: 12 }} data-snap-body>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <label className="sp-dev-field" htmlFor={pickId} style={{ flex: '1 1 240px' }}>
            <span className="label">Device</span>
            <select id={pickId} className="select small" value={name} onChange={(e) => setPicked(e.target.value)}>
              {targets.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`btn small ${reading ? 'busy' : ''}`}
            data-snap-read
            onClick={() => void read()}
            disabled={!!gate || reading}
            aria-describedby={gate ? statusId : undefined}
            title={gate ?? `Reads the settings of ${name} once; nothing moves`}
          >
            <Icon name="sliders" size={14} /> Read settings
          </button>
        </div>
        {snap ? (
          <div className="sp-col" style={{ gap: 10 }} data-snap-result>
            {rows.length ? (
              <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(0, max-content) minmax(0, 1fr)', gap: '4px 16px', margin: 0 }}>
                {rows.map((r) => (
                  <div key={r.label} style={{ display: 'contents' }}>
                    <dt className="hint" style={{ overflowWrap: 'anywhere' }}>
                      {r.label}
                    </dt>
                    <dd style={{ margin: 0, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{r.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <div className="sp-note">
                <span aria-hidden>ⓘ</span>
                <span>The robot reported no settings for {snap.device}.</span>
              </div>
            )}
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <span className="hint" style={{ flex: '1 1 220px', minWidth: 0 }}>
                {snap.type} {snap.device}, read at {robotTimeText(snap.t)}. Only what the robot reported is listed.
              </span>
              <button type="button" className="btn small" data-snap-copy onClick={copy} title="Copies these settings as Java setter lines (nothing is saved)">
                <Icon name="copy" size={14} /> Copy as Java
              </button>
            </div>
          </div>
        ) : (
          <div className="sp-note" role="status" data-snap-empty>
            <span aria-hidden>ⓘ</span>
            <span>{!active ? 'Start the Device Tester first, then read the settings.' : `No settings read yet for ${name}.${gate ? '' : ' Press Read settings.'}`}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <PanelCard icon="code" title="Settings snapshot" sub="Read a motor's or servo's settings from the robot, then copy them as Java">
      <div className="sp-col" style={{ gap: 14 }}>
        {/* the status row speaks for Read settings, so it shows only with a device to read (the empty states say the rest) */}
        {devicesMsg && targets.length > 0 && (
          <div className="row" style={{ gap: 10 }}>
            <span aria-live="polite" data-snap-status={active && canSend ? 'on' : 'off'}>
              {active && canSend ? <span className="badge ok">● Ready</span> : <span className="badge off">■ Off</span>}
            </span>
            <span className="hint" id={statusId} style={{ flex: '1 1 220px', minWidth: 0 }}>
              {gate ?? 'Reads one device once through the Device Tester. Nothing moves, and nothing is saved.'}
            </span>
          </div>
        )}
        {body}
      </div>
    </PanelCard>
  );
}
