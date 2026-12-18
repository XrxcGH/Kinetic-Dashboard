// Wiring hints, a Hardware page card (DIAGNOSTICS-SPEC T22; item 11 phase 3 S18): suggestions for the active
// configuration from robot/wiringHints.ts, grouped by hub, each with an icon and the word "Suggestion", the devices it
// names, and the documentation page it comes from.  Dead-wheel encoder names come from Drive Tuning's Setup when the
// student filled it in this session (pages/drivetuning/pageStore.ts); without them that rule is listed as not checked.
// Shows "Not yet hub-tested" until DIAG T10 confirms the connection format on a hub (the precedent of Robot health in
// 1.5.0).  Reads only what the robot already sent: no robot request (competition mode, R704).
import { useMemo } from 'react';
import { useRobot } from '../../robot/store';
import { hintsByHub, uncheckedText, WIRING_NOT_HUB_TESTED, wiringHints, type WiringHint } from '../../robot/wiringHints';
import { PanelCard } from '../../components/panelKit';
import { NotConnected } from '../../components/notConnected';
import { ExternalLink } from '../../components/diag/HubLedHelp';
import { useDrivePage } from '../drivetuning/pageStore';
import { LOCALIZER_JOBS, type DriveSetup } from '../drivetuning/setupModel';
import './wiringHints.css';

/**
 * The motor ports Drive Tuning's Setup reads dead wheels through; [] for another localizer; null without a setup or
 * before Setup names any dead-wheel port (the encoder rule is then listed as not checked).
 */
export function deadWheelNames(setup: Pick<DriveSetup, 'localizer' | 'locNames'> | null): string[] | null {
  if (!setup) return null;
  if (setup.localizer !== 'deadWheels2' && setup.localizer !== 'deadWheels3') return [];
  const names = LOCALIZER_JOBS[setup.localizer]
    .filter((j) => j.device === 'motor')
    .map((j) => (setup.locNames[j.job] ?? '').trim())
    .filter(Boolean);
  return names.length ? names : null;
}

/** The configured names a hint is about. */
function DeviceNames({ names }: { names: readonly string[] }) {
  return (
    <span className="wh-devices">
      Devices: <span className="mono">{names.join(', ')}</span>
    </span>
  );
}

function HintItem({ hint }: { hint: WiringHint }) {
  return (
    <li className="wh-item">
      <span className="badge info wh-badge">
        <span aria-hidden>ⓘ</span> Suggestion
      </span>
      <span className="wh-body">
        <span className="wh-title">{hint.title}</span>
        <span className="wh-text">{hint.text}</span>
        <DeviceNames names={hint.devices} />
        <span className="wh-link">
          <ExternalLink url={hint.link.url}>{hint.link.label}</ExternalLink>
        </span>
      </span>
    </li>
  );
}

export function WiringHints() {
  const devicesMsg = useRobot((s) => s.devices);
  const connected = useRobot((s) => s.status === 'connected');
  const setup = useDrivePage((s) => s.setup);
  const deadWheels = useMemo(() => deadWheelNames(setup), [setup]);
  const devices = devicesMsg?.devices;
  const result = useMemo(() => wiringHints({ devices, deadWheels }), [devices, deadWheels]);
  const groups = useMemo(() => hintsByHub(result.hints, devices), [result.hints, devices]);
  const notChecked = uncheckedText(result.unchecked);
  const count = result.hints.length;

  let body;
  if (!devicesMsg) {
    body = connected ? (
      <div className="sp-note" role="status">
        <span aria-hidden>ⓘ</span>
        <span>The robot has not listed its active configuration yet.</span>
      </div>
    ) : (
      <NotConnected icon="usb" what="wiring suggestions for its active configuration" compact />
    );
  } else if (!count) {
    body = (
      <div className="wh-empty" role="status">
        <span className="badge ok wh-badge">
          <span aria-hidden>✓</span> No suggestions
        </span>
        <span>No wiring suggestions for this configuration.</span>
      </div>
    );
  } else {
    body = (
      <div className="wh-groups">
        {groups.map((g) => (
          <section key={g.hub} className="wh-group" aria-label={`Suggestions for ${g.hub}`}>
            <h3 className="sp-section-title">
              {g.hub} <span className="badge off">{g.hints.length}</span>
            </h3>
            <ul className="wh-list">
              {g.hints.map((h) => (
                <HintItem key={h.id} hint={h} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  // PanelCard is a <section> named by its title, so the card needs no wrapper of its own
  return (
    <PanelCard
      icon="route"
      title="Wiring hints"
      sub={devicesMsg ? (count ? `${count} suggestion${count === 1 ? '' : 's'} for the active configuration` : 'Port and I2C checks for the active configuration') : undefined}
    >
      <div className="wh-col">
        <div className="sp-note wh-note">
          <span aria-hidden>ⓘ</span>
          <span>{WIRING_NOT_HUB_TESTED}</span>
        </div>
        {body}
        {devicesMsg && notChecked && <div className="hint wh-unchecked">{notChecked}</div>}
      </div>
    </PanelCard>
  );
}
