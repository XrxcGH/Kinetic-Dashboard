import { useEffect, useState } from 'react';
import { pages } from './pages';
import { ConnectionBar } from './components/ConnectionBar';
import { ToastHost } from './components/toast';
import { DialogHost } from './components/Modal';
import { ReplayBar } from './components/ReplayBar';
import { useUiScale } from './components/uiScale';
import { useRobot } from './robot/store';
import { navigate, useNav } from './lib/nav';
import { applyTheme, useTheme } from './lib/theme';
import { ensureLayoutLoaded } from './dashboard/layoutStore';
import { makeDefaultLayout } from './dashboard/widgetFactory';
import { startRobotEvents } from './dashboard/robotEvents';

/** Pages that manage their own scrolling and padding (full-bleed). */
const FILL_PAGES = new Set(['dashboard']);
const NARROW_QUERY = '(max-width: 1199px)';

function useMediaQuery(q: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setMatch(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return match;
}

export default function App() {
  const pageId = useNav((s) => s.page);
  const theme = useTheme((s) => s.theme);
  useUiScale((s) => s.scale);
  const narrow = useMediaQuery(NARROW_QUERY);
  const [collapsedPref, setCollapsedPref] = useState(() => localStorage.getItem('kinetic.navCollapsed') === '1');
  // Below ~1200 px the menu collapses automatically; the logo button opens it until the window grows again.
  const [narrowOpen, setNarrowOpen] = useState(false);
  const collapsed = narrow ? !narrowOpen : collapsedPref;

  useEffect(() => {
    // Connect on start-up (auto-reconnects until the user presses Disconnect).
    useRobot.getState().connect();
    startRobotEvents();
    void ensureLayoutLoaded(makeDefaultLayout);
  }, []);

  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    localStorage.setItem('kinetic.navCollapsed', collapsedPref ? '1' : '0');
  }, [collapsedPref]);

  useEffect(() => {
    if (!narrow) setNarrowOpen(false);
  }, [narrow]);

  const toggleNav = () => (narrow ? setNarrowOpen((v) => !v) : setCollapsedPref((v) => !v));

  const page = pages.find((p) => p.id === pageId) ?? pages[0];
  const Page = page.component;
  const sections = Array.from(new Set(pages.map((p) => p.section)));

  return (
    <div className={`app ${collapsed ? 'nav-collapsed' : ''} ${narrow && narrowOpen ? 'nav-overlay' : ''}`}>
      <nav className="nav" aria-label="Pages">
        <button
          className="nav-brand"
          onClick={toggleNav}
          title={collapsed ? 'Expand the menu' : 'Collapse the menu'}
          aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'}
          aria-expanded={!collapsed}
        >
          <span className="nav-logo" aria-hidden>
            ◢◤
          </span>
          {!collapsed && <span className="nav-title">Kinetic</span>}
        </button>
        {sections.map((section) => (
          <div key={section} className="nav-section" role="group" aria-label={section}>
            {!collapsed && <div className="nav-section-title">{section}</div>}
            {pages
              .filter((p) => p.section === section)
              .map((p) => (
                <button
                  key={p.id}
                  className={`nav-item ${p.id === page.id ? 'active' : ''}`}
                  onClick={() => {
                    navigate(p.id);
                    if (narrow) setNarrowOpen(false);
                  }}
                  title={`${p.label}: ${p.hint}`}
                  aria-label={collapsed ? p.label : undefined}
                  aria-current={p.id === page.id ? 'page' : undefined}
                >
                  <span className="nav-icon" aria-hidden>
                    {p.icon}
                  </span>
                  {!collapsed && <span className="nav-label truncate">{p.label}</span>}
                </button>
              ))}
          </div>
        ))}
      </nav>
      {narrow && narrowOpen && <div className="nav-scrim fade-in" onClick={() => setNarrowOpen(false)} aria-hidden />}
      <div className="main">
        <ConnectionBar />
        <main key={page.id} className={`page page-anim ${FILL_PAGES.has(page.id) ? 'fill' : ''}`} aria-label={page.label}>
          <Page />
        </main>
        <ReplayBar />
      </div>
      <ToastHost />
      <DialogHost />
    </div>
  );
}
