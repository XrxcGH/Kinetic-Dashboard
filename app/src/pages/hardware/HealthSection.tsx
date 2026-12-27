// Robot health, the top of the Hardware page: the Hubs card (configuration and versions, the
// "Hub readings" switch, the Robot Controller console, Hub LED codes, the "Update with REV Hardware Client 2"
// hand-off, the version warnings of §4.9 (hub firmware below 1.8.2 or different between hubs, and the season pack's
// minimum versions with its source), latched faults, the SDK's hub warnings, the voltage gap between hubs, one row per
// hub, and Motor current), the Link and power card (the laptop link and the
// robot's power, widgets/special/LinkPowerWidget.tsx LinkChart), and the Loop card.  navigate('hardware', {focus:
// 'hubs'}) scrolls to the Hubs card and focuses it (the status bar's fault chip uses it).  C8 (user, 2026-12-17): the
// Hubs card's switch turns on hub readings only (1 Hz); the page's Device readings (top right) turns on every device at
// its rate.  The slot
// data-slot="r503" holds PRACTICE-MATCH-SPEC's R503 actuator heads-up (./ActuatorHeadsUp.tsx).
import { useEffect, useMemo, useRef, useState } from 'react';
import { DIAG_TOPICS, type DeviceInfo, type HelloMsg } from '@shared/protocol';
import { RC_CONSOLE_PORT } from '../../robot/link';
import { robotUrl } from '../../robot/robotUrls';
import { useRobot } from '../../robot/store';
import { activeOpModeName, useRobotLive } from '../../robot/selectors';
import { HUB_FIRMWARE_FLOOR } from '../../robot/powerLimits';
import { isLocalHost } from '../../robot/competitionStatus';
import { useDiagFaults } from '../../robot/diagFaults';
import { clockHM, FAULT_LABEL, gapVerdict, hubFirmwareStatus, hubRows } from '../../robot/hubs';
import { matchWarning, normalizeWarnings } from '../../robot/hubWarnings';
import { useTopicValues } from '../../dashboard/widgetEnv';
import { useNav } from '../../lib/nav';
import { useActiveSeason } from '../../lib/season';
import { scrollBehavior } from '../../lib/a11y';
import { openExternal } from '../../lib/ipc';
import { notify } from '../../components/toast';
import { Switch } from '../../components/Switch';
import { Icon } from '../../components/icons';
import { PanelCard } from '../../components/panelKit';
import { ExternalLink, GM0_BULK_URL, HubLedHelpButton } from '../../components/diag/HubLedHelp';
import { useHubSampling } from '../../components/diag/useHubSampling';
import { useHwMonitor } from '../../robot/hw';
import { Rhc2Handoff } from '../../components/diag/Rhc2Handoff';
import {
  bulkOffHubs,
  firmwareWarnings,
  FTC_SDK_RELEASES_URL,
  hubTopicNames,
  packMinimums,
  packMinimumSource,
  valuesOf,
  VERSION_BADGE,
  versionParts,
} from '../../components/diag/diagSample';
import { listText } from '../../lib/text';
import { HubTable, MotorCurrentTable } from '../../widgets/special/HubHealthWidget';
import { LinkChart, LinkWindowPicker, type LinkWindowMin } from '../../widgets/special/LinkPowerWidget';
import { LoopCard } from './LoopCard';
import { ActuatorHeadsUp } from './ActuatorHeadsUp';
import '../../components/diag/diag.css';

function FaultList() {
  const faults = useDiagFaults((s) => s.faults);
  if (!faults.length) return null;
  return (
    <div className="sp-col" style={{ gap: 8 }}>
      <div className="diag-subhead">
        <h3 className="sp-section-title">Faults</h3>
        <button type="button" className="btn small" onClick={() => useDiagFaults.getState().clearAll()}>
          Clear all
        </button>
      </div>
      <ul className="diag-list" aria-label="Latched faults">
        {faults.map((f) => (
          <li key={f.id} className="diag-list-item">
            <span className="badge err diag-badge">
              <span aria-hidden>✕</span> {FAULT_LABEL[f.kind]} {clockHM(f.at)}
            </span>
            <span className="diag-stack">
              <span>{f.message}</span>
            </span>
            <button type="button" className="btn small ghost" onClick={() => useDiagFaults.getState().clear(f.id)} aria-label={`Clear: ${FAULT_LABEL[f.kind]}${f.what ? ` ${f.what}` : ''}`}>
              Clear
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HubWarnings() {
  const [raw] = useTopicValues([DIAG_TOPICS.hubWarnings]);
  const warnings = useMemo(() => normalizeWarnings(raw), [raw]);
  if (!warnings.length) return null;
  return (
    <div className="sp-col" style={{ gap: 8 }}>
      <h3 className="sp-section-title">Hub warnings</h3>
      <ul className="diag-list" aria-label="Hub warnings from the SDK">
        {warnings.map((w) => {
          const fix = matchWarning(w);
          return (
            <li key={w} className="diag-list-item">
              <span className="badge warn diag-badge">
                <span aria-hidden>!</span> Warning
              </span>
              <span className="diag-stack">
                {fix && <span>{fix}</span>}
                <span className="diag-raw">SDK: {w}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * The version warnings under the Hubs card header: hub firmware older than 1.8.2 or different between hubs, then
 * one row per version the loaded season pack's minVersions names, with the pack's source (no rows without the key).
 */
function VersionWarnings({ devices, hello }: { devices: readonly DeviceInfo[] | undefined; hello: HelloMsg | null }) {
  const live = useRobotLive();
  const pack = useActiveSeason().pack;
  const firmware = useMemo(() => firmwareWarnings(hubFirmwareStatus(devices)), [devices]);
  const mins = useMemo(() => packMinimums(pack, hello?.robot, devices), [pack, hello, devices]);
  if (!live) return null;
  return (
    <>
      {firmware.length > 0 && (
        <div className="sp-warn" role="status" data-version-warnings>
          <span aria-hidden>!</span>
          <span className="diag-stack">
            {firmware.map((w) => (
              <span key={w.text}>{w.text}.</span>
            ))}
            <span>The SDK warns below {HUB_FIRMWARE_FLOOR}. Update the hubs to the same current firmware with REV Hardware Client 2.</span>
          </span>
        </div>
      )}
      {mins && (
        <div className="sp-col" style={{ gap: 8 }} data-version-minimums>
          <h3 className="sp-section-title">Season minimum versions</h3>
          <ul className="diag-list" aria-label="Season minimum versions">
            {mins.rows.map((r) => (
              <li key={r.id} className="diag-list-item">
                <span className={`badge ${VERSION_BADGE[r.tone].cls} diag-badge`}>
                  <span aria-hidden>{r.icon}</span> {VERSION_BADGE[r.tone].word}
                </span>
                <span className="diag-stack">
                  <span>{r.text}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="hint" style={{ margin: 0 }}>
            {packMinimumSource(mins)}.
            {mins.firmwareBelow && ' Update the hub firmware with REV Hardware Client 2.'}
            {mins.sdkBelow && (
              <>
                {' '}
                The SDK and the RC app come from your project: Kinetic does not change its Gradle files.{' '}
                <ExternalLink url={FTC_SDK_RELEASES_URL}>Update the SDK in your project</ExternalLink>
              </>
            )}
          </p>
        </div>
      )}
    </>
  );
}

function HubsCard() {
  const ref = useRef<HTMLDivElement>(null);
  const { live, setLive } = useHubSampling(ref, 'hubsCard');
  const monitorOn = useHwMonitor((s) => s.enabled);
  const status = useRobot((s) => s.status);
  const source = useRobot((s) => s.source);
  const host = useRobot((s) => s.host);
  const hello = useRobot((s) => s.hello);
  const configName = useRobot((s) => s.devices?.configName ?? null);
  const devices = useRobot((s) => s.devices?.devices);
  const opRunning = useRobot((s) => activeOpModeName(s.opModeState) != null);
  const names = useMemo(() => hubTopicNames(devices), [devices]);
  const raw = useTopicValues(names);
  const rows = useMemo(() => hubRows(devices, valuesOf(names, raw)), [devices, names, raw]);
  const gap = gapVerdict(rows, opRunning);
  const off = bulkOffHubs(rows, opRunning);
  const connected = status === 'connected' && source === 'live';
  const diag = !!hello?.features.diag;
  // A real robot (not the simulator): over Wi-Fi or a USB cable, robotUrl reaches its console.
  const realRobot = connected && !isLocalHost(host) && !hello?.robot.sim;
  const parts = versionParts(hello, configName);

  return (
    <div ref={ref} id="hardware-hubs" className="diag-focus" tabIndex={-1} role="group" aria-label="Hubs card">
      <PanelCard icon="battery" title="Hubs" sub="Robot health">
        <div className="sp-col" style={{ gap: 14 }}>
          <div className="diag-head">
            <span className="hint diag-head-meta">{parts.length ? parts.join(' · ') : 'The configuration and versions show when the robot is connected.'}</span>
            <div className="diag-head-tools">
              <Switch
                checked={live}
                onChange={setLive}
                disabled={!connected || !diag}
                label="Hub readings"
                title="Read the hubs once a second while this card is on screen (about three hub commands per hub each second)"
              />
              {realRobot && (
                <button type="button" className="btn small" onClick={() => openExternal(robotUrl(RC_CONSOLE_PORT), (e) => notify(String(e), 'err'))}>
                  <Icon name="external" size={14} /> Open Robot Controller console
                </button>
              )}
              <HubLedHelpButton small />
              <Rhc2Handoff small />
              <div className="diag-slot" data-slot="r503"><ActuatorHeadsUp devices={devices} /></div>
            </div>
          </div>
          <VersionWarnings devices={devices} hello={hello} />
          <FaultList />
          <HubWarnings />
          {gap && (
            <div className="sp-warn" role="status">
              <span aria-hidden>{gap.icon}</span>
              <span>
                {gap.text}. The hubs share one battery, so their inputs should be within 0.5 V of each other while no OpMode runs.
              </span>
            </div>
          )}
          <HubTable page />
          {off.length > 0 && (
            <div className="sp-note">
              <span aria-hidden>ⓘ</span>
              <span>
                Bulk reads are OFF on {listText(off)}. Each read costs one hub command. The FTC community guide (gm0) recommends AUTO.{' '}
                <ExternalLink url={GM0_BULK_URL}>gm0: bulk reads</ExternalLink>
              </span>
            </div>
          )}
          {connected && !live && !monitorOn && diag && rows.length > 0 && (
            <div className="sp-note" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <span aria-hidden>ⓘ</span>
              <span>Turn on Hub readings to see each hub's voltage, current, and temperature.</span>
              <button type="button" className="btn small" onClick={() => setLive(true)}>
                Turn on
              </button>
            </div>
          )}
          <MotorCurrentTable title="Motor current" page />
        </div>
      </PanelCard>
    </div>
  );
}

/** Link and power: the laptop link and the robot's power over the last 2, 5, or 10 minutes (no robot request). */
function LinkPowerCard() {
  const [windowMin, setWindowMin] = useState<LinkWindowMin>(5);
  return (
    <PanelCard icon="wifi" title="Link and power" sub="Laptop link and robot power">
      <div className="sp-col" style={{ gap: 10 }}>
        <div className="diag-head">
          <LinkWindowPicker value={windowMin} onChange={setWindowMin} />
        </div>
        <LinkChart windowMin={windowMin} page />
      </div>
    </PanelCard>
  );
}

/** The Robot health section: the Hubs card, the Link and power card, then the Loop card. */
export function HealthSection() {
  const params = useNav((s) => s.params);
  useEffect(() => {
    if (params.focus !== 'hubs') return;
    const id = window.setTimeout(() => {
      const el = document.getElementById('hardware-hubs');
      el?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
      el?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(id);
  }, [params]);
  return (
    <section className="diag-section" aria-label="Robot health">
      <HubsCard />
      <LinkPowerCard />
      <LoopCard />
    </section>
  );
}
