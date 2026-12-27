// Settings, as tabs with icons:
//   Network     team (number and name), robot address and port (with presets), auto-reconnect, competition
//               mode, robot health
//   Appearance  mode (Ink or Paper), UI scale, window (title bar, remember window, fit beside the FTC Driver
//               Station), theme colors (presets, or a custom primary and accent), corner radius, grid (show, size),
//               lock layout, default card and graph update periods
//   Layouts     named dashboard layouts: load, rename, export, add from a file, download from / upload to the robot
//   Project     the FTC project folder
//   Developer   advanced: automatic-tab test patterns, protocol and version info, app data folder
//   Shortcuts   keyboard shortcuts
//   About       versions and what is connected
// Shared app-setting keys (lib/appSettings.ts): gridSize, showGrid, layoutLocked, defaultUpdatePeriodMs,
// defaultGraphPeriodMs, cornerRadius, themeColors (accentColor is its legacy form, read only), rememberWindow,
// teamIdentity.  Changes are saved right away.
// navigate('settings', { section }) still works: old section ids (connection, layouts, autotabs, ...) map to a tab, and
// a card's own id (team, competition, window, ...) scrolls to it (#settings-<id>); an id without its card opens the tab.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useNav } from '../lib/nav';
import { scrollBehavior } from '../lib/a11y';
import { useSettingsSaveProblem } from '../lib/settingsSave';
import { Callout } from '../components/pageKit';
import './settings/settings.css';
import { IC, Icon } from './settings/blocks';
import { NetworkTab } from './settings/NetworkTab';
import { AppearanceTab } from './settings/AppearanceTab';
import { LayoutsTab } from './settings/LayoutsTab';
import { ProjectTab } from './settings/ProjectTab';
import { DeveloperTab } from './settings/DeveloperTab';
import { ShortcutsTab } from './settings/ShortcutsTab';
import { AboutTab } from './settings/AboutTab';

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

/** Old card ids -> the card that took their place (the Team color card became the Theme card). */
const SECTION_CARD: Record<string, string> = { color: 'theme' };

/** Section ids accepted by navigate('settings', { section }) -> the tab that holds them. */
const SECTION_TAB: Record<string, TabId> = {
  network: 'network',
  team: 'network',
  connection: 'network',
  rates: 'appearance',
  competition: 'network',
  robothealth: 'network',
  appearance: 'appearance',
  theme: 'appearance',
  color: 'appearance',
  grid: 'appearance',
  window: 'appearance',
  layouts: 'layouts',
  autotabs: 'layouts',
  project: 'project',
  field: 'project',
  season: 'project',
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
  const problem = useSettingsSaveProblem((s) => s.problem);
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
    const id = window.setTimeout(() => document.getElementById(`settings-${SECTION_CARD[section] ?? section}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }), 80);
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
        {!problem && <span className="page-sub">Changes are saved right away.</span>}
      </div>
      {problem && (
        <Callout kind="warn" role="status" className="settings-unsaved">
          <strong>Settings are not saved.</strong> {problem}
        </Callout>
      )}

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
