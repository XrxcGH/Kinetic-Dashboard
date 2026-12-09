// Settings > Network > Robot connection: how the laptop reaches the robot (Connect over: Automatic, Wi-Fi, or USB
// cable), the USB devices adb lists (pick one by serial), and which laptop adapter is on the robot network (two networks
// at once: a second Wi-Fi adapter for the robot while the built-in one stays on home Wi-Fi).  robot/link.ts has the
// rules; the main process runs adb (electron/ipc/usbLink.ts: host-side commands only, nothing changes on the robot).
import { useCallback, useEffect, useState } from 'react';
import { CONNECT_OVER, type ConnectOver, type NetAdapter, type UsbLinkStatus } from '@shared/ipc';
import { isElectron, ipcErrorText, native } from '../../lib/ipc';
import { openDoc } from '../../lib/nav';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { useRobot } from '../../robot/store';
import { CONNECT_OVER_LABEL, NOT_ON_ROBOT_NETWORK, robotNetworkText, USB_BROWSER_TEXT } from '../../robot/link';
import { Icon, IC, Row } from './blocks';

const OVER_HINT: Record<ConnectOver, string> = {
  auto: 'USB when exactly one Control Hub is plugged into this laptop, else Wi-Fi at the robot address.',
  wifi: 'The robot address, over the network this laptop is on.',
  usb: "A USB cable from this laptop to the Control Hub or Robot Controller phone. The laptop's Wi-Fi can stay on another network.",
};

/** The robot network line; over USB, not being on the robot network is fine, so it does not suggest USB again. */
function networkLine(text: string, overUsb: boolean): string {
  return overUsb && text === NOT_ON_ROBOT_NETWORK ? 'This laptop is not on the robot network, which is fine over USB.' : text;
}

/** How often the device list and adapters are read again while this card is on screen. */
const REFRESH_MS = 5000;

export function ConnectOverRows() {
  const over = useRobot((s) => s.connectOver);
  const usbSerial = useRobot((s) => s.usbSerial);
  const host = useRobot((s) => s.host);
  const link = useRobot((s) => s.link);
  const competition = useRobot((s) => s.competitionLocal);
  const [usb, setUsb] = useState<UsbLinkStatus | null>(null);
  const [adapters, setAdapters] = useState<NetAdapter[] | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!isElectron) return;
    setBusy(true);
    try {
      const [st, ad] = await Promise.all([
        // Competition mode: no adb at all (the robot is off limits), only the laptop's own adapters.  Wi-Fi: no adb either.
        competition || over === 'wifi' ? Promise.resolve(null) : native.usbLink.status().catch((e) => ({ adb: null, adbHelp: ipcErrorText(e), devices: [] }) as UsbLinkStatus),
        native.usbLink.adapters().catch(() => [] as NetAdapter[]),
      ]);
      setUsb(st);
      setAdapters(ad);
    } finally {
      setBusy(false);
    }
  }, [competition, over]);

  useEffect(() => {
    void refresh();
    if (!isElectron) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && void refresh(), REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);

  const set = (o: ConnectOver) => useRobot.getState().setConnectOver(o);
  const devices = usb?.devices ?? [];
  const ready = devices.filter((d) => d.state === 'device');
  // The device in use.  USB cable: the one picked, else the one the link uses, else the only one.  Automatic ignores a
  // saved pick, so only the device the link uses is checked.
  const linkSerial = link?.kind === 'usb' ? link.serial : null;
  const current = over === 'usb' ? usbSerial ?? linkSerial ?? (ready.length === 1 ? ready[0].serial : null) : linkSerial;
  const deviceIds = devices.map((d) => d.serial);

  return (
    <>
      <Row label="Connect over" labelId="set-over-label" hint={OVER_HINT[over]}>
        <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-over-label" onKeyDown={(e) => rovingKeyDown(e, CONNECT_OVER, over, set)}>
          {CONNECT_OVER.map((o, i) => (
            <button key={o} role="radio" aria-checked={over === o} tabIndex={rovingTabIndex(CONNECT_OVER, over, i)} className={over === o ? 'active' : ''} onClick={() => set(o)}>
              {CONNECT_OVER_LABEL[o]}
            </button>
          ))}
        </div>
      </Row>

      {!isElectron ? (
        over === 'usb' && (
          <Row label="USB" hint={USB_BROWSER_TEXT}>
            <span className="badge off">USB not available</span>
          </Row>
        )
      ) : (
        over !== 'wifi' && (
          <Row
            label="USB devices"
            labelId="set-usb-label"
            stack
            hint={
              competition
                ? 'Competition mode is on, so Kinetic does not look for USB devices.'
                : usb == null
                  ? 'Looking for USB devices…'
                  : !usb.adb
                    ? usb.adbHelp
                    : usb.error
                      ? `adb could not list devices: ${usb.error}`
                      : devices.length === 0
                        ? 'None. Plug the Control Hub into this laptop with a USB-C data cable (a charge-only cable shows nothing).'
                        : over === 'usb'
                          ? 'Pick the robot. Kinetic forwards its ports to this laptop with adb and changes nothing on the robot.'
                          : 'Automatic uses USB only when exactly one Control Hub is listed. Pick a device to connect to it over the USB cable.'
            }
          >
            <div className="settings-usb">
              {usb?.adb && devices.length > 0 && (
                <div
                  className="settings-presets settings-usb-devices"
                  role="radiogroup"
                  aria-labelledby="set-usb-label"
                  onKeyDown={(e) =>
                    current &&
                    rovingKeyDown(e, deviceIds, current, (id) => {
                      const d = devices.find((x) => x.serial === id);
                      if (d?.state === 'device') useRobot.getState().setConnectOver('usb', id);
                    })
                  }
                >
                  {devices.map((d, i) => {
                    const on = d.serial === current;
                    const state = d.state === 'device' ? (d.controlHub ? 'Control Hub' : 'USB device') : d.state === 'unauthorized' ? 'Not allowed yet' : 'Offline';
                    return (
                      <button
                        key={d.serial}
                        role="radio"
                        aria-checked={on}
                        aria-disabled={d.state !== 'device'}
                        tabIndex={current ? rovingTabIndex(deviceIds, current, i) : i === 0 ? 0 : -1}
                        className={`settings-preset ${on ? 'active' : ''}`}
                        title={`Serial ${d.serial}`}
                        onClick={() => d.state === 'device' && useRobot.getState().setConnectOver('usb', d.serial)}
                      >
                        <span className="settings-preset-check" aria-hidden="true">
                          {on && <Icon d={IC.check} size={13} />}
                        </span>
                        <span className="settings-preset-text">
                          <span className="settings-preset-label">{d.model ?? state}</span>
                          <span className="settings-preset-addr">
                            {d.model ? `${state} · ` : ''}
                            <span className="mono">{d.serial}</span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="toolbar">
                <button type="button" className={`btn small ${busy ? 'busy' : ''}`} onClick={() => void refresh()} disabled={busy} title="Look for USB devices and adapters again">
                  Refresh
                </button>
                <button type="button" className="btn small ghost" onClick={() => void openDoc('settings.md', 'connect-over')}>
                  How to connect over USB
                </button>
              </div>
            </div>
          </Row>
        )
      )}

      {isElectron && (
        <Row label="Laptop adapters" hint="One Wi-Fi adapter joins one network. For home Wi-Fi and the robot at once, add a second (USB) Wi-Fi adapter, or connect over USB.">
          <span className="settings-status" role="status">
            <span className="hint settings-status-err">{adapters == null ? 'Checking the adapters…' : networkLine(robotNetworkText(adapters, host), link?.kind === 'usb')}</span>
          </span>
        </Row>
      )}
    </>
  );
}
