import { useEffect, useRef, useState } from 'react';
import { pages, useNavPages } from './pages';
import { ConnectionBar } from './shell/ConnectionBar';
import { ToastHost } from './components/toast';
import { DialogHost } from './components/Modal';
import { UpdatePrompt } from './shell/update/UpdatePrompt';
import { ReplayBar } from './shell/ReplayBar';
import { StatusBar } from './shell/StatusBar';
import { NavIcon } from './shell/NavIcons';
import { useUiScale } from './lib/uiScale';
import { useAppearance } from './lib/appearance';
import { useRobot } from './robot/store';
import { navigate, useNav } from './lib/nav';
import { NAV_COLLAPSED_KEY } from './lib/storage';
import { ensureLayoutLoaded } from './dashboard/layoutStore';
import { makeDefaultLayout } from './dashboard/widgetFactory';
import { startRobotEvents } from './dashboard/robotEvents';
import { startFieldBridge } from './autobuilder/fieldBridge';

/** Pages that manage their own scrolling and padding (full-bleed). */
const FILL_PAGES = new Set(['dashboard', 'autobuilder']);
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
    const on = () => setNarrow(measure());
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [cssZoom]);
  return narrow;
}

export default function App() {
  const pageId = useNav((s) => s.page);
  useUiScale((s) => s.scale);
  useAppearance(); // team color and corner radius settings -> CSS variables
  const narrow = useNarrowWindow();
  const [collapsedPref, setCollapsedPref] = useState(() => localStorage.getItem(NAV_COLLAPSED_KEY) === '1');
  // Below ~1200 px the menu collapses automatically; the logo button opens it until the window grows again.
  const [narrowOpen, setNarrowOpen] = useState(false);
  const collapsed = narrow ? !narrowOpen : collapsedPref;
  const overlay = narrow && narrowOpen;
  const brandRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Connect on start-up (auto-reconnects until the user presses Disconnect).
    useRobot.getState().connect();
    startRobotEvents();
    startFieldBridge();
    void ensureLayoutLoaded(makeDefaultLayout);
  }, []);

  useEffect(() => {
    localStorage.setItem(NAV_COLLAPSED_KEY, collapsedPref ? '1' : '0');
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
