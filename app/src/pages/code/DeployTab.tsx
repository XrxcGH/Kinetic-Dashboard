// Code & Deploy, Deploy tab: install the APK over Wi-Fi or USB with adb and check what the robot runs.  Its steps
// and output show in the Output card.  While the USB choice is shown, the USB list is read again every 3 s (window
// visible, one read at a time), and a note says when the saved choice does not match (deployTarget.ts).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AdbDevice } from '@shared/ipc';
import { ipcErrorText, native } from '../../lib/ipc';
import { useAppSetting } from '../../lib/appSettings';
import { notify, notifyError } from '../../components/toast';
import { buildAndDeploy, useCode } from './codeStore';
import { WIFI_ADB } from '@shared/names';
import { Icon } from '../../components/icons';
import { Callout } from '../../components/pageKit';
import { AsyncButton, useBuildOptions, type Ctx } from './shared';
import { saveEditorBefore } from '../editor/editorSaveGuard';
import { useRobot } from '../../robot/store';
import { suggestDeployTarget, USB_POLL_MS } from './deployTarget';

export function DeployTab({ ctx, onBuildSettings }: { ctx: Ctx; onBuildSettings(): void }) {
  const [kind, setKind] = useAppSetting<'wifi' | 'usb'>('deployTarget', 'wifi');
  const [address, setAddress] = useAppSetting<string>('deployWifiAddress', WIFI_ADB);
  const [restart, setRestart] = useAppSetting<boolean>('restartAfterInstall', true);
  const [devices, setDevices] = useState<AdbDevice[] | null>(null);
  const [devError, setDevError] = useState<string | null>(null);
  const [serial, setSerial] = useState('');
  const status = useCode((s) => s.status);
  const pipeline = useCode((s) => s.pipelineRunning);
  const busy = status === 'running' || pipeline;
  const o = useBuildOptions(ctx);
  const chosen = ctx.tools?.jdks.find((j) => j.path === o.jdk);

  // One adb devices read at a time: a read already under way is shared (the 3 s poll and the Refresh button).
  const reading = useRef<Promise<void> | null>(null);
  const refresh = useCallback((): Promise<void> => {
    if (reading.current) return reading.current;
    const run = (async () => {
      try {
        const d = await native.adb.devices();
        setDevices(d);
        setDevError(null);
        setSerial((cur) => (d.some((x) => x.serial === cur) ? cur : (d.find((x) => x.transport === 'usb' && x.state === 'device')?.serial ?? '')));
      } catch (e) {
        setDevices([]);
        setDevError(ipcErrorText(e));
      } finally {
        reading.current = null;
      }
    })();
    reading.current = run;
    return run;
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  // The USB choice: a plugged-in Control Hub shows up by itself.
  useEffect(() => {
    if (kind !== 'usb') return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && void refresh(), USB_POLL_MS);
    return () => clearInterval(t);
  }, [kind, refresh]);
  // How the app's own link reaches the robot now (for the note): a simulator, over USB, over Wi-Fi, or not connected.
  const linkNow = useRobot((s) =>
    s.source === 'live' && s.status === 'connected' && s.hello ? (s.hello.robot.sim ? 'sim' : s.link?.kind === 'usb' ? 'usb' : 'wifi') : null,
  );

  const usb = (devices ?? []).filter((d) => d.transport === 'usb');
  const wifiConnected = (devices ?? []).some((d) => d.transport === 'wifi' && d.state === 'device' && d.serial === (address.includes(':') ? address : `${address}:5555`));
  const target = kind === 'wifi' ? ({ kind: 'wifi', address } as const) : ({ kind: 'usb', serial } as const);
  const targetOk = kind === 'wifi' ? !!address.trim() : !!serial;
  const canDeploy = !!ctx.info?.isFtcProject && targetOk && !busy;
  const note = suggestDeployTarget({
    saved: kind,
    usbReady: devices == null ? null : usb.some((d) => d.state === 'device'),
    link: linkNow === 'sim' ? null : linkNow,
    sim: linkNow === 'sim',
  });

  const connect = async () => {
    const r = await native.adb.connect(address);
    if (r.ok) notify((r.stdout || 'Connected.').trim(), 'ok');
    else notify(`${(r.stdout + r.stderr).trim()}\nIs the laptop on the robot Wi-Fi?`, 'err', { title: 'adb connect failed' });
    void refresh();
  };
  const deploy = async (build: boolean, apkPath?: string) => {
    // Build & Deploy builds the files on disk: unsaved Code Editor text is saved first, or left out on the student's say.
    if (build && !(await saveEditorBefore('building and deploying'))) return;
    try {
      const ok = await buildAndDeploy({
        dir: ctx.dir,
        jdk: o.jdk || undefined,
        offline: o.offline,
        target,
        restart,
        build,
        apk: apkPath,
        hasLib: !!ctx.info?.hasKinetic,
        hasKineticGradle: !!ctx.info?.hasKineticGradle,
        hasGit: !!ctx.info?.git,
      });
      notify(ok ? 'Deployed to the robot.' : 'Deploy stopped: see the step list.', ok ? 'ok' : 'err');
    } catch (e) {
      notifyError('Could not deploy to the robot', e);
    }
    void refresh();
  };
  const installOther = async () => {
    const p = await native.dialog.openFile('Choose an APK to install', [{ name: 'Android app', extensions: ['apk'] }]);
    if (p) await deploy(false, p);
  };

  return (
    <>
      <div className="cd-field">
        <div className="cd-label-row">
          <span className="cd-field-label" id="target-label">
            How is the robot connected?
          </span>
          {kind === 'wifi' ? (
            <span className={`badge ${wifiConnected ? 'ok' : 'off'}`}>{wifiConnected ? '✓ adb connected' : '○ adb not connected'}</span>
          ) : (
            <span className={`badge ${serial ? 'ok' : 'off'}`}>{serial ? '✓ USB device ready' : '○ No USB device'}</span>
          )}
        </div>
        <div className="cd-choices" role="radiogroup" aria-labelledby="target-label">
          {(
            [
              ['wifi', 'Wi-Fi', 'This laptop is on the robot Wi-Fi', 'wifi'],
              ['usb', 'USB cable', 'The Control Hub is plugged into this laptop', 'usb'],
            ] as const
          ).map(([id, label, hint, icon]) => (
            <button
              key={id}
              role="radio"
              aria-checked={kind === id}
              className={`cd-choice ${kind === id ? 'active' : ''}`}
              onClick={() => setKind(id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setKind(id === 'wifi' ? 'usb' : 'wifi');
                  const other = e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-kind="${id === 'wifi' ? 'usb' : 'wifi'}"]`);
                  other?.focus();
                }
              }}
              data-kind={id}
              tabIndex={kind === id ? 0 : -1}
            >
              <span className="cd-choice-icon" aria-hidden>
                <Icon name={icon} size={18} />
              </span>
              <span className="cd-choice-text">
                <span className="cd-choice-title">{label}</span>
                <span className="cd-choice-hint">{hint}</span>
              </span>
              <span className="cd-choice-mark" aria-hidden>
                <Icon name="check" size={12} />
              </span>
            </button>
          ))}
        </div>
      </div>
      {note.kind === 'useWifi' ? (
        <Callout kind="warn" role="status">
          {note.text}
          <div className="cd-actions" style={{ marginTop: 10 }}>
            <button type="button" className="btn small" onClick={() => setKind('wifi')} title="Deploy over Wi-Fi instead of the USB cable">
              <Icon name="wifi" size={14} /> Use Wi-Fi
            </button>
          </div>
        </Callout>
      ) : note.kind === 'sim' ? (
        <Callout role="status">{note.text}</Callout>
      ) : null}
      {kind === 'wifi' ? (
        <div className="cd-field fade-in">
          <label htmlFor="wifi-addr">Robot address for adb</label>
          <div className="cd-inline">
            <input id="wifi-addr" className="input mono" value={address} onChange={(e) => setAddress(e.target.value)} placeholder={WIFI_ADB} />
            <AsyncButton onClick={connect} disabled={!address.trim() || busy} title="Run adb connect now (Deploy also does this by itself)">
              <Icon name="wifi" /> Connect
            </AsyncButton>
          </div>
          <span className={`hint ${wifiConnected ? 'text-go' : ''}`}>
            {wifiConnected ? '✓ adb is connected to the robot.' : `Join the robot Wi-Fi first. Deploy connects automatically. A Control Hub answers at ${WIFI_ADB}.`}
          </span>
        </div>
      ) : (
        <div className="cd-field fade-in">
          <span className="cd-field-label">USB devices</span>
          {usb.length === 0 ? (
            devices == null ? (
              <span className="hint">
                <span className="spinner" aria-hidden /> Looking for devices…
              </span>
            ) : (
              <Callout>No USB device found. Plug the Control Hub into this laptop (some cables only charge), then press Refresh.</Callout>
            )
          ) : (
            <ul className="cd-file-list" role="radiogroup" aria-label="USB devices">
              {usb.map((d) => (
                <li key={d.serial}>
                  <label className="checkbox" style={{ flex: 1, minWidth: 0 }}>
                    <input type="radio" name="usb-device" checked={serial === d.serial} onChange={() => setSerial(d.serial)} disabled={d.state !== 'device'} />
                    <span className="truncate" title={`Serial ${d.serial}`}>
                      {d.model ?? d.serial}
                    </span>
                  </label>
                  <span className={`badge ${d.state === 'device' ? 'ok' : 'warn'}`}>{d.state === 'device' ? '✓ Ready' : `! ${d.state.charAt(0).toUpperCase() + d.state.slice(1)}`}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="cd-actions">
            <AsyncButton className="btn small" onClick={refresh} ariaLabel="Refresh the device list" title="Look for USB devices again">
              <Icon name="refresh" size={14} /> Refresh
            </AsyncButton>
          </div>
        </div>
      )}
      {devError && <Callout kind="err">{devError}</Callout>}
      <label className="checkbox" title="After the install, start the robot app again so the new code runs">
        <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} />
        Restart the robot app after install
      </label>
      <div className="cd-actions">
        <button
          className="btn go cd-big-btn"
          onClick={() => void deploy(true)}
          disabled={!canDeploy}
          title="Build the APK, install it on the robot, and check that the robot runs it"
        >
          <Icon name="rocket" size={18} /> Build &amp; Deploy
        </button>
        <button className="btn" onClick={() => void deploy(false)} disabled={!canDeploy} title="Install the APK from the last build, without building again">
          Install last build
        </button>
        <button className="btn ghost" onClick={() => void installOther()} disabled={!targetOk || busy} title="Install any .apk file from this laptop">
          Install an .apk…
        </button>
      </div>
      <span className="hint cd-build-note">
        {!ctx.info?.isFtcProject
          ? 'Choose an FTC project folder first (Project card, Folder tab).'
          : `Builds with ${chosen ? `Java ${chosen.version}` : 'no JDK yet'}, ${o.offline ? 'offline' : 'online'}.`}{' '}
        {ctx.info?.isFtcProject && (
          <button type="button" className="btn ghost small" onClick={onBuildSettings}>
            Change on the Build tab
          </button>
        )}
      </span>
    </>
  );
}
