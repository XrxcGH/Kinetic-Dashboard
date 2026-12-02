import { useEffect, useRef, useState, type ReactNode } from 'react';
import { pages, useNavPages } from './pages';
import { ConnectionBar } from './components/ConnectionBar';
import { ToastHost } from './components/toast';
import { DialogHost } from './components/Modal';
import { UpdatePrompt } from './components/update/UpdatePrompt';
import { ReplayBar } from './components/ReplayBar';
import { StatusBar } from './components/StatusBar';
import { useUiScale } from './components/uiScale';
import { useAppearance } from './components/appearance';
import { useRobot } from './robot/store';
import { navigate, useNav } from './lib/nav';
import { applyTheme, useTheme } from './lib/theme';
import { ensureLayoutLoaded } from './dashboard/layoutStore';
import { makeDefaultLayout } from './dashboard/widgetFactory';
import { startRobotEvents } from './dashboard/robotEvents';

/** Pages that manage their own scrolling and padding (full-bleed). */
const FILL_PAGES = new Set(['dashboard']);
/** Below this width (CSS px, after the UI scale) the menu becomes a rail; theme.css uses the same 1200 px. */
const NARROW_BELOW = 1200;

/**
 * True when the window is narrower than NARROW_BELOW CSS px.  In the desktop app the UI scale is page zoom, so
 * innerWidth is already in CSS px; in a plain browser it is CSS zoom on <html>, which innerWidth ignores, so it is
 * divided out here (cssZoom is 1 in the desktop app).
 */
function useNarrowWindow(): boolean {
  const cssZoom = useUiScale((s) => s.cssZoom);
  const measure = () => window.innerWidth / (cssZoom || 1) < NARROW_BELOW;
  const [narrow, setNarrow] = useState(measure);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth / (cssZoom || 1) < NARROW_BELOW);
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [cssZoom]);
  return narrow;
}

// ------------------------------------------------------------------------------------------------ nav icons

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const F = { fill: 'currentColor', stroke: 'none' } as const;

/** Kinetic's line icons for the left menu, one per page (16 px grid, currentColor), in the dashboard icon style. */
const NAV_ICONS: Record<string, ReactNode> = {
  dashboard: (
    <>
      <rect {...S} x="2.4" y="2.4" width="4.8" height="4.8" rx="1.2" />
      <rect {...S} x="8.8" y="2.4" width="4.8" height="4.8" rx="1.2" />
      <rect {...S} x="2.4" y="8.8" width="4.8" height="4.8" rx="1.2" />
      <rect {...S} x="8.8" y="8.8" width="4.8" height="4.8" rx="1.2" />
    </>
  ),
  // Drive Station: a gamepad.
  driver: (
    <>
      <path {...S} d="M5.2 4.6h5.6a3.4 3.4 0 0 1 3.3 4.2l-.6 2.6a1.5 1.5 0 0 1-2.6.7L9.7 10.8H6.3l-1.2 1.3a1.5 1.5 0 0 1-2.6-.7l-.6-2.6a3.4 3.4 0 0 1 3.3-4.2z" />
      <path {...S} d="M5.2 6.9v2.2M4.1 8h2.2" />
      <circle {...F} cx="10.6" cy="7.2" r="0.75" />
      <circle {...F} cx="11.6" cy="8.8" r="0.75" />
    </>
  ),
  // Test Day: a checklist.
  testday: <path {...S} d="M7 4h6.2M7 8h6.2M7 12h6.2M2.4 4l1 1 1.7-1.9M2.4 8l1 1 1.7-1.9M2.4 12l1 1 1.7-1.9" />,
  // Hardware: a chip.
  hardware: (
    <>
      <rect {...S} x="4" y="4" width="8" height="8" rx="1.4" />
      <rect {...S} x="6.4" y="6.4" width="3.2" height="3.2" rx="0.5" />
      <path {...S} d="M6.2 1.8V4M9.8 1.8V4M6.2 12v2.2M9.8 12v2.2M1.8 6.2H4M1.8 9.8H4M12 6.2h2.2M12 9.8h2.2" />
    </>
  ),
  // Tunables: sliders.
  tunables: (
    <>
      <path {...S} d="M2.4 4h2.1M7.5 4h6.1M2.4 8h6.6M12 8h1.6M2.4 12h.6M6 12h7.6" />
      <circle {...S} cx="6" cy="4" r="1.5" />
      <circle {...S} cx="10.5" cy="8" r="1.5" />
      <circle {...S} cx="4.5" cy="12" r="1.5" />
    </>
  ),
  // Shooter & Vision: a crosshair.
  shooter: (
    <>
      <circle {...S} cx="8" cy="8" r="5" />
      <path {...S} d="M8 1.6v3M8 11.4v3M1.6 8h3M11.4 8h3" />
      <circle {...F} cx="8" cy="8" r="0.9" />
    </>
  ),
  // Autos & Field: a path between two points on the field.
  autos: (
    <>
      <rect {...S} x="2" y="2" width="12" height="12" rx="2" />
      <path {...S} d="M5 11c1.6 0 1.6-3 3-3s1.4-3 3-3" />
      <circle {...F} cx="5" cy="11" r="1.1" />
      <circle {...F} cx="11" cy="5" r="1.1" />
    </>
  ),
  // Code & Deploy: upload.
  code: <path {...S} d="M8 10.2V2.6M5 5.4l3-2.8 3 2.8M3 9.6v2.5a1.3 1.3 0 0 0 1.3 1.3h7.4a1.3 1.3 0 0 0 1.3-1.3V9.6" />,
  // Robot Web Apps: a browser window.
  integrations: (
    <>
      <rect {...S} x="2" y="3" width="12" height="10" rx="1.6" />
      <path {...S} d="M2 6.2h12M4.2 4.6h.01M5.9 4.6h.01" />
    </>
  ),
  // Logs & Recordings: a page of lines.
  logs: (
    <>
      <rect {...S} x="3" y="2" width="10" height="12" rx="1.4" />
      <path {...S} d="M5.6 5.4h4.8M5.6 8h4.8M5.6 10.6h3" />
    </>
  ),
  // Help: a question mark in a circle.
  docs: (
    <>
      <circle {...S} cx="8" cy="8" r="6" />
      <path {...S} d="M6.3 6.4a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.6-.8 1.1v.3M8 11.4h.01" />
    </>
  ),
  // Settings: the same gear the dashboard's Settings button uses.
  settings: (
    <>
      <circle {...S} cx="8" cy="8" r="2.1" />
      <path {...S} d="M8 1.9v1.6M8 12.5v1.6M1.9 8h1.6M12.5 8h1.6M3.7 3.7l1.1 1.1M11.2 11.2l1.1 1.1M12.3 3.7l-1.1 1.1M4.8 11.2l-1.1 1.1" />
    </>
  ),
};

function NavIcon({ id, fallback }: { id: string; fallback: string }) {
  const icon = NAV_ICONS[id];
  if (!icon) return <>{fallback}</>;
  return (
    <svg width={18} height={18} viewBox="0 0 16 16" aria-hidden focusable="false">
      {icon}
    </svg>
  );
}

// ------------------------------------------------------------------------------------------------ app

export default function App() {
  const pageId = useNav((s) => s.page);
  const theme = useTheme((s) => s.theme);
  useUiScale((s) => s.scale);
  useAppearance(); // team color and corner radius settings -> CSS variables
  const narrow = useNarrowWindow();
  const [collapsedPref, setCollapsedPref] = useState(() => localStorage.getItem('kinetic.navCollapsed') === '1');
  // Below ~1200 px the menu collapses automatically; the logo button opens it until the window grows again.
  const [narrowOpen, setNarrowOpen] = useState(false);
  const collapsed = narrow ? !narrowOpen : collapsedPref;
  const overlay = narrow && narrowOpen;
  const brandRef = useRef<HTMLButtonElement>(null);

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
  // Optional pages (Shooter & Vision) are listed only when they apply to the robot; `pages` still routes every id.
  const navPages = useNavPages(page.id);
  const sections = Array.from(new Set(navPages.map((p) => p.section)));

  return (
    <div className={`app ${collapsed ? 'nav-collapsed' : ''} ${overlay ? 'nav-overlay' : ''}`}>
      <nav
        className="nav"
        aria-label="Pages"
        // The overlay menu (narrow windows) closes with Escape and when the focus leaves it, so Tab never walks into
        // the page it covers.  Escape is not stopped or prevented: page-level Escape handlers (STOP on Drive
        // Station and Hardware) still run.
        onKeyDown={(e) => {
          if (overlay && e.key === 'Escape') {
            setNarrowOpen(false);
            brandRef.current?.focus();
          }
        }}
        onBlur={(e) => {
          const to = e.relatedTarget as Node | null;
          // relatedTarget is null when the whole window loses the focus (Alt+Tab): keep the menu open then.
          if (overlay && to && !e.currentTarget.contains(to)) setNarrowOpen(false);
        }}
      >
        <button
          ref={brandRef}
          className="nav-brand"
          onClick={toggleNav}
          title={collapsed ? 'Expand the menu' : 'Collapse the menu'}
          aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'}
          aria-expanded={!collapsed}
        >
          <span className="nav-logo" aria-hidden>
            ◢◤
          </span>
          {/* The word and the labels stay in the DOM so the menu can collapse smoothly (CSS fades them out). */}
          <span className="nav-title" aria-hidden>
            Kinetic
          </span>
          <span className="nav-toggle" aria-hidden>
            «
          </span>
        </button>
        {sections.map((section) => (
          <div key={section} className="nav-section" role="group" aria-label={section}>
            <div className="nav-section-title" aria-hidden>
              {section}
            </div>
            {navPages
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
                  aria-current={p.id === page.id ? 'page' : undefined}
                >
                  <span className="nav-icon" aria-hidden>
                    <NavIcon id={p.id} fallback={p.icon} />
                  </span>
                  <span className="nav-label truncate">{p.label}</span>
                </button>
              ))}
          </div>
        ))}
      </nav>
      {overlay && <div className="nav-scrim fade-in" onClick={() => setNarrowOpen(false)} aria-hidden />}
      <div className="main">
        <ConnectionBar />
        <div className="page-wrap">
          {/* tabIndex -1: the focus can be put here (never by Tab) when the control that had it goes away. */}
          <main key={page.id} className={`page page-anim ${FILL_PAGES.has(page.id) ? 'fill' : ''}`} aria-label={page.label} tabIndex={-1}>
            <Page />
          </main>
        </div>
        {/* The toast lane: closed when empty; while a toast shows it opens and the page area above gets shorter, so a
            toast never covers a card or the field.  It sits above the replay bar, which therefore never moves. */}
        <ToastHost />
        <ReplayBar />
        <StatusBar />
      </div>
      <DialogHost />
      <UpdatePrompt />
    </div>
  );
}
