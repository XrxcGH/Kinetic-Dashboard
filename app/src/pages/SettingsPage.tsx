// Settings: connection, appearance, project folder, dashboard layouts, automatic tabs, shortcuts, and about.
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PORT, DEFAULT_ROBOT_HOST, PROTOCOL_VERSION } from '@shared/protocol';
import type { AppInfo } from '@shared/ipc';
import { useRobot } from '../robot/store';
import { useTheme } from '../lib/theme';
import { useNav } from '../lib/nav';
import { isElectron, native } from '../lib/ipc';
import { Switch } from '../components/Switch';
import { askConfirm, askText } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { chooseProjectDir, getAppSetting, setAppSetting, useProjectDir } from '../components/appSettings';
import { fileStamp, openTextFile, saveTextFile } from '../components/files';
import { UI_SCALES, setUiScale, useUiScale } from '../components/uiScale';
import {
  deleteLayout,
  listLayouts,
  readNamedLayout,
  renameLayout,
  saveLayoutAs,
  setAutoSwitch,
  storeLayout,
  switchLayout,
  useLayout,
  validateLayout,
} from '../dashboard/layoutStore';
import { LoadFromRobotModal, SHORTCUTS, saveLayoutToRobot } from '../dashboard/dialogs';
import { DEFAULT_TESTING_PATTERNS, setTestingPatterns, type TestingPatterns } from '../dashboard/robotEvents';
import '../styles/settings.css';

const SECTIONS = [
  { id: 'connection', label: 'Connection' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'project', label: 'Project folder' },
  { id: 'layouts', label: 'Dashboard layouts' },
  { id: 'autotabs', label: 'Automatic tabs' },
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
  { id: 'about', label: 'About' },
];

export default function SettingsPage() {
  const params = useNav((s) => s.params);
  useEffect(() => {
    const section = typeof params.section === 'string' ? params.section : null;
    if (section) window.setTimeout(() => document.getElementById(`settings-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }, [params]);

  return (
    <div className="settings">
      <div className="page-header">
        <h1>Settings</h1>
        <span className="page-sub">Connection, appearance, layouts, and more. Changes are saved right away.</span>
      </div>
      <nav className="settings-jump" aria-label="Settings sections">
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#settings-${s.id}`}
            className="chip"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(`settings-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            {s.label}
          </a>
        ))}
      </nav>
      <div className="settings-grid stagger">
        <ConnectionSection />
        <AppearanceSection />
        <ProjectSection />
        <LayoutsSection />
        <AutoTabsSection />
        <ShortcutsSection />
        <AboutSection />
      </div>
    </div>
  );
}

function Section({ id, title, children, sub }: { id: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="panel settings-section" id={`settings-${id}`} aria-labelledby={`settings-${id}-title`}>
      <h2 id={`settings-${id}-title`} className="panel-title">
        {title}
      </h2>
      {sub && <p className="hint settings-sub">{sub}</p>}
      {children}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ connection

function ConnectionSection() {
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const status = useRobot((s) => s.status);
  const autoReconnect = useRobot((s) => s.autoReconnect);
  const lastError = useRobot((s) => s.lastError);
  const source = useRobot((s) => s.source);
  const [h, setH] = useState(host);
  const [p, setP] = useState(String(port));
  useEffect(() => {
    setH(host);
    setP(String(port));
  }, [host, port]);

  const connect = () => useRobot.getState().connect(h.trim() || DEFAULT_ROBOT_HOST, parseInt(p, 10) || DEFAULT_PORT);

  return (
    <Section id="connection" title="Connection" sub="The laptop talks to the robot over its Wi-Fi.">
      <div className="form-grid">
        <label className="label" htmlFor="set-host">
          Robot address
        </label>
        <div className="row">
          <input id="set-host" className="input mono" value={h} onChange={(e) => setH(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && connect()} />
          <span className="seg" role="group" aria-label="Common addresses">
            {[
              ['192.168.43.1', 'Control Hub'],
              ['192.168.49.1', 'Phone RC'],
              ['localhost', 'Simulator'],
            ].map(([addr, label]) => (
              <button key={addr} className={h === addr ? 'active' : ''} onClick={() => setH(addr)} title={addr}>
                {label}
              </button>
            ))}
          </span>
        </div>
        <label className="label" htmlFor="set-port">
          Port
        </label>
        <input id="set-port" className="input mono" style={{ width: 100 }} inputMode="numeric" value={p} onChange={(e) => setP(e.target.value.replace(/\D/g, ''))} />
        <span className="label">Reconnect automatically</span>
        <Switch checked={autoReconnect} onChange={(v) => useRobot.getState().setAutoReconnect(v)} label={autoReconnect ? 'ON' : 'OFF'} />
        <span className="label">Status</span>
        <span role="status" aria-live="polite">
          {source === 'replay' ? (
            <span className="badge info">⟲ Replaying a recording</span>
          ) : status === 'connected' ? (
            <span className="badge ok">✓ Connected</span>
          ) : status === 'connecting' ? (
            <span className="badge warn">… Connecting</span>
          ) : (
            <span className="badge err">✕ Not connected</span>
          )}
          {lastError && status !== 'connected' && <span className="hint"> {lastError}</span>}
        </span>
      </div>
      <div className="toolbar settings-actions">
        <button className="btn primary" onClick={connect} disabled={source === 'replay'}>
          Connect
        </button>
        <button className="btn" onClick={() => useRobot.getState().disconnect()} disabled={status === 'disconnected'}>
          Disconnect
        </button>
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ appearance

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const scale = useUiScale((s) => s.scale);
  return (
    <Section id="appearance" title="Appearance">
      <div className="form-grid">
        <span className="label">Theme</span>
        <span className="seg" role="radiogroup" aria-label="Theme">
          <button role="radio" aria-checked={theme === 'dark'} className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')}>
            ☾ Ink (dark)
          </button>
          <button role="radio" aria-checked={theme === 'light'} className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')}>
            ☀ Paper (light)
          </button>
        </span>
        <span className="label">UI scale</span>
        <span className="seg" role="radiogroup" aria-label="UI scale">
          {UI_SCALES.map((s) => (
            <button key={s} role="radio" aria-checked={scale === s} className={scale === s ? 'active' : ''} onClick={() => setUiScale(s)}>
              {Math.round(s * 100)} %
            </button>
          ))}
        </span>
      </div>
      <p className="hint">Bigger text helps when you read the screen from a step away. Animations follow your system's "reduce motion" setting.</p>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ project

function ProjectSection() {
  const [dir, setDir] = useProjectDir();
  return (
    <Section id="project" title="Project folder" sub="Your FTC robot code (the folder with TeamCode). Used by Write to code, Code & Deploy, and field docs.">
      <div className="row">
        <code className="code settings-path truncate" title={dir || 'Not set'}>
          {dir || 'Not set'}
        </code>
      </div>
      <div className="toolbar settings-actions">
        <button
          className="btn primary"
          disabled={!isElectron}
          onClick={() =>
            void chooseProjectDir(dir).then(
              (d) => d && notify(`Project folder set to ${d}.`, 'ok'),
              (e) => notifyError('Could not choose a folder', e),
            )
          }
        >
          Choose folder…
        </button>
        <button className="btn" disabled={!dir} onClick={() => setDir('')}>
          Clear
        </button>
        {!isElectron && <span className="hint">Choosing a folder needs the Kinetic desktop app.</span>}
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ layouts

function LayoutsSection() {
  const current = useLayout((s) => s.name);
  const lastSavedAt = useLayout((s) => s.lastSavedAt);
  const [list, setList] = useState<{ name: string; modified: number }[] | null>(null);
  const [robotModal, setRobotModal] = useState(false);
  const [pickBest, setPickBest] = useState(() => {
    try {
      return localStorage.getItem('kinetic.dropPickBest') === '1';
    } catch {
      return false;
    }
  });

  const reload = () => void listLayouts().then(setList, () => setList([]));
  useEffect(reload, [current, lastSavedAt]);

  const validName = (v: string) => (!v.trim() ? 'Type a name.' : /[\\/:*?"<>|]/.test(v) ? 'Do not use \\ / : * ? " < > or |.' : null);

  const saveAs = async () => {
    const name = await askText({ title: 'Save layout as', label: 'Layout name', initial: `${current} copy`, okLabel: 'Save', validate: validName });
    if (!name) return;
    await saveLayoutAs(name.trim());
    reload();
  };

  const rename = async (old: string) => {
    const name = await askText({ title: `Rename "${old}"`, label: 'New name', initial: old, okLabel: 'Rename', validate: validName });
    if (!name || name.trim() === old) return;
    try {
      await renameLayout(old, name.trim());
      notify(`Renamed to "${name.trim()}".`, 'ok');
    } catch (e) {
      notifyError('Rename failed', e);
    }
    reload();
  };

  const remove = async (name: string) => {
    const ok = await askConfirm({ title: `Delete the layout "${name}"?`, message: 'The file is deleted and cannot be brought back.', okLabel: 'Delete', danger: true });
    if (!ok) return;
    await deleteLayout(name);
    notify(`Deleted "${name}".`, 'ok');
    reload();
  };

  const exportOne = async (name: string) => {
    try {
      const l = await readNamedLayout(name);
      if (!l) throw new Error('The layout could not be read.');
      const path = await saveTextFile(`kinetic-layout-${name}-${fileStamp()}.json`, JSON.stringify(l, null, 2), [{ name: 'Layout JSON', extensions: ['json'] }], 'application/json');
      if (path) notify(`Exported "${name}".`, 'ok');
    } catch (e) {
      notifyError('Export failed', e);
    }
  };

  const importOne = async () => {
    try {
      const f = await openTextFile([{ name: 'Layout JSON', extensions: ['json'] }]);
      if (!f) return;
      const layout = validateLayout(JSON.parse(f.text));
      const base = f.name.replace(/^.*[\\/]/, '').replace(/\.json$/i, '');
      const name = await askText({ title: 'Import layout', label: 'Save it as', initial: base, okLabel: 'Import', validate: validName });
      if (!name) return;
      await storeLayout(name.trim(), layout);
      reload();
      if (await askConfirm({ title: `Use "${name.trim()}" now?`, message: 'The dashboard switches to the imported layout.', okLabel: 'Use it' })) await switchLayout(name.trim());
    } catch (e) {
      notifyError('Import failed', e);
    }
  };

  return (
    <Section
      id="layouts"
      title="Dashboard layouts"
      sub={`Layouts are saved automatically ${isElectron ? 'in the app data folder' : "in this browser's storage"}. Keep one per driver, robot, or event.`}
    >
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Saved</th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list === null && (
            <tr>
              <td colSpan={3}>
                <span className="spinner" /> Loading…
              </td>
            </tr>
          )}
          {list?.length === 0 && (
            <tr>
              <td colSpan={3} className="muted">
                No saved layouts yet.
              </td>
            </tr>
          )}
          {list?.map((l) => (
            <tr key={l.name}>
              <td>
                <strong className="truncate" title={l.name}>
                  {l.name}
                </strong>{' '}
                {l.name === current && <span className="badge info">● in use</span>}
              </td>
              <td className="muted">{l.modified ? new Date(l.modified).toLocaleString() : '—'}</td>
              <td>
                <div className="toolbar" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn small" disabled={l.name === current} onClick={() => void switchLayout(l.name)}>
                    Load
                  </button>
                  <button className="btn small ghost" onClick={() => void rename(l.name)}>
                    Rename
                  </button>
                  <button className="btn small ghost" onClick={() => void exportOne(l.name)}>
                    Export
                  </button>
                  <button className="btn small ghost" disabled={l.name === current} onClick={() => void remove(l.name)} aria-label={`Delete ${l.name}`}>
                    Delete
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="toolbar settings-actions">
        <button className="btn primary" onClick={() => void saveAs()}>
          Save current as…
        </button>
        <button className="btn" onClick={() => void importOne()}>
          Import JSON…
        </button>
        <span className="spacer" />
        <button className="btn" onClick={() => setRobotModal(true)} title="Load the layout stored on the robot (Ctrl+D on the dashboard)">
          Load from robot…
        </button>
        <button className="btn" onClick={() => void saveLayoutToRobot()} title="Store this layout on the robot so other laptops can load it">
          Save to robot
        </button>
      </div>
      <div className="settings-row">
        <Switch
          checked={pickBest}
          onChange={(v) => {
            setPickBest(v);
            try {
              localStorage.setItem('kinetic.dropPickBest', v ? '1' : '0');
            } catch {
              /* ignore */
            }
          }}
          label="When I drop a topic, use the best-fitting widget without asking"
        />
      </div>
      {robotModal && <LoadFromRobotModal onClose={() => setRobotModal(false)} />}
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ automatic tabs

function AutoTabsSection() {
  const autoSwitch = useLayout((s) => s.autoSwitch);
  const [groups, setGroups] = useState(DEFAULT_TESTING_PATTERNS.groups.join(', '));
  const [names, setNames] = useState(DEFAULT_TESTING_PATTERNS.names.join(', '));
  const loadedRef = useRef(false);

  useEffect(() => {
    void getAppSetting<TestingPatterns>('testingPatterns').then((p) => {
      loadedRef.current = true;
      if (p && Array.isArray(p.groups) && Array.isArray(p.names)) {
        setGroups(p.groups.join(', '));
        setNames(p.names.join(', '));
      }
    });
  }, []);

  const split = (s: string) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);

  const save = () => {
    const p: TestingPatterns = { groups: split(groups), names: split(names) };
    setTestingPatterns(p);
    void setAppSetting('testingPatterns', p);
    notify('Testing patterns saved.', 'ok', { timeoutMs: 1800 });
  };

  const reset = () => {
    setGroups(DEFAULT_TESTING_PATTERNS.groups.join(', '));
    setNames(DEFAULT_TESTING_PATTERNS.names.join(', '));
    setTestingPatterns(DEFAULT_TESTING_PATTERNS);
    void setAppSetting('testingPatterns', DEFAULT_TESTING_PATTERNS);
  };

  return (
    <Section
      id="autotabs"
      title="Automatic tabs"
      sub="The dashboard switches tabs with the robot: Autonomous OpModes select the Autonomous tab, TeleOp OpModes the TeleOp tab, test and tuning OpModes the Testing tab, and no OpMode the Disabled tab. Set a tab's mode by right-clicking it."
    >
      <div className="settings-row">
        <Switch
          checked={autoSwitch}
          onChange={setAutoSwitch}
          label={<span>Switch tabs automatically: <strong>{autoSwitch ? 'ON' : 'OFF'}</strong></span>}
        />
      </div>
      <div className="form-grid">
        <label className="label" htmlFor="set-groups">
          Testing if the group contains
        </label>
        <input id="set-groups" className="input" value={groups} onChange={(e) => setGroups(e.target.value)} onBlur={save} />
        <label className="label" htmlFor="set-names">
          Testing if the name contains
        </label>
        <input id="set-names" className="input" value={names} onChange={(e) => setNames(e.target.value)} onBlur={save} />
      </div>
      <p className="hint">Comma-separated, not case-sensitive. A manual tab click while an OpMode runs pauses switching until the next OpMode starts or stops.</p>
      <div className="toolbar settings-actions">
        <button className="btn" onClick={save}>
          Save patterns
        </button>
        <button className="btn ghost" onClick={reset}>
          Reset to defaults
        </button>
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ shortcuts

function ShortcutsSection() {
  return (
    <Section id="shortcuts" title="Keyboard shortcuts">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Keys</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map((s) => (
            <tr key={s.keys}>
              <td style={{ whiteSpace: 'nowrap' }}>
                <span className="kbd">{s.keys}</span>
              </td>
              <td>{s.what}</td>
            </tr>
          ))}
          <tr>
            <td>
              <span className="kbd">Space</span>
            </td>
            <td>Play or pause a replay</td>
          </tr>
        </tbody>
      </table>
    </Section>
  );
}

// ------------------------------------------------------------------------------------------------ about

function AboutSection() {
  const hello = useRobot((s) => s.hello);
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    if (isElectron) void native.app.info().then(setInfo, () => setInfo(null));
  }, []);
  return (
    <Section id="about" title="About Kinetic">
      <div className="kv">
        <span>App version</span>
        <span className="mono">{info ? `${info.version}${info.isPackaged ? '' : ' (development)'}` : isElectron ? '…' : 'Browser preview'}</span>
        <span>Platform</span>
        <span className="mono">{info?.platform ?? navigator.platform}</span>
        <span>Protocol version</span>
        <span className="mono">{PROTOCOL_VERSION}</span>
        <span>Robot server</span>
        <span className="mono">{hello ? `${hello.server} (protocol ${hello.protocol})` : 'not connected'}</span>
        <span>Robot</span>
        <span>
          {hello ? (
            <>
              <strong>{hello.robot.name}</strong>
              {hello.robot.sim ? ' · simulator' : ''}
              {hello.robot.sdk ? ` · SDK ${hello.robot.sdk}` : ''}
              {hello.robot.device ? ` · ${hello.robot.device}` : ''}
            </>
          ) : (
            '—'
          )}
        </span>
        <span>Code on the robot</span>
        <span className="mono">
          {hello?.build?.commit ? `${hello.build.branch ?? '?'}@${hello.build.commit.slice(0, 7)}${hello.build.dirty ? '*' : ''} · ${hello.build.time ?? ''}` : '—'}
        </span>
        {info && (
          <>
            <span>Data folder</span>
            <span className="mono truncate" title={info.userDataDir}>
              {info.userDataDir}
            </span>
          </>
        )}
      </div>
    </Section>
  );
}
