// Robot Web Apps: the web pages served by the robot (RC console, FTC Dashboard, Panels, Pedro tuner, Limelight),
// with reachability, an embedded tabbed viewer (<webview>), the tools running alongside Kinetic in the robot code
// (integrations/RunningAlongside.tsx), and launchers for desktop tools and docs.  The RC console is always listed; the
// others are listed when they answer or this robot uses them (the project's Gradle files name the library, or the
// robot has a Limelight).  The rest wait under "Not found on this robot", so a team without them does not see a wall
// of "No answer" cards.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { GuestDialog, ToolsInfo } from '@shared/ipc';
import { DEFAULT_PORT, FALLBACK_PORT } from '@shared/protocol';
import { isElectron, native, onNative, openExternal } from '../lib/ipc';
import { joinPath } from '../lib/paths';
import { openRevClient, revClientFrom, RHC2_DOWNLOAD } from '../lib/revClient';
import { useProjectDir } from '../lib/appSettings';
import { notify } from '../components/toast';
import { robotUrl } from '../robot/robotUrls';
import type { RobotStore } from '../robot/storeTypes';
import { robotRequestsBlocked, useRobot } from '../robot/store';
import { isLocalHost } from '../robot/competitionStatus';
import { githubPage } from './code/logic';
import { GRADLE_FILES, GRADLE_LIB_PATTERNS } from '../tuning/drive/detect';
import { PRODUCT } from '@shared/names';
import { Icon, type IconName } from '../components/icons';
import { Callout, CardHead } from '../components/pageKit';
import { PageMessage } from './integrations/PageMessage';
import { tellPagePopup } from './integrations/pagePopup';
import { watchPage, type PageHealth, type WatchedPage } from './integrations/pageHealth';
import { RunningAlongside } from './integrations/RunningAlongside';
import { reachAtStart, type Reach } from './integrations/reachCheck';
import './code/code.css';
import './integrations/integrations.css';
import { rovingKeyDown, rovingTabIndex } from '../lib/a11y';
import '../components/panelKit.css';

const VIEWS = ['apps', 'tabs'] as const;
/** As text: React leaves out a true on an element it does not know. */
const ALLOW_POPUPS = { allowpopups: 'true' } as object;
const INERT = { inert: '' } as object;

interface WebApp {
  id: string;
  name: string;
  icon: IconName;
  desc: string;
  /**
   * The page's address.  `at(port, path)` is a robot port's URL over the current route (the robot address on Wi-Fi, or
   * the forwarded 127.0.0.1 port over USB: robot/robotUrls.ts robotUrl).
   */
  url(at: RobotAt): string;
  /** MJPEG streams and similar: open in the browser only. */
  noEmbed?: boolean;
  /** Listed first only when the project or robot uses this library (or the app answers); none = always listed. */
  lib?: Lib;
  /**
   * Served by the Robot Controller's own web server (port 8080), which answers every path: an answer does not show
   * that the app is in the robot code, so it never lists the app by itself.
   */
  onRcServer?: boolean;
  /**
   * Listed only while it answers (the Limelight's own addresses: the USB subnet may differ on some laptops, so an
   * address that does not answer is not offered as a link).
   */
  onlyWhenUp?: boolean;
}

/** A robot port's URL over the current route. */
type RobotAt = (port: number, path?: string) => string;

/** A library a robot project can use; it decides which apps and docs are listed first. */
type Lib = 'dash' | 'panels' | 'pedro' | 'rr' | 'limelight';

const APPS: WebApp[] = [
  { id: 'rc', name: 'Robot Controller console', icon: 'cpu', desc: 'The Control Hub’s own pages: configuration, OpMode list, logs, OnBot Java, and updates.', url: (at) => at(8080) },
  { id: 'dash', name: 'FTC Dashboard', icon: 'chart', desc: 'ACME Robotics FTC Dashboard, when the project includes it.', url: (at) => at(8080, '/dash'), lib: 'dash', onRcServer: true },
  { id: 'panels', name: 'Panels', icon: 'grid', desc: 'FTControl Panels, when the project includes it.', url: (at) => at(8001), lib: 'panels' },
  { id: 'pedro', name: 'Pedro Pathing tuner', icon: 'route', desc: 'Pedro Pathing’s tuning pages (AutoTune), served on ports 10158 and 12649 from when the Robot Controller app starts.', url: (at) => at(10158), lib: 'pedro' },
  { id: 'll', name: 'Limelight (through the robot)', icon: 'eye', desc: 'Limelight settings and pipelines, reached through the robot over Wi-Fi or USB.', url: (at) => at(5801), lib: 'limelight' },
  { id: 'llstream', name: 'Limelight camera stream', icon: 'video', desc: 'The live picture from the Limelight, reached through the robot.', url: (at) => at(5800), noEmbed: true, lib: 'limelight' },
  { id: 'llusb', name: 'Limelight (USB, direct)', icon: 'usb', desc: 'When the Limelight is plugged straight into this laptop by USB.', url: () => 'http://172.29.0.1:5801', lib: 'limelight', onlyWhenUp: true },
  { id: 'lllocal', name: 'Limelight (limelight.local)', icon: 'wifi', desc: 'When the Limelight is on the same network as this laptop.', url: () => 'http://limelight.local:5801', lib: 'limelight', onlyWhenUp: true },
];

interface DocLink {
  name: string;
  url: string;
  desc: string;
  /** Listed with the others only when the project or robot uses this library; none = always listed. */
  lib?: Lib;
}

const DOC_LINKS: DocLink[] = [
  { name: 'FTC Docs', url: 'https://ftc-docs.firstinspires.org', desc: 'Official FIRST Tech Challenge documentation.' },
  { name: 'Game Manual 0', url: 'https://gm0.org', desc: 'The community guide to building and programming FTC robots.' },
  { name: 'Road Runner docs', url: 'https://rr.brott.dev/docs/v1-0/installation/', desc: 'Motion planning, localization, and tuning.', lib: 'rr' },
  { name: 'FTC Dashboard docs', url: 'https://acmerobotics.github.io/ftc-dashboard/', desc: 'Live telemetry, graphs, and config variables in the browser.', lib: 'dash' },
  { name: 'Pedro Pathing docs', url: 'https://pedropathing.com/docs', desc: 'Path following, tuning, and examples.', lib: 'pedro' },
  { name: 'Limelight docs', url: 'https://docs.limelightvision.io', desc: 'Pipelines, AprilTags, and the FTC API.', lib: 'limelight' },
];

// ------------------------------------------------------------------------------------------------ what this robot uses

// The Road Runner, Pedro, and Panels patterns and GRADLE_FILES live in tuning/drive/detect.ts (Drive Tuning reuses them).
const LIB_PATTERNS: [Exclude<Lib, 'limelight'>, RegExp][] = [
  ['dash', /acmerobotics[.:]dashboard|ftc-dashboard/i],
  ['rr', GRADLE_LIB_PATTERNS.rr],
  ['pedro', GRADLE_LIB_PATTERNS.pedro],
  ['panels', GRADLE_LIB_PATTERNS.panels],
];

/** Libraries named in the chosen project's Gradle files (desktop app only). */
function useProjectLibs(dir: string | null | undefined): Set<Lib> {
  const [libs, setLibs] = useState<Set<Lib>>(() => new Set());
  useEffect(() => {
    if (!isElectron || !dir) {
      setLibs(new Set());
      return;
    }
    let alive = true;
    void (async () => {
      let text = '';
      for (const rel of GRADLE_FILES) {
        const p = joinPath(dir, rel);
        try {
          if (await native.fs.exists(p)) text += '\n' + (await native.fs.readText(p));
        } catch {
          /* unreadable: skip */
        }
      }
      if (alive) setLibs(new Set(LIB_PATTERNS.filter(([, re]) => re.test(text)).map(([lib]) => lib)));
    })();
    return () => {
      alive = false;
    };
  }, [dir]);
  return libs;
}

// Whether the robot has a Limelight: a Limelight camera or Limelight/ topics, or a Limelight 3A in its configuration.
// Cached per topic list, so the store selector stays cheap at the data rate.
const limelightMemo = new WeakMap<object, boolean>();
function robotHasLimelight(s: RobotStore): boolean {
  if (s.hello?.cameras?.some((c) => /limelight/i.test(c.name))) return true;
  if (s.devices?.devices.some((d) => d.type === 'Limelight' || /\.Limelight3A$/.test(d.className))) return true;
  let hit = limelightMemo.get(s.topics);
  if (hit === undefined) {
    hit = Object.keys(s.topics).some((n) => /^limelight\//i.test(n));
    limelightMemo.set(s.topics, hit);
  }
  return hit;
}

async function probe(url: string, timeoutMs = 2500): Promise<boolean> {
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    return true; // an opaque response still means something answered
  } catch {
    return false;
  }
}

// Open tabs live outside the page so they survive page changes.
interface Tab {
  id: number;
  url: string;
  title: string;
}
const useTabs = create<{ tabs: Tab[]; active: number | null; view: 'apps' | 'tabs' }>(() => ({ tabs: [], active: null, view: 'apps' }));
let tabCounter = 1;
function openTab(url: string, title: string) {
  const id = tabCounter++;
  useTabs.setState((s) => ({ tabs: [...s.tabs, { id, url, title }], active: id, view: 'tabs' }));
}
function closeTab(id: number) {
  useTabs.setState((s) => {
    const i = s.tabs.findIndex((t) => t.id === id);
    const tabs = s.tabs.filter((t) => t.id !== id);
    const active = s.active === id ? (tabs[Math.max(0, i - 1)]?.id ?? null) : s.active;
    return { tabs, active, view: tabs.length ? s.view : 'apps' };
  });
}

/** Opens a web page outside the app and reports a failure. */
function openPage(url: string) {
  openExternal(url, (e) => notify(String(e), 'err'));
}

export default function IntegrationsPage() {
  const host = useRobot((s) => s.host);
  const link = useRobot((s) => s.link);
  const usb = link?.kind === 'usb';
  const robotPort = useRobot((s) => s.port);
  const sim = useRobot((s) => !!s.hello?.robot?.sim);
  // The browser build on a 127.0.0.1 port that is not the robot server's own: the desktop app's USB forward (the robot's
  // other ports are forwarded to the desktop app only) or a simulator.  Either way a page that does not answer is normal.
  const browserForward = !isElectron && !usb && isLocalHost(host) && robotPort !== DEFAULT_PORT && robotPort !== FALLBACK_PORT;
  // Over USB every robot port goes through its adb forward on 127.0.0.1 (robot/link.ts).
  const at = useCallback<RobotAt>((port, path = '/') => robotUrl(port, path, 'http', { host, link }), [host, link]);
  const [dir] = useProjectDir();
  const projectLibs = useProjectLibs(dir);
  const limelight = useRobot(robotHasLimelight);
  const libs = useMemo(() => {
    const out = new Set(projectLibs);
    if (limelight) out.add('limelight');
    return out;
  }, [projectLibs, limelight]);
  const { tabs, view } = useTabs();
  const [reach, setReach] = useState<Record<string, Reach>>({});
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  // A check in progress (the 20 s recheck keeps the cards' answers, so only the Check again button shows it).
  const [running, setRunning] = useState(false);
  const runs = useRef(0);
  const blocked = useRobot(robotRequestsBlocked);
  // The apps that answered the last check: an onlyWhenUp card stays listed while the 20 s recheck runs, so it does not blink.
  const wasUp = useRef<Set<string>>(new Set());

  // fresh: a manual check, or a new address or competition mode ending (every card shows Checking); else the 20 s
  // recheck, which keeps each card's last answer (reachCheck.ts).
  const check = useCallback(async (fresh: boolean) => {
    // Competition mode: no port probes (the cards say "Not checked").
    if (robotRequestsBlocked()) {
      wasUp.current.clear();
      setReach(Object.fromEntries(APPS.map((a) => [a.id, 'off' as Reach])));
      setCheckedAt(null);
      return;
    }
    setReach((r) => reachAtStart(r, APPS.map((a) => a.id), fresh));
    runs.current++;
    setRunning(true);
    await Promise.all(
      APPS.map(async (a) => {
        const ok = await probe(a.url(at));
        if (ok) wasUp.current.add(a.id);
        else wasUp.current.delete(a.id);
        setReach((r) => ({ ...r, [a.id]: ok ? 'up' : 'down' }));
      }),
    );
    setCheckedAt(Date.now());
    setRunning(--runs.current > 0);
  }, [at, blocked]);

  useEffect(() => {
    void check(true);
    const t = window.setInterval(() => document.visibilityState === 'visible' && void check(false), 20_000);
    return () => clearInterval(t);
  }, [check]);

  // Competition mode: the robot pages opened here earlier are closed, so their web views never load from the robot.
  useEffect(() => {
    if (blocked) useTabs.setState({ tabs: [], active: null, view: 'apps' });
  }, [blocked]);

  // Listed: the RC console, every app this robot uses, and every app that answers.  The rest wait in "Not found",
  // except the onlyWhenUp ones (the Limelight's direct addresses), which are listed only while they answer.
  const expected = (a: WebApp) => !a.lib || libs.has(a.lib);
  const answers = (a: WebApp) => reach[a.id] === 'up' || (reach[a.id] === 'checking' && wasUp.current.has(a.id));
  const shown = APPS.filter((a) => (a.onlyWhenUp ? answers(a) : expected(a) || (reach[a.id] === 'up' && !a.onRcServer)));
  const others = APPS.filter((a) => !shown.includes(a) && !a.onlyWhenUp);
  const upCount = shown.filter((a) => reach[a.id] === 'up').length;
  const checking = running || Object.values(reach).some((r) => r === 'checking');
  const showViewer = view === 'tabs' && tabs.length > 0 && !blocked;

  return (
    <div className={`wa-page fade-in ${showViewer ? 'fill' : ''}`}>
      <header className="page-header">
        <h1>Robot Web Apps</h1>
        <span className="page-sub">
          Pages served by the robot {usb ? 'over USB' : <>at <span className="mono">{host}</span></>}, and your desktop tools.
        </span>
        <div className="toolbar">
          {/* Open here (in-app tabs) is a desktop app feature: the browser opens robot pages in its own tabs. */}
          {isElectron && (
            <div
              className="seg"
              role="radiogroup"
              aria-label="View"
              onKeyDown={(e) => rovingKeyDown(e, VIEWS, view, (v) => useTabs.setState({ view: v }), (v) => v === 'tabs' && !tabs.length)}
            >
              <button
                role="radio"
                aria-checked={view === 'apps'}
                tabIndex={rovingTabIndex(VIEWS, view, 0, (v) => v === 'tabs' && !tabs.length)}
                className={view === 'apps' ? 'active' : ''}
                onClick={() => useTabs.setState({ view: 'apps' })}
                title="The list of robot pages and tools"
              >
                Apps
              </button>
              <button
                role="radio"
                aria-checked={view === 'tabs'}
                tabIndex={rovingTabIndex(VIEWS, view, 1, (v) => v === 'tabs' && !tabs.length)}
                className={view === 'tabs' ? 'active' : ''}
                onClick={() => useTabs.setState({ view: 'tabs' })}
                disabled={!tabs.length}
                title={tabs.length ? `The robot pages you opened inside ${PRODUCT}` : `Press Open here on an app to open it inside ${PRODUCT}`}
              >
                Open tabs ({tabs.length})
              </button>
            </div>
          )}
          <button
            className={`btn ${checking ? 'busy' : ''}`}
            onClick={() => void check(true)}
            disabled={blocked}
            aria-label="Check which robot pages answer"
            title={blocked ? 'Competition mode is on, so Kinetic does not contact the robot' : 'Ask every robot page again'}
          >
            {!checking && <Icon name="refresh" />} Check again
          </button>
        </div>
      </header>
      {showViewer ? (
        <Viewer />
      ) : (
        <>
          <section aria-labelledby="robot-apps-title" className="wa-section">
            <div className="wa-section-head">
              <h2 id="robot-apps-title">On the robot</h2>
              <span className={`badge ${!checkedAt || (sim && !upCount) ? 'off' : upCount ? 'ok' : 'warn'}`} role="status" aria-live="polite">
                {blocked ? 'Not checked: competition mode' : checkedAt ? `${upCount ? '✓ ' : sim ? '' : '! '}${upCount} of ${shown.length} answer` : '… Checking'}
              </span>
              {checkedAt && <span className="hint">Checked at {new Date(checkedAt).toLocaleTimeString()}. {PRODUCT} checks again every 20 seconds.</span>}
            </div>
            {blocked && (
              <Callout kind="info">
                Competition mode is on, so {PRODUCT} does not contact the robot. Turn it off in Settings &gt; Network or on the banner to check these pages.
              </Callout>
            )}
            {!blocked && sim && checkedAt != null && upCount === 0 && (
              <p className="hint" style={{ margin: 0 }}>
                The simulator does not have these pages. Connect to a robot to use them.
              </p>
            )}
            {!blocked && !sim && browserForward && checkedAt != null && upCount === 0 && (
              <p className="hint" style={{ margin: 0 }}>
                No robot page answers at this address. If the desktop app reaches the robot over USB, open the pages there, or join the robot Wi-Fi. A
                simulator may not have these pages.
              </p>
            )}
            {!blocked && !sim && !browserForward && checkedAt != null && upCount === 0 && (
              <Callout kind="warn">
                No robot page answers {usb ? 'over USB' : <>at <span className="mono">{host}</span></>}.{' '}
                {usb ? 'Make sure the robot is on and its USB cable is plugged in.' : 'Join the robot Wi-Fi, or connect over USB, and make sure the Control Hub is on.'} You can
                still open a page; it loads once the robot answers.
              </Callout>
            )}
            <div className="wa-grid stagger">
              {shown.map((a) => (
                <AppCard key={a.id} app={a} url={a.url(at)} reach={reach[a.id] ?? 'checking'} expected={expected(a)} sim={sim} />
              ))}
            </div>
            {others.length > 0 && (
              <details className="sp-details" style={{ marginTop: 12 }}>
                <summary title="Apps that are not part of this robot's code, or do not answer right now">Not found on this robot ({others.length})</summary>
                <div className="sp-details-body">
                  <p className="hint" style={{ margin: '0 0 10px' }}>
                    {dir
                      ? 'The project does not name these libraries, and they do not answer.'
                      : 'They do not answer. Choose the project on the Code & Deploy page to match them to its libraries.'}{' '}
                    {others.some((a) => a.onRcServer) && 'The Robot Controller answers for FTC Dashboard’s address whether or not the code includes it, so that answer does not count. '}
                    {PRODUCT} keeps checking them; one that answers moves up.
                  </p>
                  <div className="wa-grid">
                    {others.map((a) => (
                      <AppCard key={a.id} app={a} url={a.url(at)} reach={reach[a.id] ?? 'checking'} expected={false} />
                    ))}
                  </div>
                </div>
              </details>
            )}
          </section>
          <RunningAlongside />
          <ToolsSection libs={libs} />
        </>
      )}
    </div>
  );
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    notify('Address copied.', 'ok');
  } catch {
    notify('Could not copy the address.', 'err');
  }
}

function AppCard({
  app,
  url,
  reach,
  expected = true,
  sim = false,
}: {
  app: WebApp;
  url: string;
  reach: Reach;
  /** false: not part of this robot's code as far as the app knows, so no answer is normal (no red badge). */
  expected?: boolean;
  /** Kinetic is connected to a simulator, which has no robot pages. */
  sim?: boolean;
}) {
  const canEmbed = isElectron && !app.noEmbed;
  // The Robot Controller's server answers for an app it hosts whether or not the app is in the code: "not found" then.
  const rcAnswers = !expected && !!app.onRcServer && reach === 'up';
  if (rcAnswers) reach = 'down';
  const quietDown = reach === 'down' && (!expected || sim);
  return (
    <article className={`panel wa-card ${quietDown ? 'down quiet' : reach}`} aria-labelledby={`app-${app.id}`}>
      <CardHead icon={app.icon} title={app.name} id={`app-${app.id}`} level={3} plain>
        <span
          className={`badge ${reach === 'up' ? 'ok' : reach === 'down' && !quietDown ? 'err' : 'off'}`}
          title={
            reach === 'off'
              ? `Competition mode is on, so ${PRODUCT} does not contact the robot.`
              : reach === 'up'
              ? 'Something answers at this address'
              : rcAnswers
                ? `The Robot Controller answers at this address whether or not ${app.name} is in the robot code, and no chosen project names it.`
                : quietDown && sim
                ? 'Nothing answers at this address. The simulator does not have this page.'
                : quietDown
                ? 'Nothing answers at this address. That is normal when the robot code does not include this app.'
                : reach === 'down'
                ? 'Nothing answers at this address. Is the laptop on the robot Wi-Fi, and is this app part of the robot code?'
                : 'Checking whether this page answers'
          }
        >
          {reach === 'off' ? (
            'Not checked'
          ) : reach === 'up' ? (
            '✓ Answers'
          ) : rcAnswers ? (
            'Not found'
          ) : quietDown ? (
            'Not running'
          ) : reach === 'down' ? (
            '✕ No answer'
          ) : (
            <>
              <span className="spinner" aria-hidden /> Checking
            </>
          )}
        </span>
      </CardHead>
      <div className="wa-url">
        <span className="truncate" title={url}>
          {url}
        </span>
        <button className="btn ghost icon small" onClick={() => void copyText(url)} aria-label={`Copy the address of ${app.name}`} title="Copy the address">
          <Icon name="copy" size={14} />
        </button>
      </div>
      <p className="wa-desc">{app.desc}</p>
      <div className="cd-actions">
        {canEmbed && (
          <button
            className={`btn ${reach === 'down' || reach === 'off' ? '' : 'primary'}`}
            onClick={() => openTab(url, app.name)}
            disabled={reach === 'off'}
            aria-label={`Open ${app.name} here`}
            title={reach === 'off' ? `Competition mode is on, so ${PRODUCT} does not open robot pages` : 'Open this page in a tab inside the app'}
          >
            Open here
          </button>
        )}
        <button
          className={`btn ${canEmbed ? 'ghost' : reach === 'down' ? '' : 'primary'}`}
          onClick={() => openPage(url)}
          aria-label={`Open ${app.name} in the browser`}
          title="Open this page in your web browser"
        >
          <Icon name="external" /> Open in browser
        </button>
      </div>
    </article>
  );
}

function DocList({ links }: { links: DocLink[] }) {
  return (
    <ul className="wa-links">
      {links.map((d) => (
        <li key={d.url}>
          <button className="wa-link" onClick={() => openPage(d.url)} title={d.url}>
            <Icon name="external" />
            <span className="wa-link-text">
              <strong>{d.name}</strong>
              <span>{d.desc}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type WebviewEl = HTMLElement & {
  reload(): void;
  goBack(): void;
  goForward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getURL(): string;
  stop(): void;
  getWebContentsId(): number;
} & WatchedPage;

/** Who signs a message: never the page's own title, which could say "Kinetic". */
function hostOf(url: string): string {
  try {
    return new URL(url).host || 'this page';
  } catch {
    return 'this page';
  }
}

function Viewer() {
  const { tabs, active } = useTabs();
  const current = tabs.find((t) => t.id === active) ?? tabs[0];
  const views = useRef(new Map<number, WebviewEl>());
  /** The elements that have their listeners: `bind` is a new ref on each render, so React calls it again with the same one. */
  const bound = useRef(new WeakSet<HTMLElement>());
  const [state, setState] = useState<Record<number, { url: string; loading: boolean; error?: string; health?: PageHealth; back: boolean; fwd: boolean }>>({});

  // The messages (alert, confirm) that robot pages wait on, oldest first (electron/lib/guestDialogs.ts).
  const [messages, setMessages] = useState<(GuestDialog & { tab: number })[]>([]);
  const asking = useRef(new Set<number>());
  asking.current = new Set(messages.map((m) => m.tab));
  const answer = (m: GuestDialog & { tab: number }, ok: boolean, stop = false) => {
    setMessages((all) => all.filter((x) => x.id !== m.id));
    void native.window.pageMessageAnswer(m.id, ok, stop).catch(() => undefined);
    // The keys go back to the robot page, unless its next message or another control has them by then.
    setTimeout(() => {
      if (document.activeElement === document.body) views.current.get(m.tab)?.focus();
    }, 300);
  };
  useEffect(() => {
    const offs = [
      onNative('window.pageMessage', (m: GuestDialog) => {
        const tab = [...views.current].find(([, wv]) => {
          try {
            return wv.getWebContentsId() === m.guest;
          } catch {
            return false; // not attached yet
          }
        })?.[0];
        if (tab == null) void native.window.pageMessageAnswer(m.id, false, false).catch(() => undefined);
        else setMessages((all) => [...all, { ...m, tab }]);
      }),
      onNative('window.pagePopup', tellPagePopup),
      onNative('window.pageMessageGone', (id: number) => setMessages((all) => all.filter((x) => x.id !== id))),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  const bind = (id: number) => (el: HTMLElement | null) => {
    const wv = el as WebviewEl | null;
    if (!wv) {
      views.current.delete(id);
      return;
    }
    views.current.set(id, wv);
    if (bound.current.has(wv)) return;
    bound.current.add(wv);
    const update = (patch: Partial<{ url: string; loading: boolean; error?: string; health: PageHealth }>) =>
      setState((s) => {
        let back = false;
        let fwd = false;
        try {
          back = wv.canGoBack();
          fwd = wv.canGoForward();
        } catch {
          /* not attached yet */
        }
        const prev = s[id] ?? { url: '', loading: false };
        return { ...s, [id]: { ...prev, ...patch, back, fwd } };
      });
    watchPage(wv, (health) => update(health === 'stopped' ? { health, loading: false } : { health }), () => asking.current.has(id));
    wv.addEventListener('did-start-loading', () => update({ loading: true, error: undefined }));
    wv.addEventListener('did-stop-loading', () => update({ loading: false }));
    wv.addEventListener('did-navigate', (e) => update({ url: (e as unknown as { url: string }).url }));
    wv.addEventListener('did-navigate-in-page', (e) => update({ url: (e as unknown as { url: string }).url }));
    wv.addEventListener('page-title-updated', (e) => {
      const title = (e as unknown as { title: string }).title;
      if (title) useTabs.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, title } : t)) }));
    });
    wv.addEventListener('did-fail-load', (e) => {
      const ev = e as unknown as { errorCode: number; errorDescription: string; isMainFrame: boolean };
      if (ev.isMainFrame && ev.errorCode !== -3) update({ loading: false, error: ev.errorDescription || `Error ${ev.errorCode}` });
    });
  };

  if (!current) return null;
  const st = state[current.id];
  const message = messages.find((m) => m.tab === current.id);
  const waits = (id: number) => id !== current.id && messages.some((m) => m.tab === id);
  const wv = () => views.current.get(current.id);
  /** The toolbar's buttons: a page that waits for an answer goes nowhere, so its message is canceled first. */
  const leave = (go: (page: WebviewEl) => void, stop = false) => {
    if (message) answer(message, false, stop);
    const page = wv();
    if (page) go(page);
  };
  const reload = (page: WebviewEl) => {
    try {
      void native.window.pageMessagesAgain(page.getWebContentsId()).catch(() => undefined);
    } catch {
      /* not attached yet: nothing was stopped */
    }
    page.reload();
  };
  return (
    <section className="wa-viewer" aria-label="Embedded robot pages">
      <div className="wa-tabs" role="tablist" aria-label="Open pages">
        {tabs.map((t) => (
          <div key={t.id} className={`wa-tab ${t.id === current.id ? 'active' : ''}`}>
            <button className="wa-tab-main" role="tab" aria-selected={t.id === current.id} onClick={() => useTabs.setState({ active: t.id })} title={`${t.title}\n${t.url}${waits(t.id) ? '\nThis page shows a message and waits for your answer.' : ''}`}>
              {waits(t.id) ? (
                <>
                  <Icon name="alert" size={14} />
                  <span className="sr-only">Waits for your answer: </span>
                </>
              ) : state[t.id]?.loading ? <span className="spinner" aria-hidden /> : <Icon name="globe" size={14} />}
              <span className="truncate">{t.title}</span>
            </button>
            <button className="wa-close" onClick={() => closeTab(t.id)} aria-label={`Close ${t.title}`} title="Close this tab">
              <Icon name="x" size={12} />
            </button>
          </div>
        ))}
        <button
          className="btn ghost icon small"
          onClick={() => useTabs.setState({ view: 'apps' })}
          aria-label="Open another robot page"
          title="Back to the app list to open another page"
          style={{ flex: 'none' }}
        >
          <Icon name="plus" size={14} />
        </button>
      </div>
      <div className="wa-toolbar">
        <button className="btn ghost icon small" onClick={() => leave((page) => page.goBack())} disabled={!st?.back} aria-label="Back" title="Back">
          <Icon name="arrowLeft" />
        </button>
        <button className="btn ghost icon small" onClick={() => leave((page) => page.goForward())} disabled={!st?.fwd} aria-label="Forward" title="Forward">
          <Icon name="arrowRight" />
        </button>
        <button className={`btn ghost icon small ${st?.loading ? 'busy' : ''}`} onClick={() => leave(reload, true)} aria-label="Reload" title="Reload this page">
          {!st?.loading && <Icon name="refresh" />}
        </button>
        <label className="wa-address" title="The address of this page (read-only)">
          <Icon name="globe" size={14} />
          <input readOnly value={st?.url || current.url} aria-label="Page address" onFocus={(e) => e.currentTarget.select()} />
        </label>
        <button className="btn small" onClick={() => openPage(st?.url || current.url)} aria-label="Open this page in the browser" title="Open this page in your web browser">
          <Icon name="external" size={14} /> Browser
        </button>
        <button className="btn small ghost" onClick={() => closeTab(current.id)} aria-label="Close this tab">
          Close tab
        </button>
      </div>
      {st?.error && (
        <Callout kind="err" role="alert">
          <strong>The page did not load:</strong> {st.error}. Is the laptop on the robot Wi-Fi, and is this app running on the robot?
        </Callout>
      )}
      {!message && (st?.health === 'stopped' || st?.health === 'hung') && <PageHealthNote health={st.health} reload={() => leave(reload)} close={() => closeTab(current.id)} />}
      <div className="wa-frame">
        {st?.loading && <div className="wa-loading" aria-hidden />}
        {message && <PageMessage key={message.id} message={message} from={hostOf(st?.url || current.url)} answer={(ok, stop) => answer(message, ok, stop)} />}
        {/* inert: a page that waits for an answer, or that stopped, passes no key on, Esc included, so the focus must not get into it (Tab). */}
        {/* allowpopups: without it a link that opens a new window never reaches main.ts, which sends it to the browser. */}
        {tabs.map((t) => (
          <webview key={t.id} ref={bind(t.id)} src={t.url} partition="persist:robot-web-apps" {...ALLOW_POPUPS} {...(messages.some((m) => m.tab === t.id) || state[t.id]?.health === 'stopped' ? INERT : {})} className={t.id === current.id ? '' : 'hidden'} />
        ))}
      </div>
    </section>
  );
}

function PageHealthNote({ health, reload, close }: { health: 'stopped' | 'hung'; reload(): void; close(): void }) {
  return (
    <Callout kind="warn" role="alert">
      {health === 'stopped' ? (
        <>
          <strong>This page stopped.</strong> It may have run out of memory. {PRODUCT} itself still works.{' '}
          <button type="button" className="btn small" onClick={reload}>
            Reload
          </button>
        </>
      ) : (
        <>
          <strong>This page is not responding.</strong> It may be busy. {PRODUCT} itself still works.{' '}
          <button type="button" className="btn small" onClick={close}>
            Close tab
          </button>
        </>
      )}
    </Callout>
  );
}

function ToolsSection({ libs }: { libs: Set<Lib> }) {
  const [dir] = useProjectDir();
  const [tools, setTools] = useState<ToolsInfo | null>(null);
  const [detected, setDetected] = useState(false);
  const [remote, setRemote] = useState<string | null>(null);
  useEffect(() => {
    if (!isElectron) return;
    native.tools
      .detect()
      .then(setTools, () => setTools(null))
      .finally(() => setDetected(true));
  }, []);
  useEffect(() => {
    if (!isElectron || !dir) return setRemote(null);
    native.project.info(dir).then((i) => setRemote(i.git?.remote ?? null), () => setRemote(null));
  }, [dir]);
  const gh = githubPage(remote);
  // RHC2 or the legacy client when installed; otherwise a link to REV's download page (Kinetic never bundles it).  The
  // launch and the download page go through lib/revClient.ts, the one REV Hardware Client launcher in the app.
  const rev = revClientFrom(tools);
  const revName = rev?.name ?? 'REV Hardware Client';
  const revMissing = !isElectron || (detected && !rev);
  const launch = async (what: 'studio' | 'code' | 'rev') => {
    try {
      if (what === 'rev') {
        const r = await openRevClient(native.tools, openPage, rev);
        if (r.kind === 'failed') throw new Error(r.message);
        if (r.kind === 'launched') notify(`Starting ${r.name}…`, 'ok');
        return;
      }
      const r = what === 'studio' ? await native.tools.openInAndroidStudio(dir) : await native.tools.openInVSCode(dir);
      if (!r.ok) throw new Error(r.stderr);
      notify(what === 'studio' ? 'Opening Android Studio…' : 'Opening VS Code…', 'ok');
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'err');
    }
  };
  const noProject = !dir ? 'Choose a project on the Code & Deploy page first' : undefined;
  return (
    <section aria-labelledby="tools-title" className="wa-section">
      <div className="wa-section-head">
        <h2 id="tools-title">Tools and docs</h2>
        <span className="hint">Editors, REV tools, and reference pages on this laptop and the web.</span>
      </div>
      <div className="wa-grid stagger">
        <article className="panel wa-card wa-top" aria-labelledby="tools-desktop">
          <CardHead icon="desktop" title="Desktop tools" id="tools-desktop" level={3} plain />
          <p className="wa-desc">
            Open the current project{dir ? '' : ' (none chosen yet)'} in an editor, or start a REV tool.
            {!isElectron && ' These need the desktop app.'}
          </p>
          <div className="cd-actions">
            <button className="btn" disabled={!isElectron || !dir || !tools?.androidStudio} title={noProject ?? tools?.androidStudio ?? 'Android Studio was not found'} onClick={() => void launch('studio')}>
              Android Studio
            </button>
            <button className="btn" disabled={!isElectron || !dir || !tools?.vscode} title={noProject ?? tools?.vscode ?? 'VS Code was not found'} onClick={() => void launch('code')}>
              VS Code
            </button>
            {revMissing ? (
              <button className="btn" title={isElectron ? 'REV Hardware Client was not found on this laptop. Opens REV’s download page in your web browser.' : 'Opens REV’s download page in a new tab'} onClick={() => openPage(RHC2_DOWNLOAD)}>
                <Icon name="external" /> Download REV Hardware Client 2
              </button>
            ) : (
              <button className="btn" disabled={!tools?.revHardwareClient} title={tools?.revHardwareClient ?? 'Looking for REV Hardware Client'} onClick={() => void launch('rev')}>
                {tools ? revName : 'REV Hardware Client'}
              </button>
            )}
          </div>
          <p className="hint" style={{ margin: 0 }}>
            Close the REV Hardware Client before deploying from {PRODUCT}: both use the same deploy connection (adb).
          </p>
        </article>
        <article className="panel wa-card" aria-labelledby="tools-github">
          <CardHead icon="branch" title="Project on GitHub" id="tools-github" level={3} plain />
          <div className="wa-url">
            <span className="truncate" title={gh ?? remote ?? undefined}>
              {gh ?? remote ?? 'No GitHub remote'}
            </span>
          </div>
          <p className="wa-desc">Issues, pull requests, and the code history (needs internet).</p>
          <div className="cd-actions">
            <button
              className="btn"
              disabled={!gh}
              onClick={() => gh && openPage(gh)}
              title={gh ? 'Open the repository in your web browser' : 'Choose a project with a GitHub remote on the Code & Deploy page'}
            >
              <Icon name="external" /> Open GitHub page
            </button>
          </div>
        </article>
        <article className="panel wa-card" aria-labelledby="tools-docs">
          <CardHead icon="book" title="Documentation" id="tools-docs" level={3} plain />
          <DocList links={DOC_LINKS.filter((d) => !d.lib || libs.has(d.lib))} />
          {DOC_LINKS.some((d) => d.lib && !libs.has(d.lib)) && (
            // Pinned to the card's bottom like the other cards' actions, so a taller neighbor leaves no uneven padding.
            <details className="sp-details" style={{ marginTop: 'auto' }}>
              <summary>More docs</summary>
              <div className="sp-details-body">
                <DocList links={DOC_LINKS.filter((d) => d.lib && !libs.has(d.lib))} />
              </div>
            </details>
          )}
        </article>
      </div>
    </section>
  );
}
