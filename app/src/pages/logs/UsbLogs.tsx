// The Robot log tab's file lists (DIAGNOSTICS-SPEC §4.6, plan 6b T17).
//   UsbLogs: desktop app only.  Lists adb devices, then the candidate files of the chosen one (robot and driver station
//     logs at the top of shared storage and in FIRST, FIRST/matchlogs, and the configuration files FIRST/*.xml).
//     Open pulls a file into <userData>/robot-logs/<serial>/ and shows it in the viewer; Save as… pulls it where the
//     user picks; "Pull configuration files" copies FIRST/*.xml.  Nothing on the device changes.  USB needs no robot Wi-Fi.  In competition mode it
//     asks first ("never while queued or on the field", Q5) and offers USB devices only, never Wi-Fi adb (R704).
//   WifiLogFiles: the same list over the robot Wi-Fi, from HTTP_ENDPOINTS.logsList (robots with features.logsFull).
// The path rules live in shared/ipc.ts (usbCandidates, isDevicePullPath); electron/ipc/adb.ts enforces them again.
import { useCallback, useEffect, useRef, useState } from 'react';
import { HTTP_ENDPOINTS } from '@shared/protocol';
import { PRODUCT } from '@shared/names';
import { USB_LOG_DIRS, usbCandidates, usbLocalName, type AdbDevice, type UsbFileKind } from '@shared/ipc';
import { ipcErrorText, isElectron, native } from '../../lib/ipc';
import { robotHttpUrl, robotRequestsBlocked, robotServerEndpoint, useRobot } from '../../robot/store';
import { browserDownload } from '../../lib/files';
import { formatBytes } from '../../lib/format';
import { notify, notifyError } from '../../components/toast';
import { askConfirm } from '../../components/Modal';
import { Icon } from '../../components/icons';
import { Callout } from '../../components/pageKit';

/** A file opened from one of the lists, for the viewer. */
export interface OpenedFile {
  text: string;
  /** The file's name on the device or robot. */
  name: string;
  /** Where it came from, for the status line: "Control Hub (serial)" or "the robot". */
  from: string;
  /** The robot sent only the last 32 MB (Wi-Fi). */
  truncated: boolean;
  /** The pulled copy on this laptop (USB). */
  localPath?: string;
}

interface ListedFile {
  /** Device path (USB) or listed name (Wi-Fi): the key and what Open and Save as… ask for. */
  id: string;
  name: string;
  size: number;
  modified: number;
  kind: UsbFileKind;
}

/** What both lists take from the Robot log tab: the open state of the list (it takes the log view's place while open). */
interface PanelProps {
  reload: number;
  /** The viewer holds a log or file to go back to (otherwise the open list offers no "Show the log"). */
  hasLog: boolean;
  listOpen: boolean;
  onListOpen(open: boolean): void;
  onOpen(f: OpenedFile): void;
}

const KIND_LABEL: Record<UsbFileKind, string> = { log: 'Log', match: 'Match log', config: 'Configuration' };

/** Asked once per app run: the competition-mode USB confirmation (cleared when competition mode is turned off). */
let competitionUsbOk = false;
// Cleared here, not in the panel: the panel unmounts in the same render that turns competition mode off.
useRobot.subscribe((s) => {
  if (!robotRequestsBlocked(s)) competitionUsbOk = false;
});

function shortDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function deviceLabel(d: AdbDevice): string {
  const name = d.model?.trim() || 'Android device';
  const how = d.transport === 'wifi' ? ', over Wi-Fi' : '';
  const state = d.state === 'device' ? '' : ` (${d.state})`;
  return `${name} · ${d.serial}${how}${state}`;
}

/** Save dialog filters for a device or robot file: XML for configuration files, else text. */
export function textFilters(name: string) {
  return /\.xml$/i.test(name) ? [{ name: 'XML', extensions: ['xml'] }] : [{ name: 'Text', extensions: ['txt', 'log'] }];
}

// ================================================================================================ shared list

function FileList({
  files,
  busy,
  label,
  onOpen,
  onSave,
}: {
  files: ListedFile[];
  busy: string | null;
  label: string;
  onOpen(f: ListedFile): void;
  onSave(f: ListedFile): void;
}) {
  return (
    <div className="lf-list table-box" role="region" aria-label={label} tabIndex={0}>
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Modified</th>
            <th>Size</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.id}>
              <td className="lf-name" title={f.id}>
                <div className="lf-name-in">
                  <Icon name="file" size={14} />
                  <span className="lf-name-text">{f.name}</span>
                  <span className="badge lf-kind">{KIND_LABEL[f.kind]}</span>
                </div>
              </td>
              <td className="muted">{shortDate(f.modified)}</td>
              <td className="muted mono">{formatBytes(f.size)}</td>
              <td>
                <div className="lf-actions">
                  <button
                    className={`btn small ${busy === `open:${f.id}` ? 'busy' : ''}`}
                    onClick={() => onOpen(f)}
                    disabled={!!busy}
                    title="Show this file in the viewer below"
                    aria-label={`Open ${f.name}`}
                  >
                    Open
                  </button>
                  <button
                    className={`btn small ghost ${busy === `save:${f.id}` ? 'busy' : ''}`}
                    onClick={() => onSave(f)}
                    disabled={!!busy}
                    title="Save a copy of this file on this computer"
                    aria-label={`Save as… ${f.name}`}
                  >
                    Save as…
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ListToggle({ open, count, onToggle }: { open: boolean; count: number; onToggle(): void }) {
  return (
    <button
      className="btn small ghost lf-toggle"
      onClick={onToggle}
      aria-expanded={open}
      title={open ? 'Hide the file list and show the log' : 'Show the file list in place of the log'}
    >
      <Icon name="chevron" size={14} className={open ? 'lf-up' : 'lf-down'} />
      {open ? 'Show the log' : `Files (${count})`}
    </button>
  );
}

// ================================================================================================ USB

export function UsbLogs({ competition, reload, hasLog, listOpen, onListOpen, onOpen }: PanelProps & { competition: boolean }) {
  const [allowed, setAllowed] = useState(!competition || competitionUsbOk);
  const [devices, setDevices] = useState<AdbDevice[] | null>(null);
  const [serial, setSerial] = useState('');
  const [files, setFiles] = useState<ListedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const serialRef = useRef(serial);
  serialRef.current = serial;

  useEffect(() => {
    setAllowed(!competition || competitionUsbOk);
  }, [competition]);

  const listFiles = useCallback(async (s: string) => {
    if (!s) {
      setFiles(null);
      return;
    }
    setListing(true);
    try {
      const all = await native.adb.listFiles([...USB_LOG_DIRS], s);
      if (serialRef.current !== s) return;
      setFiles(usbCandidates(all).map((f) => ({ id: f.path, name: f.name, size: f.size, modified: f.modified, kind: f.kind })));
      setError(null);
    } catch (e) {
      if (serialRef.current !== s) return;
      setFiles(null);
      setError(ipcErrorText(e));
    } finally {
      setListing(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    setListing(true);
    try {
      const found = await native.adb.devices();
      // Competition mode: USB only.  Wi-Fi adb is the robot network (R704), so it is never offered then.
      const list = competition ? found.filter((d) => d.transport === 'usb') : found;
      setDevices(list);
      setError(null);
      const cur = serialRef.current;
      const keep = list.find((d) => d.serial === cur && d.state === 'device');
      const next = keep ?? list.find((d) => d.transport === 'usb' && d.state === 'device') ?? list.find((d) => d.state === 'device');
      const s = next?.serial ?? '';
      setSerial(s);
      serialRef.current = s;
      await listFiles(s);
    } catch (e) {
      setDevices([]);
      setFiles(null);
      setError(ipcErrorText(e));
    } finally {
      setListing(false);
    }
  }, [competition, listFiles]);

  useEffect(() => {
    if (isElectron && allowed) void refresh();
  }, [allowed, refresh, reload]);

  if (!isElectron) {
    return (
      <div className="lf-panel">
        <Callout kind="info" className="lf-callout">
          Pulling logs over a USB cable needs the {PRODUCT} desktop app, which runs adb on this computer. In the browser, choose a
          Wi-Fi source.
        </Callout>
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className={`lf-panel ${listOpen ? 'open' : ''}`}>
        <Callout kind="warn" className="lf-callout">
          <span>
            Competition mode is on, so Kinetic makes no robot connection. A USB cable in the pits still works for reading logs: never
            while queued or on the field.
          </span>
          <span className="lf-callout-actions">
            <button
              className="btn small"
              onClick={async () => {
                const ok = await askConfirm({
                  title: 'Pull logs over USB?',
                  message:
                    'Only in the pits, with a USB cable. Never while queued or on the field. Kinetic lists USB devices only and never uses Wi-Fi adb in competition mode.',
                  okLabel: 'Use USB',
                });
                if (!ok) return;
                competitionUsbOk = true;
                setAllowed(true);
              }}
            >
              <Icon name="usb" size={14} /> Use USB in the pits…
            </button>
          </span>
        </Callout>
      </div>
    );
  }

  const device = devices?.find((d) => d.serial === serial) ?? null;
  const from = device ? `${device.model?.trim() || 'the device'} (${device.serial})` : 'the device';
  const configs = (files ?? []).filter((f) => f.kind === 'config');
  const unready = (devices ?? []).filter((d) => d.state !== 'device');

  const openFile = async (f: ListedFile) => {
    setBusy(`open:${f.id}`);
    try {
      const local = await native.adb.pullLog(f.id, serial);
      const text = await native.fs.readText(local);
      onOpen({ text, name: f.name, from, truncated: false, localPath: local });
    } catch (e) {
      notifyError(`Could not open ${f.name}`, ipcErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  const saveFile = async (f: ListedFile) => {
    const dest = await native.dialog.saveFile(`Save ${f.name}`, usbLocalName(f.id), textFilters(f.name));
    if (!dest) return;
    setBusy(`save:${f.id}`);
    try {
      const written = await native.adb.pullLog(f.id, serial, dest);
      notify(`Saved ${f.name} to ${written}.`, 'ok', { action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(written) } });
    } catch (e) {
      notifyError(`Could not save ${f.name}`, ipcErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  const pullConfigs = async () => {
    setBusy('configs');
    try {
      let last = '';
      for (const f of configs) last = await native.adb.pullLog(f.id, serial);
      notify(
        `Copied ${configs.length} configuration ${configs.length === 1 ? 'file' : 'files'} from ${from} to this computer.`,
        'ok',
        { action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(last) } },
      );
    } catch (e) {
      notifyError('Could not pull the configuration files', ipcErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`lf-panel ${listOpen ? 'open' : ''}`}>
      <div className="lf-head">
        <select
          className="select small lf-device"
          aria-label="USB device"
          value={serial}
          disabled={!devices?.length}
          title="The Control Hub, Driver Hub, or Driver Station phone plugged into this computer"
          onChange={(e) => {
            const s = e.target.value;
            setSerial(s);
            serialRef.current = s;
            onListOpen(true);
            void listFiles(s);
          }}
        >
          {!devices?.length && <option value="">{devices == null ? 'Looking for devices…' : 'No device found'}</option>}
          {devices?.map((d) => (
            <option key={d.serial} value={d.serial} disabled={d.state !== 'device'}>
              {deviceLabel(d)}
            </option>
          ))}
        </select>
        <button
          className={`btn small ${listing ? 'busy' : ''}`}
          onClick={() => void refresh()}
          disabled={listing}
          title="Look for devices again and list their files"
        >
          {!listing && <Icon name="refresh" size={14} />} Refresh
        </button>
        {files != null && (hasLog || !listOpen) && <ListToggle open={listOpen} count={files.length} onToggle={() => onListOpen(!listOpen)} />}
        <div className="spacer" />
        <button
          className={`btn small ${busy === 'configs' ? 'busy' : ''}`}
          onClick={() => void pullConfigs()}
          disabled={!configs.length || !!busy}
          title={
            configs.length
              ? 'Copy the robot configuration files (FIRST/*.xml) to this computer; nothing on the device changes'
              : 'No configuration files (FIRST/*.xml) on this device'
          }
        >
          {busy !== 'configs' && <Icon name="download" size={14} />} Pull configuration files
        </button>
      </div>
      {listOpen && (
        <p className="lf-note">
          USB needs no robot Wi-Fi, so it is the way to review a match. Plug in a Driver Hub or a Driver Station phone the same way to
          read its logs.
        </p>
      )}
      {error && (
        <Callout kind="err" role="alert" className="lf-callout">
          {error}
        </Callout>
      )}
      {!error && devices != null && devices.length === 0 && (
        <Callout kind="info" role="status" className="lf-callout">
          No device found. Connect the Control Hub, Driver Hub, or Driver Station phone to this computer with a USB data cable, then
          press Refresh.
        </Callout>
      )}
      {listOpen && !error && unready.length > 0 && (
        <Callout kind="warn" role="status" className="lf-callout">
          {unready.some((d) => d.state === 'unauthorized')
            ? "Allow USB debugging on the device's screen, then press Refresh."
            : `A device is not ready (${unready[0].state}). Unplug it, plug it in again, then press Refresh.`}
        </Callout>
      )}
      {listOpen && files != null && files.length > 0 && (
        <FileList files={files} busy={busy} label={`Files on ${from}`} onOpen={(f) => void openFile(f)} onSave={(f) => void saveFile(f)} />
      )}
      {listOpen && files != null && files.length === 0 && !error && (
        <p className="lf-note">No logs, match logs, or configuration files on {from}.</p>
      )}
      {listOpen && files == null && listing && (
        <p className="lf-note" role="status">
          Listing the files…
        </p>
      )}
    </div>
  );
}

// ================================================================================================ Wi-Fi

interface RobotListed {
  name: string;
  size: number;
  modified: number;
}

async function fetchRobot(path: string, timeoutMs: number): Promise<Response> {
  if (robotRequestsBlocked()) throw new Error('Competition mode is on');
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(robotHttpUrl(path), { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    return res;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The robot did not answer in time');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches one listed robot file (HTTP_ENDPOINTS.logFile); the robot sends at most its last 32 MB. */
async function fetchRobotFile(name: string): Promise<{ text: string; truncated: boolean }> {
  const res = await fetchRobot(HTTP_ENDPOINTS.logFile + encodeURIComponent(name), 120_000);
  return { text: await res.text(), truncated: res.headers.get('X-Kinetic-Truncated') === '1' };
}

export function WifiLogFiles({ reload, hasLog, listOpen, onListOpen, onOpen }: PanelProps) {
  const status = useRobot((s) => s.status);
  const [files, setFiles] = useState<ListedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setListing(true);
    try {
      const res = await fetchRobot(HTTP_ENDPOINTS.logsList, 12_000);
      const raw: unknown = await res.json();
      const list = (Array.isArray(raw) ? raw : []).filter(
        (f): f is RobotListed => !!f && typeof f.name === 'string' && typeof f.size === 'number' && typeof f.modified === 'number',
      );
      setFiles(
        list
          .map((f): ListedFile => ({ id: f.name, name: f.name, size: f.size, modified: f.modified, kind: /^robotControllerLog/i.test(f.name) ? 'log' : 'match' }))
          .sort((a, b) => (a.kind === b.kind ? b.modified - a.modified : a.kind === 'log' ? -1 : 1)),
      );
      setError(null);
    } catch (e) {
      setFiles(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setListing(false);
    }
  }, []);

  useEffect(() => {
    if (status === 'connected') void refresh();
  }, [status, refresh, reload]);

  const openFile = async (f: ListedFile) => {
    setBusy(`open:${f.id}`);
    try {
      const r = await fetchRobotFile(f.name);
      onOpen({ text: r.text, name: f.name, from: 'the robot', truncated: r.truncated });
    } catch (e) {
      notifyError(`Could not open ${f.name}`, e);
    } finally {
      setBusy(null);
    }
  };

  const saveFile = async (f: ListedFile) => {
    try {
      if (isElectron) {
        const dest = await native.dialog.saveFile(`Save ${f.name}`, f.name, textFilters(f.name));
        if (!dest) return;
        setBusy(`save:${f.id}`);
        if (robotRequestsBlocked()) throw new Error('Competition mode is on');
        const ep = robotServerEndpoint();
        const written = (await native.robot.downloadRobotFile(ep.host, ep.port, f.name, dest, ep.rcPort)) || dest;
        notify(`Saved ${f.name} to ${written}.`, 'ok', { action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(written) } });
      } else {
        setBusy(`save:${f.id}`);
        browserDownload(f.name, (await fetchRobotFile(f.name)).text);
      }
    } catch (e) {
      notifyError(`Could not save ${f.name}`, isElectron ? ipcErrorText(e) : e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`lf-panel ${listOpen ? 'open' : ''}`}>
      <div className="lf-head">
        <span className="lf-title" title="The robot log and the match logs the robot keeps, over the robot Wi-Fi">
          Files on the robot
        </span>
        <button
          className={`btn small ${listing ? 'busy' : ''}`}
          onClick={() => void refresh()}
          disabled={listing || status !== 'connected'}
          title="List the robot's log files again"
        >
          {!listing && <Icon name="refresh" size={14} />} Refresh
        </button>
        {files != null && (hasLog || !listOpen) && <ListToggle open={listOpen} count={files.length} onToggle={() => onListOpen(!listOpen)} />}
      </div>
      {listOpen && <p className="lf-note">To review a match without the robot Wi-Fi, choose USB as the source and use a cable.</p>}
      {status !== 'connected' && (
        <Callout kind="info" role="status" className="lf-callout">
          Connect to the robot to list its files.
        </Callout>
      )}
      {error && status === 'connected' && (
        <Callout kind="err" role="alert" className="lf-callout">
          Could not list the robot&apos;s files: {error}.
        </Callout>
      )}
      {listOpen && files != null && files.length > 0 && (
        <FileList files={files} busy={busy} label="Files on the robot" onOpen={(f) => void openFile(f)} onSave={(f) => void saveFile(f)} />
      )}
      {listOpen && files != null && files.length === 0 && <p className="lf-note">The robot lists no log files.</p>}
    </div>
  );
}
