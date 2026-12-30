import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pages, useNavPages } from './pages';
import { useKeepScroll } from './shell/keepScroll';
import { TitleBar } from './shell/titlebar/TitleBar';
import { useTitleBar } from './shell/titlebar/titlebarStore';
import { documentTitle } from './shell/titlebar/titleText';
import { useNarrowWindow, useNavCollapse } from './shell/navCollapse';
import { ConnectionBar } from './shell/ConnectionBar';
import { CompetitionBanner } from './shell/CompetitionBanner';
import { notify, ToastHost } from './components/toast';
import { DialogHost } from './components/Modal';
import { UpdatePrompt } from './shell/update/UpdatePrompt';
import { UnloadQuestion } from './shell/UnloadQuestion';
import { FileWindowNotice } from './shell/FileWindowNotice';
import { connectionBarCrash, CrashGuard, pageCrash, windowCrash } from './shell/CrashGuard';
import { ReplayBar } from './shell/ReplayBar';
import { StatusBar } from './shell/StatusBar';
import { CollapseIcon, NavIcon } from './shell/NavIcons';
import { useUiScale } from './lib/uiScale';
import { AppearanceSync } from './lib/appearance';
import { useRobot } from './robot/store';
import { useOpModeOn } from './robot/selectors';
import { loadCompetitionSetting } from './robot/competition';
import { resumeSimulator } from './robot/simulator';
import { watchFirstRun } from './dashboard/firstRunDone';
import { offerDrafts } from './pages/editor/drafts';
import { finishLeftRecording } from './robot/recorder';
import { guardRecordings } from './robot/recordingGuard';
import { navigate, useNav } from './lib/nav';
import { isElectron, native } from './lib/ipc';
import { saySettingsProblem, watchSettingsSave } from './lib/settingsSave';
import { sayStorageCopy, watchStorageSave } from './lib/storageCopyNotice';
import { loadAppSettings } from './lib/appSettings';
import { ensureLayoutLoaded } from './dashboard/layoutStore';
import { makeDefaultLayout } from './dashboard/widgetFactory';
import { startRobotEvents } from './dashboard/robotEvents';
import { startFieldBridge } from './autobuilder/fieldBridge';
// The app-wide STOP rules: the Autonomous auto-stop runs from this import, and Esc = STOP is registered below.
import { onEscKeyUp, onEscStop, resetEscKey, useStartPending } from './robot/autoStop';

/** Pages that manage their own scrolling and padding (full-bleed). */
const FILL_PAGES = new Set(['dashboard', 'autobuilder', 'editor']);

guardRecordings();

export default function App() {
  // Esc = STOP on every page while an OpMode may be running (robot/autoStop.ts).  Capture phase, so it runs first even
  // in a text field, a dialog, or the Code Editor; it never prevents the key, so they still get it.  A layout effect, so
  // it is added before any page's own key listeners (they come in effects), which may keep Esc to themselves.  Outside
  // the guard: Esc still stops the robot when the window below it fails.
  useLayoutEffect(() => {
    window.addEventListener('keydown', onEscStop, true);
    window.addEventListener('keyup', onEscKeyUp, true);
    window.addEventListener('focus', resetEscKey);
    return () => {
      window.removeEventListener('keydown', onEscStop, true);
      window.removeEventListener('keyup', onEscKeyUp, true);
      window.removeEventListener('focus', resetEscKey);
    };
  }, []);
  return (
    <CrashGuard fallback={windowCrash}>
      <Shell />
    </CrashGuard>
  );
}

function Shell() {
  const pageId = useNav((s) => s.page);
  useUiScale((s) => s.scale);
  const startPending = useStartPending();
  const opModeOn = useOpModeOn() || startPending;
  const narrow = useNarrowWindow();
  // The user's choice (View > Collapse the side menu and the nav-foot toggle share it; remembered on this computer).
  const { collapsed: collapsedPref, toggle: toggleCollapsedPref } = useNavCollapse();
  // Below ~1200 px the menu collapses automatically; the toggle at its foot opens it until the window grows again.
  const [narrowOpen, setNarrowOpen] = useState(false);
  const collapsed = narrow ? !narrowOpen : collapsedPref;
  const overlay = narrow && narrowOpen;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  useKeepScroll(mainRef, pageId);

  useEffect(() => {
    void finishLeftRecording(); // first, before anything can start a recording
    void offerDrafts();
    if (isElectron)
      // after the settings: a damaged file got back what this window still had
      void loadAppSettings().then(saySettingsProblem);
    sayStorageCopy();
    watchSettingsSave();
    watchStorageSave();
    // Connect on start-up (auto-reconnects until the user presses Disconnect), once the competition mode setting is
    // known: while it is on, connect() makes no robot connection.
    void loadCompetitionSetting()
      .then(resumeSimulator)
      .then((connecting) => {
        if (!connecting) useRobot.getState().connect();
      });
    startRobotEvents();
    watchFirstRun();
    startFieldBridge();
    void ensureLayoutLoaded(makeDefaultLayout);
  }, []);

  useEffect(() => {
    if (!narrow) setNarrowOpen(false);
  }, [narrow]);

  const toggleNav = () => (narrow ? setNarrowOpen((v) => !v) : toggleCollapsedPref());

  const page = pages.find((p) => p.id === pageId) ?? pages[0];
  const Page = page.component;
  // Optional pages (Shooter & Vision) are listed only when they apply to the robot; `pages` still routes every id.
  const navPages = useNavPages(page.id);
  const sections = Array.from(new Set(navPages.map((p) => p.section)));

  // The menu fits most windows; in a short one (or at a large UI scale) it scrolls.  Then the open page's item scrolls
  // into view, and the foot fades the items above it while more are below.
  const navRef = useRef<HTMLElement>(null);
  const [navMore, setNavMore] = useState(false);
  useEffect(() => {
    navRef.current?.querySelector('.nav-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [page.id]);
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const update = () => setNavMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [navPages.length]);

  // The window title (taskbar and Alt+Tab): "Dashboard · Match day — Kinetic"; the layout comes from the page's title
  // bar contribution (only the Dashboard has one).
  const layoutName = useTitleBar((s) => (s.pageId === page.id ? s.context : null));
  useEffect(() => {
    document.title = documentTitle(page.label, layoutName);
  }, [page.label, layoutName]);

  return (
    <div className="shell">
      {/* theme colors and corner radius settings -> the document (lib/appearance.ts); first, so its layout effects run
          before the title bar's */}
      <AppearanceSync />
      <TitleBar pageId={page.id} pageLabel={page.label} />
      <div className={`app app-body ${collapsed ? 'nav-collapsed' : ''} ${overlay ? 'nav-overlay' : ''}`}>
        <nav
          ref={navRef}
          className="nav"
          aria-label="Pages"
          // The overlay menu (narrow windows) closes with Escape and when the focus leaves it, so Tab never walks into
          // the page it covers.  Escape is not stopped or prevented: the app-wide Esc STOP and page-level Escape
          // handlers (STOP ALL on Hardware) still run.
          onKeyDown={(e) => {
            if (overlay && e.key === 'Escape') {
              setNarrowOpen(false);
              toggleRef.current?.focus();
            }
          }}
          onBlur={(e) => {
            const to = e.relatedTarget as Node | null;
            // relatedTarget is null when the whole window loses the focus (Alt+Tab): keep the menu open then.
            if (overlay && to && !e.currentTarget.contains(to)) setNarrowOpen(false);
          }}
        >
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
          <div className={`nav-foot${navMore ? ' has-more' : ''}`}>
            <button
              ref={toggleRef}
              className="nav-collapse-btn"
              onClick={toggleNav}
              title={collapsed ? 'Expand the side menu' : 'Collapse the side menu'}
              aria-label={collapsed ? 'Expand the side menu' : 'Collapse the side menu'}
              aria-expanded={!collapsed}
            >
              <span className="nav-collapse-icon" aria-hidden>
                <CollapseIcon collapsed={collapsed} />
              </span>
              {/* Stays in the DOM so the menu can collapse smoothly (CSS fades it out). */}
              <span className="nav-collapse-text" aria-hidden>
                Collapse
              </span>
            </button>
          </div>
        </nav>
        {overlay && <div className="nav-scrim fade-in" onClick={() => setNarrowOpen(false)} aria-hidden />}
        <div className="main">
          <CrashGuard fallback={connectionBarCrash}>
            <ConnectionBar />
          </CrashGuard>
          <CrashGuard>
            <CompetitionBanner />
          </CrashGuard>
          <div className="page-wrap">
            {/* tabIndex -1: the focus can be put here (never by Tab) when the control that had it goes away. */}
            <main ref={mainRef} key={page.id} className={`page page-anim ${FILL_PAGES.has(page.id) ? 'fill' : ''}`} aria-label={page.label} tabIndex={-1}>
              <CrashGuard fallback={pageCrash}>
                <Page />
              </CrashGuard>
            </main>
          </div>
          {/* The toast lane: closed when empty; while a toast shows it opens and the page area above gets shorter, so a
              toast never covers a card or the field.  It sits above the replay bar, which therefore never moves.  While
              an OpMode is on, and on a page with INIT, START, or STOP, it is one line in the status bar instead, and the
              page area keeps its height. */}
          <ToastHost oneLine={opModeOn} />
          <CrashGuard>
            <ReplayBar />
          </CrashGuard>
          <CrashGuard>
            <StatusBar />
          </CrashGuard>
        </div>
      </div>
      <DialogHost />
      <UpdatePrompt />
      <UnloadQuestion />
      <FileWindowNotice />
    </div>
  );
}
