// Settings, as tabs with icons:
//   Network     robot address and port (with presets), auto-reconnect, default widget and graph update periods
//   Appearance  theme, team color, corner radius, grid (show, size), lock layout, UI scale, remember window
//   Layouts     named dashboard layouts: load, rename, export, add from a file, download from / upload to the robot
//   Project     the FTC project folder
//   Developer   advanced: automatic-tab test patterns, protocol and version info, app data folder
//   Shortcuts   keyboard shortcuts
//   About       versions and what is connected
// Shared app-setting keys (components/appSettings.ts): gridSize, showGrid, layoutLocked, defaultUpdatePeriodMs,
// defaultGraphPeriodMs, cornerRadius, accentColor, rememberWindow.  Changes are saved right away.
// navigate('settings', { section }) still works: old section ids (connection, layouts, autotabs, ...) map to a tab.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { DEFAULT_PORT, DEFAULT_ROBOT_HOST, PROTOCOL_VERSION } from '@shared/protocol';
import type { AppInfo } from '@shared/ipc';
import { useRobot } from '../robot/store';
import { useTheme } from '../lib/theme';
import { useNav } from '../lib/nav';
import { isElectron, native } from '../lib/ipc';
import { Switch } from '../components/Switch';
import { askConfirm, askText } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import {
  chooseProjectDir, DEFAULT_ROBOT_SIZE_IN, getAppSetting, setAppSetting, useAppSetting, useFieldAppDefaults, useProjectDir, type FieldFrameSetting,
} from '../components/appSettings';
import { DEFAULT_FIELD_PRESET, FIELD_PRESETS } from '../special/fields';
import { ACCENT_PRESETS } from '../components/appearance';
import { fileStamp, openTextFile, saveTextFile } from '../components/files';
import { UI_SCALES, setUiScale, useUiScale } from '../components/uiScale';
import {
  GRID_SIZES,
  GRID_SIZE_LABELS,
  deleteLayout,
  listLayouts,
  parseLayoutJson,
  readNamedLayout,
  renameLayout,
  saveLayoutAs,
  setAutoSwitch,
  storeLayout,
  switchLayout,
  useGridSizeSetting,
  useLayout,
  useShowGrid,
  validateLayout,
} from '../dashboard/layoutStore';
import { LoadFromRobotModal, SHORTCUTS, saveLayoutToRobot } from '../dashboard/dialogs';
import { DEFAULT_TESTING_PATTERNS, setTestingPatterns, type TestingPatterns } from '../dashboard/robotEvents';
import { scrollBehavior } from '../dashboard/a11y';
import { rovingKeyDown, rovingTabIndex } from '../special/pickers';
// A cycle (index.ts imports this page), but these are only called while rendering, after both modules have loaded.
import { optionalPages, setPageVisibility, usePageVisibility, type PageVisibility } from './index';
import type { ThemeName } from '../lib/theme';
import '../styles/settings.css';
import { UpdatesPanel } from '../components/update/UpdatesPanel';

const THEMES: readonly ThemeName[] = ['dark', 'light'];

// ------------------------------------------------------------------------------------------------ icons

const IC = {
  network: 'M2 9a14.5 14.5 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01',
  palette:
    'M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.8-1.9 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.3-4-7.7-9-7.7zM7.5 12h.01M9.5 8h.01M14.5 8h.01',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  code: 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14',
  keyboard:
    'M4.5 6h15A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5v-9A1.5 1.5 0 0 1 4.5 6zM7 10h.01M11 10h.01M15 10h.01M17.5 10h.01M7.5 14h9',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v5.5M12 7.5h.01',
  warn: 'M12 4L2.5 20h19zM12 10v4.5M12 17.5h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7.5V12l3 2',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  drop: 'M12 3.5s6 6.2 6 10.5a6 6 0 0 1-12 0c0-4.3 6-10.5 6-10.5z',
  shape: 'M4 20V10a6 6 0 0 1 6-6h10',
  robot: 'M12 3v3M7 6h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM9.5 11.5h.01M14.5 11.5h.01M9.5 15.5h5M2.5 11v4M21.5 11v4',
  upload: 'M12 16V4M7 9l5-5 5 5M5 20h14',
  download: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  save: 'M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1zM8 4v5h7V4M8 20v-6h8v6',
  tabs: 'M3 8h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 8V5a1 1 0 0 1 1-1h5l2 4M12 8l1.5-3H18l2 3',
  plug: 'M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4',
};

function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg
      className="set-ic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

// ------------------------------------------------------------------------------------------------ tabs

type TabId = 'network' | 'appearance' | 'layouts' | 'project' | 'developer' | 'shortcuts' | 'about';

const TABS: Array<{ id: TabId; label: string; icon: string }> = [
  { id: 'network', label: 'Network', icon: IC.network },
  { id: 'appearance', label: 'Appearance', icon: IC.palette },
  { id: 'layouts', label: 'Layouts', icon: IC.grid },
  { id: 'project', label: 'Project', icon: IC.folder },
  { id: 'developer', label: 'Developer', icon: IC.code },
  { id: 'shortcuts', label: 'Shortcuts', icon: IC.keyboard },
  { id: 'about', label: 'About', icon: IC.info },
];

/** Section ids accepted by navigate('settings', { section }) -> the tab that holds them. */
const SECTION_TAB: Record<string, TabId> = {
  network: 'network',
  connection: 'network',
  rates: 'network',
  appearance: 'appearance',
  color: 'appearance',
  grid: 'appearance',
  layouts: 'layouts',
  autotabs: 'layouts',
  project: 'project',
  field: 'project',
  developer: 'developer',
  patterns: 'developer',
  shortcuts: 'shortcuts',
  about: 'about',
};

const TAB_KEY = 'kinetic.settings.tab';

function readTab(): TabId {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return TABS.some((t) => t.id === v) ? (v as TabId) : 'network';
  } catch {
    return 'network';
  }
}

export default function SettingsPage() {
  const params = useNav((s) => s.params);
  const [tab, setTabState] = useState<TabId>(() => {
    const section = typeof params.section === 'string' ? params.section : '';
    return SECTION_TAB[section] ?? readTab();
  });
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const setTab = (t: TabId) => {
    setTabState(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* ignore */
    }
  };

  // navigate('settings', { section: 'layouts' }) opens the right tab and scrolls to that card.
  useEffect(() => {
    const section = typeof params.section === 'string' ? params.section : null;
    if (!section) return;
    const target = SECTION_TAB[section];
    if (target) setTabState(target);
    const id = window.setTimeout(() => document.getElementById(`settings-${section}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }), 80);
    return () => window.clearTimeout(id);
  }, [params]);

  const onTabKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const i = TABS.findIndex((t) => t.id === tab);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    setTab(TABS[next].id);
    tabRefs.current[TABS[next].id]?.focus();
  };

  return (
    <div className="settings page-anim">
      <div className="page-header">
        <h1>Settings</h1>
        <span className="page-sub">Changes are saved right away.</span>
      </div>

      <div className="tabs settings-tabs" role="tablist" aria-label="Settings">
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            id={`settings-tab-${t.id}`}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="settings-panel"
            tabIndex={tab === t.id ? 0 : -1}
            className={`tab settings-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
            onKeyDown={onTabKey}
          >
            <span className="settings-tab-icon">
              <Icon d={t.icon} size={17} />
            </span>
            <span className="settings-tab-label">{t.label}</span>
          </button>
        ))}
      </div>

      <div className="settings-panel" id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`} key={tab}>
        {tab === 'network' && <NetworkTab />}
        {tab === 'appearance' && <AppearanceTab />}
        {tab === 'layouts' && <LayoutsTab goDeveloper={() => setTab('developer')} />}
        {tab === 'project' && <ProjectTab />}
        {tab === 'developer' && <DeveloperTab />}
        {tab === 'shortcuts' && <ShortcutsTab />}
        {tab === 'about' && <AboutTab />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ building blocks

function Card({ id, title, sub, icon, wide, children }: { id: string; title: string; sub?: ReactNode; icon?: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`panel settings-card ${wide ? 'wide' : ''}`} id={`settings-${id}`} aria-labelledby={`settings-${id}-title`}>
      <header className="settings-card-head">
        {icon && (
          <span className="settings-card-icon" aria-hidden="true">
            <Icon d={icon} size={18} />
          </span>
        )}
        <div className="settings-card-heading">
          <h2 id={`settings-${id}-title`} className="settings-card-title">
            {title}
          </h2>
          {sub && <p className="settings-card-sub">{sub}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

/** One setting: label and helper text on the left, the control on the right (stacked when narrow or `stack`). */
function Row({ label, hint, htmlFor, labelId, stack, children }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; labelId?: string; stack?: boolean; children: ReactNode }) {
  return (
    <div className={`settings-row ${stack ? 'stack' : ''}`}>
      <div className="settings-row-text">
        {htmlFor ? (
          <label className="settings-row-label" htmlFor={htmlFor} id={labelId}>
            {label}
          </label>
        ) : (
          <span className="settings-row-label" id={labelId}>
            {label}
          </span>
        )}
        {hint && <span className="settings-row-hint">{hint}</span>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

/** A switch whose accessible name is the setting, with a visible On / Off word. */
function Toggle({ name, checked, onChange, disabled }: { name: string; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <Switch
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      label={
        <span className="settings-onoff">
          <span className="sr-only">{name}: </span>
          {checked ? 'On' : 'Off'}
        </span>
      }
    />
  );
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    if (isElectron) void native.app.info().then(setInfo, () => setInfo(null));
  }, []);
  return info;
}

// ------------------------------------------------------------------------------------------------ network

const HOST_PRESETS = [
  { id: 'hub', label: 'Control Hub', addr: '192.168.43.1', hint: 'Robot Wi-Fi' },
  { id: 'phone', label: 'Phone Robot Controller', addr: '192.168.49.1', hint: 'Wi-Fi Direct' },
  { id: 'sim', label: 'Simulator', addr: 'localhost', hint: 'On this laptop' },
];

function NetworkTab() {
  return (
    <div className="settings-cards">
      <ConnectionCard />
      <RatesCard />
    </div>
  );
}

function ConnectionCard() {
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const status = useRobot((s) => s.status);
  const autoReconnect = useRobot((s) => s.autoReconnect);
  const lastError = useRobot((s) => s.lastError);
  const source = useRobot((s) => s.source);
  const [h, setH] = useState(host);
  const [p, setP] = useState(String(port));
  const [customMode, setCustomMode] = useState(false);
  const hostRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setH(host);
    setP(String(port));
  }, [host, port]);

  const connect = () => useRobot.getState().connect(h.trim() || DEFAULT_ROBOT_HOST, parseInt(p, 10) || DEFAULT_PORT);
  const active = customMode ? 'custom' : HOST_PRESETS.find((x) => x.addr === h.trim())?.id ?? 'custom';
  const presetIds = [...HOST_PRESETS.map((x) => x.id), 'custom'];
  const dirty = h.trim() !== host || (parseInt(p, 10) || DEFAULT_PORT) !== port;

  return (
    <Card id="connection" title="Robot connection" sub="The laptop talks to the robot over its Wi-Fi." icon={IC.network} wide>
      <div
        className="settings-presets"
        role="radiogroup"
        aria-label="Robot address presets"
        onKeyDown={(e) =>
          rovingKeyDown(e, presetIds, active, (id) => {
            const p = HOST_PRESETS.find((x) => x.id === id);
            setCustomMode(!p);
            if (p) setH(p.addr);
          })
        }
      >
        {HOST_PRESETS.map((x, i) => (
          <button
            key={x.id}
            role="radio"
            aria-checked={active === x.id}
            tabIndex={rovingTabIndex(presetIds, active, i)}
            className={`settings-preset ${active === x.id ? 'active' : ''}`}
            onClick={() => {
              setCustomMode(false);
              setH(x.addr);
            }}
          >
            <span className="settings-preset-check" aria-hidden="true">
              {active === x.id && <Icon d={IC.check} size={13} />}
            </span>
            <span className="settings-preset-text">
              <span className="settings-preset-label">{x.label}</span>
              <span className="settings-preset-addr mono">{x.addr}</span>
            </span>
          </button>
        ))}
        <button
          role="radio"
          aria-checked={active === 'custom'}
          tabIndex={rovingTabIndex(presetIds, active, presetIds.length - 1)}
          className={`settings-preset ${active === 'custom' ? 'active' : ''}`}
          onClick={() => {
            setCustomMode(true);
            hostRef.current?.focus();
            hostRef.current?.select();
          }}
        >
          <span className="settings-preset-check" aria-hidden="true">
            {active === 'custom' && <Icon d={IC.check} size={13} />}
          </span>
          <span className="settings-preset-text">
            <span className="settings-preset-label">Custom</span>
            <span className="settings-preset-addr">Type any address</span>
          </span>
        </button>
      </div>

      <div className="settings-rows">
        <Row label="Robot address" hint="An IP address or a host name." htmlFor="set-host">
          <input
            id="set-host"
            ref={hostRef}
            className="input mono settings-host"
            value={h}
            spellCheck={false}
            onChange={(e) => {
              setCustomMode(false);
              setH(e.target.value);
            }}
            onKeyDown={(e) => e.key === 'Enter' && connect()}
          />
        </Row>
        <Row label="Port" hint={`The Kinetic server on the robot listens on ${DEFAULT_PORT} unless you changed it.`} htmlFor="set-port">
          <input
            id="set-port"
            className="input mono settings-port"
            inputMode="numeric"
            value={p}
            onChange={(e) => setP(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && connect()}
          />
        </Row>
        <Row label="Reconnect automatically" hint="Keep trying when the connection drops, for example after a robot restart.">
          <Toggle name="Reconnect automatically" checked={autoReconnect} onChange={(v) => useRobot.getState().setAutoReconnect(v)} />
        </Row>
        <Row label="Status">
          <span role="status" aria-live="polite" className="settings-status">
            {source === 'replay' ? (
              <span className="badge info">⟲ Replaying a recording</span>
            ) : status === 'connected' ? (
              <span className="badge ok">✓ Connected</span>
            ) : status === 'connecting' ? (
              <span className="badge warn">
                <span className="spinner" /> Connecting
              </span>
            ) : (
              <span className="badge err">✕ Not connected</span>
            )}
            {lastError && status !== 'connected' && <span className="hint settings-status-err">{lastError}</span>}
          </span>
        </Row>
      </div>

      <div className="toolbar settings-actions">
        <button className="btn primary" onClick={connect} disabled={source === 'replay'}>
          <Icon d={IC.plug} size={15} /> {status === 'connected' && dirty ? 'Connect to this address' : 'Connect'}
        </button>
        <button className="btn" onClick={() => useRobot.getState().disconnect()} disabled={status === 'disconnected'}>
          Disconnect
        </button>
        {source === 'replay' && <span className="hint">Stop the replay to connect to a robot.</span>}
      </div>
    </Card>
  );
}

function PeriodField({ id, value, onChange, presets, min = 10, max = 2000 }: { id: string; value: number; onChange(v: number): void; presets: number[]; min?: number; max?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(text));
    if (!text.trim() || !Number.isFinite(n)) {
      setText(String(value));
      return;
    }
    const v = Math.max(min, Math.min(max, n));
    setText(String(v));
    if (v !== value) onChange(v);
  };
  const hz = 1000 / value;
  return (
    <div className="settings-period">
      <div className="settings-period-top">
        <span className="settings-unit-wrap">
          <input
            id={id}
            className="input mono settings-period-input"
            inputMode="numeric"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') setText(String(value));
            }}
            aria-describedby={`${id}-hz`}
          />
          <span className="settings-unit" aria-hidden="true">
            ms
          </span>
        </span>
        <span className="settings-period-hz mono" id={`${id}-hz`}>
          ≈ {hz >= 10 ? hz.toFixed(0) : hz.toFixed(1)} per second
        </span>
      </div>
      <div className="seg settings-seg" role="group" aria-label="Common values in milliseconds">
        {presets.map((x) => (
          <button key={x} className={value === x ? 'active' : ''} aria-pressed={value === x} onClick={() => onChange(x)}>
            {x}
          </button>
        ))}
      </div>
    </div>
  );
}

function RatesCard() {
  const [widgetRaw, setWidget] = useAppSetting<number>('defaultUpdatePeriodMs', 50);
  const [graphRaw, setGraph] = useAppSetting<number>('defaultGraphPeriodMs', 33);
  const widget = num(widgetRaw, 50);
  const graph = num(graphRaw, 33);
  return (
    <Card id="rates" title="Update rates" sub="How often widgets redraw. Shorter periods look smoother and use more of the laptop's CPU." icon={IC.clock} wide>
      <div className="settings-rows">
        <Row label="Default widget period" hint="Used by every widget that does not set its own update period." htmlFor="set-period" stack>
          <PeriodField id="set-period" value={widget} onChange={setWidget} presets={[20, 33, 50, 100, 200, 500]} />
        </Row>
        <Row label="Default graph period" hint="Used by every graph that does not set its own update period." htmlFor="set-graph-period" stack>
          <PeriodField id="set-graph-period" value={graph} onChange={setGraph} presets={[16, 33, 50, 100, 200]} />
        </Row>
      </div>
      <div className="toolbar settings-actions">
        <button
          className="btn ghost"
          disabled={widget === 50 && graph === 33}
          onClick={() => {
            setWidget(50);
            setGraph(33);
          }}
        >
          Reset to 50 ms and 33 ms
        </button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ appearance

const HEX = /^#[0-9a-f]{6}$/i;

function AppearanceTab() {
  return (
    <div className="settings-cards">
      <ThemeCard />
      <TeamColorCard />
      <ShapeCard />
      <DashboardCard />
    </div>
  );
}

function ThemeCard() {
  const { theme, setTheme } = useTheme();
  const scale = useUiScale((s) => s.scale);
  return (
    <Card id="appearance" title="Theme and size" icon={IC.sun}>
      <div className="settings-rows">
        <Row label="Theme" hint="Ink is dark, Paper is light." labelId="set-theme-label" stack>
          <div className="settings-themes" role="radiogroup" aria-labelledby="set-theme-label" onKeyDown={(e) => rovingKeyDown(e, THEMES, theme, setTheme)}>
            <button role="radio" aria-checked={theme === 'dark'} tabIndex={rovingTabIndex(THEMES, theme, 0)} className={`settings-theme ${theme === 'dark' ? 'active' : ''}`} onClick={() => setTheme('dark')}>
              <Icon d={IC.moon} size={18} />
              <span>Ink</span>
              <span className="settings-theme-sub">Dark</span>
            </button>
            <button role="radio" aria-checked={theme === 'light'} tabIndex={rovingTabIndex(THEMES, theme, 1)} className={`settings-theme ${theme === 'light' ? 'active' : ''}`} onClick={() => setTheme('light')}>
              <Icon d={IC.sun} size={18} />
              <span>Paper</span>
              <span className="settings-theme-sub">Light</span>
            </button>
          </div>
        </Row>
        <Row label="UI scale" hint="Bigger text helps when you read the screen from a step away." labelId="set-scale-label" stack>
          <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-scale-label" onKeyDown={(e) => rovingKeyDown(e, UI_SCALES, scale, setUiScale)}>
            {UI_SCALES.map((s, i) => (
              <button key={s} role="radio" aria-checked={scale === s} tabIndex={rovingTabIndex(UI_SCALES, scale, i)} className={scale === s ? 'active' : ''} onClick={() => setUiScale(s)}>
                {Math.round(s * 100)}%
              </button>
            ))}
          </div>
        </Row>
        {optionalPages().map((p) => (
          <PageVisibilityRow key={p.id} id={p.id} label={p.label} />
        ))}
      </div>
      <p className="hint settings-note">Animations follow your system's "reduce motion" setting.</p>
    </Card>
  );
}

const PAGE_VIS: readonly PageVisibility[] = ['auto', 'show', 'hide'];
const PAGE_VIS_LABEL: Record<PageVisibility, string> = { auto: 'Automatic', show: 'Always', hide: 'Never' };

/** Automatic / Always / Never for a page that is listed in the menu only when the robot has what it needs. */
function PageVisibilityRow({ id, label }: { id: string; label: string }) {
  const vis = usePageVisibility(id);
  const set = (v: PageVisibility) => setPageVisibility(id, v);
  const labelId = `set-page-${id}-label`;
  return (
    <Row label={`${label} page in the menu`} hint="Automatic lists it when the robot (or the last one) has a camera, vision topics, a shot table, or a flywheel." labelId={labelId} stack>
      <div className="seg settings-seg" role="radiogroup" aria-labelledby={labelId} onKeyDown={(e) => rovingKeyDown(e, PAGE_VIS, vis, set)}>
        {PAGE_VIS.map((v, i) => (
          <button key={v} role="radio" aria-checked={vis === v} tabIndex={rovingTabIndex(PAGE_VIS, vis, i)} className={vis === v ? 'active' : ''} onClick={() => set(v)}>
            {PAGE_VIS_LABEL[v]}
          </button>
        ))}
      </div>
    </Row>
  );
}

function TeamColorCard() {
  const [raw, setAccent] = useAppSetting<string>('accentColor', '');
  const accent = typeof raw === 'string' && HEX.test(raw) ? raw.toLowerCase() : '';
  const presets = ACCENT_PRESETS;
  const isDefault = (p: { name: string }) => p.name.toLowerCase() === 'iris';
  const swatchNames = presets.map((p) => p.name);
  const onName = presets.find((p) => (isDefault(p) ? accent === '' || accent === p.hex.toLowerCase() : accent === p.hex.toLowerCase()))?.name ?? '';
  const iris = presets.find(isDefault)?.hex ?? '';
  const shown = accent || (HEX.test(iris) ? iris.toLowerCase() : '');
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);

  const matchesPreset = presets.some((p) => (isDefault(p) ? accent === '' || accent === p.hex.toLowerCase() : accent === p.hex.toLowerCase()));

  const commitText = () => {
    let t = text.trim();
    if (t && !t.startsWith('#')) t = `#${t}`;
    if (/^#[0-9a-f]{3}$/i.test(t)) t = `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}`;
    if (!HEX.test(t)) {
      if (text.trim()) notify('Type a color as six hex digits, for example #6b4a94.', 'warn');
      setText(shown);
      return;
    }
    t = t.toLowerCase();
    setText(t);
    if (t !== accent) setAccent(t === iris.toLowerCase() ? '' : t);
  };

  return (
    <Card id="color" title="Team color" sub="Colors the widget title bars, the tab strip, and the primary buttons. Text stays readable on any color." icon={IC.drop}>
      <div
        className="settings-swatches"
        role="radiogroup"
        aria-label="Team color presets"
        onKeyDown={(e) =>
          rovingKeyDown(e, swatchNames, onName, (name) => {
            const p = presets.find((x) => x.name === name);
            if (p) setAccent(isDefault(p) ? '' : p.hex.toLowerCase());
          })
        }
      >
        {presets.map((p, i) => {
          const hex = p.hex.toLowerCase();
          const on = isDefault(p) ? accent === '' || accent === hex : accent === hex;
          return (
            <button
              key={p.name}
              role="radio"
              aria-checked={on}
              tabIndex={rovingTabIndex(swatchNames, onName, i)}
              className={`settings-swatch ${on ? 'active' : ''}`}
              onClick={() => setAccent(isDefault(p) ? '' : hex)}
              title={`${p.name} (${hex})`}
            >
              <span className="settings-swatch-dot" style={{ background: p.hex }} aria-hidden="true" />
              <span className="settings-swatch-name">
                {p.name}
                {isDefault(p) && <span className="settings-swatch-default"> (default)</span>}
              </span>
              {on && (
                <span className="settings-swatch-check" aria-hidden="true">
                  <Icon d={IC.check} size={15} />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="settings-rows">
        <Row label="Custom color" hint={!matchesPreset && accent ? 'A custom color is in use.' : 'Pick any color, or type its hex code.'} htmlFor="set-accent-hex" stack>
          <div className="settings-color">
            <input
              type="color"
              className="settings-color-well"
              aria-label="Pick a custom team color"
              value={shown || '#6b4a94'}
              onChange={(e) => setAccent(e.target.value.toLowerCase() === iris.toLowerCase() ? '' : e.target.value.toLowerCase())}
            />
            <input
              id="set-accent-hex"
              className="input mono settings-color-hex"
              value={text}
              maxLength={7}
              spellCheck={false}
              placeholder="#6b4a94"
              onChange={(e) => setText(e.target.value)}
              onBlur={commitText}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
            <button className="btn ghost" onClick={() => setAccent('')} disabled={accent === ''} title="Back to Iris, the Kinetic purple">
              Reset
            </button>
          </div>
        </Row>
      </div>
    </Card>
  );
}

function ShapeCard() {
  const [raw, setRadius] = useAppSetting<number>('cornerRadius', 12);
  const radius = Math.max(0, Math.min(20, Math.round(num(raw, 12))));
  return (
    <Card id="shape" title="Corners" sub="How round the cards, panels, and widgets are." icon={IC.shape}>
      <div className="settings-shape">
        <div className="settings-shape-controls">
          {/* One group: the label, the slider, and its end labels (attached to the track). */}
          <div className="settings-range-field">
            <label className="settings-row-label" htmlFor="set-radius">
              Corner radius
            </label>
            <div className="settings-range-track">
              <div className="settings-range-line">
                <input
                  id="set-radius"
                  type="range"
                  className="slider settings-range"
                  min={0}
                  max={20}
                  step={1}
                  value={radius}
                  onChange={(e) => setRadius(Number(e.target.value))}
                  aria-valuetext={`${radius} pixels`}
                />
                <output className="settings-range-value mono" htmlFor="set-radius">
                  {radius} px
                </output>
              </div>
              <div className="settings-range-scale" aria-hidden="true">
                <span>0 px, square</span>
                <span>20 px, round</span>
              </div>
            </div>
          </div>
          <div className="toolbar">
            <button className="btn ghost small" onClick={() => setRadius(12)} disabled={radius === 12}>
              Reset to 12 px
            </button>
          </div>
        </div>
        <div className="settings-shape-preview" aria-hidden="true">
          <div className="settings-preview-card" style={{ borderRadius: radius }}>
            <div className="settings-preview-head">Widget</div>
            <div className="settings-preview-body">
              <span className="settings-preview-value mono">12.6 V</span>
              <span className="settings-preview-btn" style={{ borderRadius: Math.min(8, Math.round(radius * 0.67)) }}>
                Button
              </span>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

function DashboardCard() {
  // The same hooks the Dashboard uses, so both read one normalized value and use one vocabulary (GRID_SIZE_LABELS).
  const [showGrid, setShowGrid] = useShowGrid();
  const [grid, setGrid] = useGridSizeSetting();
  const [lockedRaw, setLocked] = useAppSetting<boolean>('layoutLocked', false);
  const [rememberRaw, setRemember] = useAppSetting<boolean>('rememberWindow', true);
  const locked = lockedRaw === true;
  const remember = rememberRaw !== false;
  return (
    <Card id="grid" title="Dashboard" sub="The grid that widgets snap to, and the window." icon={IC.grid}>
      <div className="settings-rows">
        <Row label="Show grid" hint="Draw the faint grid lines behind the widgets.">
          <Toggle name="Show grid" checked={showGrid} onChange={setShowGrid} />
        </Row>
        <Row
          label="Grid size"
          hint="The size of one grid cell. Smaller cells place widgets more precisely; saved layouts keep their cell positions."
          labelId="set-grid-label"
          stack
        >
          <div className="settings-grid-pick">
            <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-grid-label" onKeyDown={(e) => rovingKeyDown(e, GRID_SIZES, grid, setGrid)}>
              {GRID_SIZES.map((g, i) => (
                <button
                  key={g}
                  role="radio"
                  aria-checked={grid === g}
                  tabIndex={rovingTabIndex(GRID_SIZES, grid, i)}
                  aria-label={`${GRID_SIZE_LABELS[g]}, ${g} px`}
                  className={grid === g ? 'active' : ''}
                  onClick={() => setGrid(g)}
                  title={`${GRID_SIZE_LABELS[g]} · ${g} px`}
                >
                  {g}
                </button>
              ))}
            </div>
            <span className="settings-grid-unit">px · {GRID_SIZE_LABELS[grid]}</span>
          </div>
        </Row>
        <Row label="Lock layout" hint="Widgets stay where they are: no moving or resizing. They still work. Shortcut on the Dashboard: L.">
          <Toggle name="Lock layout" checked={locked} onChange={setLocked} />
        </Row>
        <Row
          label="Remember window position"
          hint={isElectron ? 'Open Kinetic where you left it, at the same size. Takes effect the next time Kinetic starts.' : 'Needs the Kinetic desktop app.'}
        >
          <Toggle name="Remember window position" checked={remember} onChange={setRemember} disabled={!isElectron} />
        </Row>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ layouts

function LayoutsTab({ goDeveloper }: { goDeveloper(): void }) {
  return (
    <div className="settings-cards">
      <LayoutsCard />
      <AutoTabsCard goDeveloper={goDeveloper} />
    </div>
  );
}

function LayoutsCard() {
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
      const layout = validateLayout(parseLayoutJson(f.text));
      const base = f.name.replace(/^.*[\\/]/, '').replace(/\.json$/i, '');
      const name = await askText({ title: 'Add a layout from a file', label: 'Save it as', initial: base, okLabel: 'Add layout', validate: validName });
      if (!name) return;
      await storeLayout(name.trim(), layout);
      reload();
      if (await askConfirm({ title: `Use "${name.trim()}" now?`, message: 'The dashboard switches to the layout you just added.', okLabel: 'Use it' })) await switchLayout(name.trim());
    } catch (e) {
      notifyError('Could not add the layout', e);
    }
  };

  return (
    <Card
      id="layouts"
      title="Dashboard layouts"
      sub={`Layouts are saved automatically ${isElectron ? 'in the app data folder' : "in this browser's storage"}. Keep one per driver, robot, or event.`}
      icon={IC.grid}
      wide
    >
      <div className="table-box settings-table-box">
        <table className="table settings-table">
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
                <td colSpan={3}>
                  <div className="settings-table-empty">
                    <strong>No saved layouts yet</strong>
                    <span>Save the current dashboard under a name, or add a layout from a file.</span>
                  </div>
                </td>
              </tr>
            )}
            {list?.map((l) => (
              <tr key={l.name} className={l.name === current ? 'current' : ''}>
                <td>
                  <span className="settings-layout-name">
                    <strong className="truncate" title={l.name}>
                      {l.name}
                    </strong>
                    {l.name === current && <span className="badge info">● In use</span>}
                  </span>
                </td>
                <td className="settings-layout-date">{l.modified ? new Date(l.modified).toLocaleString() : '—'}</td>
                <td>
                  <div className="settings-layout-actions">
                    <button className="btn small" disabled={l.name === current} onClick={() => void switchLayout(l.name)} aria-label={`Load ${l.name}`}>
                      Load
                    </button>
                    <button className="btn small ghost" onClick={() => void rename(l.name)} aria-label={`Rename ${l.name}`}>
                      Rename
                    </button>
                    <button className="btn small ghost" onClick={() => void exportOne(l.name)} aria-label={`Export ${l.name} to a file`}>
                      Export
                    </button>
                    <button
                      className="btn small ghost settings-danger"
                      disabled={l.name === current}
                      onClick={() => void remove(l.name)}
                      aria-label={`Delete ${l.name}`}
                      title={l.name === current ? 'The layout in use cannot be deleted' : undefined}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="settings-action-groups">
        <div className="settings-action-group">
          <span className="label">On this laptop</span>
          <div className="toolbar">
            <button className="btn primary" onClick={() => void saveAs()}>
              <Icon d={IC.save} size={15} /> Save this layout as…
            </button>
            <button className="btn" onClick={() => void importOne()} title="Add a layout JSON file from this laptop to your saved layouts">
              <Icon d={IC.folder} size={15} /> Add from a file…
            </button>
          </div>
        </div>
        <div className="settings-action-group">
          <span className="label">On the robot</span>
          <div className="toolbar">
            <button className="btn" onClick={() => setRobotModal(true)} title="Download the layout stored on the robot (Ctrl+D on the Dashboard)">
              <Icon d={IC.download} size={15} /> Download from robot…
            </button>
            <button className="btn" onClick={() => void saveLayoutToRobot()} title="Store this layout on the robot so other laptops can download it">
              <Icon d={IC.upload} size={15} /> Upload to robot
            </button>
          </div>
        </div>
      </div>

      <div className="settings-rows">
        <Row label="Pick the widget for me" hint="When I drop a topic on the dashboard, use the best-fitting widget without asking.">
          <Toggle
            name="Pick the widget for me"
            checked={pickBest}
            onChange={(v) => {
              setPickBest(v);
              try {
                localStorage.setItem('kinetic.dropPickBest', v ? '1' : '0');
              } catch {
                /* ignore */
              }
            }}
          />
        </Row>
      </div>
      {robotModal && <LoadFromRobotModal onClose={() => setRobotModal(false)} />}
    </Card>
  );
}

function AutoTabsCard({ goDeveloper }: { goDeveloper(): void }) {
  const autoSwitch = useLayout((s) => s.autoSwitch);
  return (
    <Card
      id="autotabs"
      title="Auto tabs"
      sub="Tabs follow the robot: Autonomous OpModes open the Autonomous tab, TeleOp OpModes the TeleOp tab, test and tuning OpModes the Testing tab, and the Setup tab when no OpMode is running."
      icon={IC.tabs}
      wide
    >
      <div className="settings-rows">
        <Row label="Auto tabs" hint="Set a tab's mode by right-clicking it (Setup is the mode “Setup (no OpMode)”). A manual tab click while an OpMode runs pauses Auto tabs until the next OpMode starts or stops.">
          <Toggle name="Auto tabs" checked={autoSwitch} onChange={setAutoSwitch} />
        </Row>
      </div>
      <p className="hint settings-note">
        Which OpModes count as tests is decided by name patterns.{' '}
        <button className="settings-link" onClick={goDeveloper}>
          Edit the test patterns in Developer
        </button>
      </p>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ project

function ProjectTab() {
  const [dir, setDir] = useProjectDir();
  return (
    <div className="settings-cards">
      <Card id="project" title="Project folder" sub="Your FTC robot code: the folder that contains TeamCode." icon={IC.folder} wide>
        <div className={`settings-path ${dir ? '' : 'unset'}`} title={dir || 'Not set'}>
          <Icon d={IC.folder} size={18} />
          <span className="mono truncate">{dir || 'No folder chosen yet'}</span>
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
          {dir && isElectron && (
            <button className="btn" onClick={() => void native.shell.openPath(dir).catch((e) => notifyError('Could not open the folder', e))}>
              Show in file manager
            </button>
          )}
          <button className="btn ghost" disabled={!dir} onClick={() => setDir('')}>
            Clear
          </button>
          {!isElectron && <span className="hint">Choosing a folder needs the Kinetic desktop app.</span>}
        </div>
        <ul className="settings-uses">
          <li>
            <strong>Tunables</strong>: Write to code rewrites the constants in your Java files, and field docs come from your comments.
          </li>
          <li>
            <strong>Code &amp; Deploy</strong>: builds this project and installs it on the robot.
          </li>
        </ul>
      </Card>
      <FieldDefaultsCard />
    </div>
  );
}

const FIELD_FRAMES: readonly FieldFrameSetting[] = ['auto', 'pedro', 'ftc'];
const FIELD_FRAME_TEXT: Record<FieldFrameSetting, { label: string; title: string }> = {
  auto: { label: 'Automatic', title: 'The frame the robot code names with Kinetic.setFieldFrame, else Pedro' },
  pedro: { label: 'Pedro', title: 'Origin in the red alliance wall / audience corner, 0 to 144 in' },
  ftc: { label: 'FTC field frame', title: 'Origin at the field center, -72 to 72 in, +y from the red wall toward blue' },
};
const SIZE_MODES = ['auto', 'custom'] as const;

/** Robot size input: a number field that commits on blur or Enter (an empty or bad value goes back). */
function InchInput({ id, value, onCommit, label }: { id: string; value: number; onCommit(v: number): void; label: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const v = parseFloat(text);
    if (Number.isFinite(v) && v >= 1 && v <= 40) onCommit(Math.round(v * 100) / 100);
    else setText(String(value));
  };
  return (
    <input
      id={id}
      className="input mono"
      type="number"
      min={1}
      max={40}
      step={0.1}
      value={text}
      aria-label={label}
      style={{ width: 88 }}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

function FieldDefaultsCard() {
  const [fd, setFd] = useFieldAppDefaults();
  const frame = fd.frame ?? 'auto';
  const sizeMode = fd.robotW && fd.robotL ? 'custom' : 'auto';
  const w = fd.robotW ?? DEFAULT_ROBOT_SIZE_IN;
  const l = fd.robotL ?? DEFAULT_ROBOT_SIZE_IN;
  const isDefault = !fd.preset && !fd.frame && sizeMode === 'auto';
  return (
    <Card
      id="field"
      title="Field and robot"
      sub="Defaults for every Field widget and the Autos page. A field can still override them in its own settings."
      icon={IC.grid}
      wide
    >
      <div className="settings-rows">
        <Row
          label="Field drawing"
          hint="BIOBUZZ 2026-27 is a built-in drawing measured from the official field CAD (dimensions only; the CAD is not distributed). Choose Plain tiles for another season or a practice field."
          htmlFor="set-field-preset"
        >
          <select id="set-field-preset" className="select" style={{ maxWidth: '100%' }} value={fd.preset ?? DEFAULT_FIELD_PRESET} onChange={(e) => setFd({ preset: e.target.value === DEFAULT_FIELD_PRESET ? undefined : e.target.value })}>
            {FIELD_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === 'plain' ? 'Plain tiles (12 ft, 6 × 6)' : p.name}
              </option>
            ))}
          </select>
        </Row>
        <Row
          label="Field frame"
          hint="How to read poses whose robot code names no frame. Use the FTC field frame for Road Runner, SparkFun OTOS, or SDK AprilTag poses, and Pedro for Pedro Pathing. Code that calls Kinetic.setFieldFrame always wins."
          labelId="set-field-frame-label"
          stack
        >
          <div className="seg settings-seg" role="radiogroup" aria-labelledby="set-field-frame-label" onKeyDown={(e) => rovingKeyDown(e, FIELD_FRAMES, frame, (v) => setFd({ frame: v === 'auto' ? undefined : v }))}>
            {FIELD_FRAMES.map((f, i) => (
              <button
                key={f}
                role="radio"
                aria-checked={frame === f}
                tabIndex={rovingTabIndex(FIELD_FRAMES, frame, i)}
                className={frame === f ? 'active' : ''}
                title={FIELD_FRAME_TEXT[f].title}
                onClick={() => setFd({ frame: f === 'auto' ? undefined : f })}
              >
                {FIELD_FRAME_TEXT[f].label}
              </button>
            ))}
          </div>
        </Row>
        <Row
          label="Robot size"
          hint={
            sizeMode === 'auto'
              ? `The size the robot code publishes (Kinetic.setRobotSize, or a route's robot size), else ${DEFAULT_ROBOT_SIZE_IN} × ${DEFAULT_ROBOT_SIZE_IN} in, the FTC maximum.`
              : 'Width (side to side) by length (front to back), in inches. Used when the robot code does not publish its size.'
          }
          labelId="set-robot-size-label"
          stack
        >
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div
              className="seg settings-seg"
              role="radiogroup"
              aria-labelledby="set-robot-size-label"
              onKeyDown={(e) => rovingKeyDown(e, SIZE_MODES, sizeMode, (m) => setFd(m === 'auto' ? { robotW: undefined, robotL: undefined } : { robotW: w, robotL: l }))}
            >
              {SIZE_MODES.map((m, i) => (
                <button
                  key={m}
                  role="radio"
                  aria-checked={sizeMode === m}
                  tabIndex={rovingTabIndex(SIZE_MODES, sizeMode, i)}
                  className={sizeMode === m ? 'active' : ''}
                  onClick={() => setFd(m === 'auto' ? { robotW: undefined, robotL: undefined } : { robotW: w, robotL: l })}
                >
                  {m === 'auto' ? 'Automatic' : 'Custom'}
                </button>
              ))}
            </div>
            {sizeMode === 'custom' && (
              <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                <InchInput id="set-robot-w" value={w} label="Robot width (in)" onCommit={(v) => setFd({ robotW: v, robotL: l })} />
                <span aria-hidden="true">×</span>
                <InchInput id="set-robot-l" value={l} label="Robot length (in)" onCommit={(v) => setFd({ robotW: w, robotL: v })} />
                <span className="hint">in</span>
              </span>
            )}
          </div>
        </Row>
      </div>
      <div className="toolbar settings-actions">
        <button className="btn ghost" disabled={isDefault} onClick={() => setFd({ preset: undefined, frame: undefined, robotW: undefined, robotL: undefined })}>
          Reset field and robot defaults
        </button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ developer

function DeveloperTab() {
  return (
    <>
      <div className="settings-banner" role="note">
        <Icon d={IC.warn} size={18} />
        <div>
          <strong>Advanced settings</strong>
          <span>These change how Kinetic decides which tab to show and expose internals for troubleshooting. The defaults are right for most teams.</span>
        </div>
      </div>
      <div className="settings-cards">
        <PatternsCard />
        <VersionsCard />
        <DataFolderCard />
      </div>
    </>
  );
}

function PatternsCard() {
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
    <Card
      id="patterns"
      title="Automatic-tab test patterns"
      sub="An OpMode whose group or name has one of these words (whole words) counts as a test or tuning OpMode, and selects the Testing tab."
      icon={IC.tabs}
      wide
    >
      <div className="settings-rows">
        <Row label="Testing if the group has one of these words" htmlFor="set-groups" stack>
          <input id="set-groups" className="input settings-wide-input" value={groups} spellCheck={false} onChange={(e) => setGroups(e.target.value)} onBlur={save} />
        </Row>
        <Row label="Testing if the name has one of these words" htmlFor="set-names" stack>
          <input id="set-names" className="input settings-wide-input" value={names} spellCheck={false} onChange={(e) => setNames(e.target.value)} onBlur={save} />
        </Row>
      </div>
      <p className="hint settings-note">Comma-separated, not case-sensitive, and a plural "s" also matches ("Test" matches "Tests" but not "Contest"). Saved when you leave a box.</p>
      <div className="toolbar settings-actions">
        <button className="btn" onClick={save}>
          Save patterns
        </button>
        <button className="btn ghost" onClick={reset}>
          Reset to defaults
        </button>
      </div>
    </Card>
  );
}

function VersionsCard() {
  const hello = useRobot((s) => s.hello);
  const info = useAppInfo();
  const features = hello ? Object.entries(hello.features as unknown as Record<string, unknown>) : [];
  return (
    <Card id="developer" title="Protocol and versions" icon={IC.code}>
      <div className="kv settings-kv">
        <span>App version</span>
        <span className="mono">{info ? `${info.version}${info.isPackaged ? '' : ' (development)'}` : isElectron ? '…' : 'Browser preview'}</span>
        <span>Platform</span>
        <span className="mono">{info?.platform ?? navigator.platform}</span>
        <span>App protocol</span>
        <span className="mono">{PROTOCOL_VERSION}</span>
        <span>Robot protocol</span>
        <span className="mono">{hello ? hello.protocol : 'Not connected'}</span>
        <span>Robot server</span>
        <span className="mono">{hello ? hello.server : 'Not connected'}</span>
        <span>Code on the robot</span>
        <span className="mono settings-break">
          {hello?.build?.commit ? `${hello.build.branch ?? '?'}@${hello.build.commit.slice(0, 7)}${hello.build.dirty ? '*' : ''} · ${hello.build.time ?? ''}` : '—'}
        </span>
      </div>
      {features.length > 0 && (
        <div className="settings-features">
          <span className="label">Robot features</span>
          <div className="settings-feature-list">
            {features.map(([k, v]) => (
              <span key={k} className={`badge ${v === false ? 'off' : 'ok'}`}>
                {v === false ? '✕' : '✓'} {k}
              </span>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function DataFolderCard() {
  const info = useAppInfo();
  const open = async () => {
    if (!info) return;
    try {
      const err = await native.shell.openPath(info.userDataDir);
      if (err) notify(`Could not open the folder: ${err}`, 'err');
    } catch (e) {
      notifyError('Could not open the folder', e);
    }
  };
  return (
    <Card id="data" title="App data folder" sub="Layouts, settings, and recordings that Kinetic keeps on this laptop." icon={IC.folder}>
      <div className={`settings-path ${info ? '' : 'unset'}`} title={info?.userDataDir}>
        <Icon d={IC.folder} size={18} />
        <span className="mono truncate">{info ? info.userDataDir : isElectron ? 'Loading…' : "This browser's storage"}</span>
      </div>
      <div className="toolbar settings-actions">
        <button className="btn" onClick={() => void open()} disabled={!isElectron || !info}>
          Open the app data folder
        </button>
        {!isElectron && <span className="hint">Needs the Kinetic desktop app.</span>}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ shortcuts

function Keys({ keys }: { keys: string }) {
  return (
    <span className="settings-keys">
      {keys.split(' / ').map((k, i) => (
        <span key={`${k}:${i}`} className="settings-keys-part">
          {i > 0 && <span className="muted">or</span>}
          <span className="kbd">{k}</span>
        </span>
      ))}
    </span>
  );
}

function ShortcutsTab() {
  return (
    <div className="settings-cards">
      <Card id="shortcuts" title="Keyboard shortcuts" sub="On the Dashboard, unless noted." icon={IC.keyboard} wide>
        <div className="table-box settings-table-box">
          <table className="table settings-table">
            <thead>
              <tr>
                <th scope="col">Keys</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.keys}>
                  <td className="settings-keys-cell">
                    <Keys keys={s.keys} />
                  </td>
                  <td>{s.what}</td>
                </tr>
              ))}
              <tr>
                <td className="settings-keys-cell">
                  <Keys keys="Space" />
                </td>
                <td>Play or pause a replay</td>
              </tr>
              <tr>
                <td className="settings-keys-cell">
                  <Keys keys="Ctrl+F" />
                </td>
                <td>Search on the Tunables page</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ about

function AboutTab() {
  const hello = useRobot((s) => s.hello);
  const info = useAppInfo();
  return (
    <div className="settings-cards">
      <Card id="about" title="About Kinetic" icon={IC.info} wide>
        <div className="settings-about">
          <div className="settings-about-mark" aria-hidden="true">
            ◢◤
          </div>
          <div className="settings-about-text">
            <div className="settings-about-name">Kinetic</div>
            <div className="settings-about-tag">
              A real-time dashboard for FTC robots: live telemetry on a grid of widgets, tuning, OpMode control, and code deploy, built for shop sessions
              and test days.
            </div>
            <div className="settings-about-ver mono">
              {info ? `Version ${info.version}${info.isPackaged ? '' : ' (development)'}` : isElectron ? 'Version …' : 'Browser preview'}
            </div>
          </div>
        </div>
        <div className="kv settings-kv">
          <span>Platform</span>
          <span className="mono">{info?.platform ?? navigator.platform}</span>
          <span>Protocol version</span>
          <span className="mono">{PROTOCOL_VERSION}</span>
          <span>Robot server</span>
          <span className="mono">{hello ? `${hello.server} (protocol ${hello.protocol})` : 'Not connected'}</span>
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
          <span className="mono settings-break">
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
      </Card>
      <Card id="updates" title="Updates" sub="New versions come from GitHub Releases and install when Kinetic restarts" icon={IC.download} wide>
        <UpdatesPanel />
      </Card>
    </div>
  );
}
