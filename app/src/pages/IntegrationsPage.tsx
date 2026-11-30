// Robot Web Apps: the web pages served by the robot (RC console, FTC Dashboard, Panels, Pedro tuner, Limelight),
// with reachability, an embedded tabbed viewer (<webview>), and launchers for desktop tools and docs.
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { ToolsInfo } from '@shared/ipc';
import { isElectron, native } from '../lib/ipc';
import { useProjectDir } from '../components/appSettings';
import { notify } from '../components/toast';
import { useRobot } from '../robot/store';
import { githubPage } from '../code/logic';
import { PRODUCT } from '../code/names';
import '../code/code.css';

interface WebApp {
  id: string;
  name: string;
  desc: string;
  url(host: string): string;
  /** MJPEG streams and similar: open in the browser only. */
  noEmbed?: boolean;
}

const APPS: WebApp[] = [
  { id: 'rc', name: 'Robot Controller console', desc: 'The Control Hub’s own pages: configuration, OpMode list, logs, OnBot Java, and updates.', url: (h) => `http://${h}:8080` },
  { id: 'dash', name: 'FTC Dashboard', desc: 'ACME Robotics FTC Dashboard, when the project includes it.', url: (h) => `http://${h}:8080/dash` },
  { id: 'panels', name: 'Panels', desc: 'FTControl Panels, when the project includes it.', url: (h) => `http://${h}:8001` },
  { id: 'pedro', name: 'Pedro Pathing tuner', desc: 'Pedro Pathing tuning and path visualizer.', url: (h) => `http://${h}:10158` },
  { id: 'll', name: 'Limelight (through the robot)', desc: `Limelight settings and pipelines, forwarded by the ${PRODUCT} robot library over the robot Wi-Fi.`, url: (h) => `http://${h}:5801` },
  { id: 'llstream', name: 'Limelight camera stream', desc: 'The raw Limelight video stream (MJPEG).', url: (h) => `http://${h}:5800`, noEmbed: true },
  { id: 'llusb', name: 'Limelight (USB, direct)', desc: 'When the Limelight is plugged straight into this laptop by USB.', url: () => 'http://172.29.0.1:5801' },
  { id: 'lllocal', name: 'Limelight (limelight.local)', desc: 'When the Limelight is on the same network as this laptop.', url: () => 'http://limelight.local:5801' },
];

const DOC_LINKS = [
  { name: 'FTC Docs', url: 'https://ftc-docs.firstinspires.org', desc: 'Official FIRST Tech Challenge documentation.' },
  { name: 'Pedro Pathing docs', url: 'https://pedropathing.com/docs', desc: 'Path following, tuning, and examples.' },
  { name: 'Limelight docs', url: 'https://docs.limelightvision.io', desc: 'Pipelines, AprilTags, and the FTC API.' },
];

type Reach = 'checking' | 'up' | 'down';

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

function openExternal(url: string) {
  if (isElectron) void native.shell.openExternal(url).catch((e) => notify(String(e), 'err'));
  else window.open(url, '_blank', 'noopener');
}

export default function IntegrationsPage() {
  const host = useRobot((s) => s.host);
  const { tabs, view } = useTabs();
  const [reach, setReach] = useState<Record<string, Reach>>({});
  const [checkedAt, setCheckedAt] = useState<number | null>(null);

  const check = useCallback(async () => {
    setReach(Object.fromEntries(APPS.map((a) => [a.id, 'checking' as Reach])));
    await Promise.all(
      APPS.map(async (a) => {
        const ok = await probe(a.url(host));
        setReach((r) => ({ ...r, [a.id]: ok ? 'up' : 'down' }));
      }),
    );
    setCheckedAt(Date.now());
  }, [host]);

  useEffect(() => {
    void check();
    const t = window.setInterval(() => document.visibilityState === 'visible' && void check(), 20_000);
    return () => clearInterval(t);
  }, [check]);

  const upCount = Object.values(reach).filter((r) => r === 'up').length;

  return (
    <div className="fade-in col" style={{ gap: 16, minHeight: 0 }}>
      <header className="page-header" style={{ marginBottom: 0 }}>
        <h1>Robot Web Apps</h1>
        <span className="page-sub">
          Pages served by the robot at <span className="mono">{host}</span>, and your desktop tools.
        </span>
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="View">
            <button role="tab" aria-selected={view === 'apps'} className={view === 'apps' ? 'active' : ''} onClick={() => useTabs.setState({ view: 'apps' })}>
              Apps
            </button>
            <button
              role="tab"
              aria-selected={view === 'tabs'}
              className={view === 'tabs' ? 'active' : ''}
              onClick={() => useTabs.setState({ view: 'tabs' })}
              disabled={!tabs.length}
            >
              Open tabs ({tabs.length})
            </button>
          </div>
          <button className="btn small" onClick={() => void check()} aria-label="Check which robot pages answer">
            ↻ Check again
          </button>
        </div>
      </header>
      {view === 'tabs' && tabs.length ? (
        <Viewer />
      ) : (
        <>
          <section aria-labelledby="robot-apps-title" className="col" style={{ gap: 10 }}>
            <div className="row">
              <h2 id="robot-apps-title">On the robot</h2>
              <span className="hint" role="status" aria-live="polite">
                {checkedAt ? `${upCount} of ${APPS.length} answer · checked ${new Date(checkedAt).toLocaleTimeString()}` : 'Checking…'}
              </span>
            </div>
            <div className="grid-3 stagger">
              {APPS.map((a) => (
                <AppCard key={a.id} app={a} url={a.url(host)} reach={reach[a.id] ?? 'checking'} />
              ))}
            </div>
          </section>
          <ToolsSection />
        </>
      )}
    </div>
  );
}

function AppCard({ app, url, reach }: { app: WebApp; url: string; reach: Reach }) {
  const canEmbed = isElectron && !app.noEmbed;
  return (
    <article className="panel wa-card" aria-labelledby={`app-${app.id}`}>
      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
        <h3 id={`app-${app.id}`} style={{ flex: 1, minWidth: 0 }}>
          {app.name}
        </h3>
        <span className={`badge ${reach === 'up' ? 'ok' : reach === 'down' ? 'err' : 'off'}`}>
          {reach === 'up' ? '✓ Answers' : reach === 'down' ? '✕ No answer' : '… Checking'}
        </span>
      </div>
      <div className="wa-url truncate" title={url}>
        {url}
      </div>
      <p className="wa-desc" style={{ margin: 0 }}>
        {app.desc}
      </p>
      <div className="cd-actions">
        {canEmbed && (
          <button className="btn primary small" onClick={() => openTab(url, app.name)} aria-label={`Open ${app.name} here`}>
            Open here
          </button>
        )}
        <button className="btn small" onClick={() => openExternal(url)} aria-label={`Open ${app.name} in the browser`}>
          ↗ Open in browser
        </button>
      </div>
    </article>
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
};

function Viewer() {
  const { tabs, active } = useTabs();
  const current = tabs.find((t) => t.id === active) ?? tabs[0];
  const views = useRef(new Map<number, WebviewEl>());
  const [state, setState] = useState<Record<number, { url: string; loading: boolean; error?: string; back: boolean; fwd: boolean }>>({});

  const bind = (id: number) => (el: HTMLElement | null) => {
    const wv = el as WebviewEl | null;
    if (!wv) {
      views.current.delete(id);
      return;
    }
    if (views.current.get(id) === wv) return;
    views.current.set(id, wv);
    const update = (patch: Partial<{ url: string; loading: boolean; error?: string }>) =>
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
  const wv = () => views.current.get(current.id);
  return (
    <section className="wa-viewer fill" aria-label="Embedded robot pages">
      <div className="wa-tabs" role="tablist" aria-label="Open pages">
        {tabs.map((t) => (
          <div key={t.id} className={`wa-tab ${t.id === current.id ? 'active' : ''}`}>
            <button role="tab" aria-selected={t.id === current.id} onClick={() => useTabs.setState({ active: t.id })} title={t.url}>
              {t.title}
            </button>
            <button className="wa-close" onClick={() => closeTab(t.id)} aria-label={`Close ${t.title}`} title="Close tab">
              ×
            </button>
          </div>
        ))}
      </div>
      <div className="wa-toolbar">
        <button className="btn icon small" onClick={() => wv()?.goBack()} disabled={!st?.back} aria-label="Back">
          ←
        </button>
        <button className="btn icon small" onClick={() => wv()?.goForward()} disabled={!st?.fwd} aria-label="Forward">
          →
        </button>
        <button className={`btn icon small ${st?.loading ? 'busy' : ''}`} onClick={() => wv()?.reload()} aria-label="Reload">
          ↻
        </button>
        <input className="input" readOnly value={st?.url || current.url} aria-label="Page address" />
        <button className="btn small" onClick={() => openExternal(st?.url || current.url)} aria-label="Open this page in the browser">
          ↗ Browser
        </button>
        <button className="btn small ghost" onClick={() => closeTab(current.id)} aria-label="Close this tab">
          Close
        </button>
      </div>
      {st?.error && (
        <div className="cd-callout err" role="alert" style={{ margin: 8 }}>
          <span className="cd-callout-icon" aria-hidden>
            ✕
          </span>
          <div className="cd-callout-body">
            <strong>The page did not load:</strong> {st.error}. Is the laptop on the robot Wi-Fi, and is this app running on the robot?
          </div>
        </div>
      )}
      <div className="wa-frame">
        {tabs.map((t) => (
          <webview key={t.id} ref={bind(t.id)} src={t.url} partition="persist:robot-web-apps" className={t.id === current.id ? '' : 'hidden'} />
        ))}
      </div>
    </section>
  );
}

function ToolsSection() {
  const [dir] = useProjectDir();
  const [tools, setTools] = useState<ToolsInfo | null>(null);
  const [remote, setRemote] = useState<string | null>(null);
  useEffect(() => {
    if (!isElectron) return;
    native.tools.detect().then(setTools, () => setTools(null));
  }, []);
  useEffect(() => {
    if (!isElectron || !dir) return setRemote(null);
    native.project.info(dir).then((i) => setRemote(i.git?.remote ?? null), () => setRemote(null));
  }, [dir]);
  const gh = githubPage(remote);
  const launch = async (what: 'studio' | 'code' | 'rev') => {
    try {
      if (what === 'rev') {
        const err = await native.shell.openPath(tools!.revHardwareClient!);
        if (err) throw new Error(err);
        notify('Starting REV Hardware Client…', 'ok');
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
    <section aria-labelledby="tools-title" className="col" style={{ gap: 10 }}>
      <h2 id="tools-title">Tools and docs</h2>
      <div className="grid-3 stagger">
        <article className="panel wa-card">
          <h3>Desktop tools</h3>
          <p className="wa-desc" style={{ margin: 0 }}>
            Open the current project{dir ? '' : ' (none chosen yet)'} in an editor, or start a REV tool.
          </p>
          {!isElectron && <span className="hint">Desktop app only.</span>}
          <div className="cd-actions">
            <button className="btn small" disabled={!isElectron || !dir || !tools?.androidStudio} title={noProject ?? tools?.androidStudio ?? 'Android Studio was not found'} onClick={() => void launch('studio')}>
              Android Studio
            </button>
            <button className="btn small" disabled={!isElectron || !dir || !tools?.vscode} title={noProject ?? tools?.vscode ?? 'VS Code was not found'} onClick={() => void launch('code')}>
              VS Code
            </button>
            <button className="btn small" disabled={!isElectron || !tools?.revHardwareClient} title={tools?.revHardwareClient ?? 'REV Hardware Client is not installed'} onClick={() => void launch('rev')}>
              REV Hardware Client
            </button>
          </div>
        </article>
        <article className="panel wa-card">
          <h3>Project on GitHub</h3>
          <div className="wa-url truncate" title={gh ?? remote ?? undefined}>
            {gh ?? remote ?? 'No GitHub remote'}
          </div>
          <p className="wa-desc" style={{ margin: 0 }}>
            Issues, pull requests, and the code history (needs internet).
          </p>
          <div className="cd-actions">
            <button className="btn small" disabled={!gh} onClick={() => gh && openExternal(gh)}>
              ↗ Open GitHub page
            </button>
          </div>
        </article>
        <article className="panel wa-card">
          <h3>Documentation</h3>
          <ul className="col" style={{ gap: 6, margin: 0, padding: 0, listStyle: 'none' }}>
            {DOC_LINKS.map((d) => (
              <li key={d.url}>
                <a
                  href={d.url}
                  onClick={(e) => {
                    e.preventDefault();
                    openExternal(d.url);
                  }}
                >
                  <strong>{d.name}</strong>
                </a>
                <span className="hint"> · {d.desc}</span>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </section>
  );
}
