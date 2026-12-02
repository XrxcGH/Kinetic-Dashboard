// Code & Deploy: choose the project, get code (GitHub, a folder, or the robot itself), build with the project's own
// Gradle wrapper, deploy over Wi-Fi or USB with adb, and commit tuned values.  Android Studio stays compatible:
// same wrapper, same project files.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AdbDevice, GitBranch, ProjectInfo, ToolsInfo } from '@shared/ipc';
import type { BuildInfo } from '@shared/protocol';
import { isElectron, native } from '../lib/ipc';
import { useAppSetting, useProjectDir } from '../lib/appSettings';
import { askConfirm } from '../components/Modal';
import { notify, notifyError } from '../components/toast';
import { Switch } from '../components/Switch';
import { useRobot } from '../robot/store';
import { buildAndDeploy, runJob, useCode } from './code/codeStore';
import { Console, StepList } from './code/Console';
import { compareRobotCode, dirName, formatSize, formatWhen, githubPage, joinPath, repoFolderName } from './code/logic';
import { APK_REL, DEFAULT_COMMIT_MESSAGE, DEFAULT_TASK, LIB_GRADLE, LIB_JAVA_PATH, PRODUCT, WIFI_ADB } from '@shared/names';
import { Icon, type IconName } from '../components/icons';
import { Callout, CardHead, EmptyState, PathText } from '../components/pageKit';
import { openDoc, SETUP_DOC } from '../components/notConnected';
import { navigate } from '../lib/nav';
import './code/code.css';
import { rovingKeyDown } from '../components/pickers';

interface Ctx {
  dir: string;
  setDir(dir: string): void;
  info: ProjectInfo | null;
  infoError: string | null;
  tools: ToolsInfo | null;
  online: boolean | null;
  reload(): void;
  reloadTools(): void;
}

function errMsg(e: unknown) {
  return e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e);
}

/** Button that shows a spinner while its async action runs. */
function AsyncButton({
  onClick,
  children,
  className = 'btn',
  disabled,
  title,
  ariaLabel,
}: {
  onClick(): Promise<unknown> | void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={`${className} ${busy ? 'busy' : ''}`}
      disabled={disabled || busy}
      aria-busy={busy}
      title={title}
      aria-label={ariaLabel}
      onClick={async () => {
        setBusy(true);
        try {
          await onClick();
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </button>
  );
}

// =====================================================================================================
export default function CodePage() {
  if (!isElectron) {
    return (
      <div className="fade-in">
        <header className="page-header">
          <h1>Code &amp; Deploy</h1>
          <span className="page-sub">Get code, build, and deploy</span>
        </header>
        <div className="panel">
          <EmptyState icon="desktop" title="Desktop app only">
            Building and deploying run Gradle, git, and adb on this computer, so they need the {PRODUCT} desktop app. Open {PRODUCT} from the
            Start menu, or run <code className="chip">npm run dev</code>.
          </EmptyState>
        </div>
      </div>
    );
  }
  return <CodePageDesktop />;
}

function CodePageDesktop() {
  const [dir, setDirSetting] = useProjectDir();
  const [recent, setRecent] = useAppSetting<string[]>('recentProjects', []);
  const version = useCode((s) => s.version);
  const [tools, setTools] = useState<ToolsInfo | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [info, setInfo] = useState<ProjectInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const setDir = useCallback(
    (d: string) => {
      setDirSetting(d);
      setRecent([d, ...recent.filter((r) => r !== d)].slice(0, 8));
    },
    [recent, setDirSetting, setRecent],
  );

  const reloadTools = useCallback(() => {
    native.tools.detect().then(setTools, (e) => notifyError('Finding tools failed', e));
  }, []);
  useEffect(() => {
    reloadTools();
    const check = () => native.app.checkInternet().then(setOnline, () => setOnline(false));
    check();
    const t = window.setInterval(check, 30_000);
    return () => clearInterval(t);
  }, [reloadTools]);

  useEffect(() => {
    let alive = true;
    if (!dir) {
      setInfo(null);
      setInfoError(null);
      return;
    }
    native.project.info(dir).then(
      (i) => alive && (setInfo(i), setInfoError(null)),
      (e) => alive && (setInfo(null), setInfoError(errMsg(e))),
    );
    return () => {
      alive = false;
    };
  }, [dir, version, tick]);

  const ctx: Ctx = { dir, setDir, info, infoError, tools, online, reload: () => setTick((t) => t + 1), reloadTools };

  return (
    <div className="fade-in">
      <header className="page-header">
        <h1>Code &amp; Deploy</h1>
        <span className="page-sub">Get code, build, and deploy over Wi-Fi or USB, without Android Studio.</span>
        <div className="toolbar">
          <span
            className={`badge ${online ? 'ok' : online === false ? 'warn' : 'off'}`}
            role="status"
            aria-live="polite"
            title={
              online === false
                ? 'GitHub and first-time Gradle downloads need internet. On the robot Wi-Fi, builds run offline.'
                : 'GitHub and Gradle downloads need internet'
            }
          >
            {online ? '✓ Internet' : online === false ? '! No internet (robot Wi-Fi?)' : '… Checking internet'}
          </span>
          <button
            className="btn"
            title="Check the project, the tools, and the internet again"
            onClick={() => {
              ctx.reload();
              reloadTools();
              native.app.checkInternet().then(setOnline);
            }}
            aria-label="Refresh project, tools, and internet status"
          >
            <Icon name="refresh" /> Refresh
          </button>
        </div>
      </header>
      <div className="cd-grid stagger">
        <ProjectCard ctx={ctx} recent={recent} />
        <GetCodeCard ctx={ctx} />
        <BuildCard ctx={ctx} />
        <DeployCard ctx={ctx} />
        <CommitCard ctx={ctx} />
      </div>
    </div>
  );
}

// ===================================================================================================== Project
function ProjectCard({ ctx, recent }: { ctx: Ctx; recent: string[] }) {
  const { dir, info, tools } = ctx;
  const git = info?.git;
  const choose = async () => {
    const d = await native.dialog.openFolder('Choose your FTC project folder (the one with TeamCode)', dir || undefined);
    if (d) ctx.setDir(d);
  };
  const open = async (what: 'studio' | 'code') => {
    const r = what === 'studio' ? await native.tools.openInAndroidStudio(dir) : await native.tools.openInVSCode(dir);
    if (r.ok) notify(what === 'studio' ? 'Opening Android Studio…' : 'Opening VS Code…', 'ok');
    else notify(r.stderr || `Could not start ${what === 'studio' ? 'Android Studio' : 'VS Code'}.`, 'err');
  };
  const install = async () => {
    const ok = await askConfirm({
      title: `Install ${PRODUCT} into this project?`,
      message: (
        <div className="col" style={{ gap: 8 }}>
          <span>This changes three things in the project (commit them like any code change):</span>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>
              Copies the robot library to <code className="chip">{LIB_JAVA_PATH}</code>.
            </li>
            <li>
              Copies <code className="chip">{LIB_GRADLE}</code> to <code className="chip">TeamCode/</code> (it stamps build info and a source snapshot into the
              APK).
            </li>
            <li>
              Adds one line, <code className="chip">apply from: '{LIB_GRADLE}'</code>, to <code className="chip">TeamCode/build.gradle</code>.
            </li>
          </ol>
          <span className="hint">Android Studio keeps working with the project as before.</span>
        </div>
      ),
      okLabel: `Install ${PRODUCT}`,
    });
    if (!ok) return;
    const r = await native.project.installKinetic(dir);
    if (r.ok) notify(r.stdout, 'ok', { title: `${PRODUCT} installed` });
    else notify(`${r.stderr}\n${r.stdout}`.trim(), 'err', { title: 'Install failed' });
    ctx.reload();
  };

  return (
    <section className="panel pg-card cd-card" aria-labelledby="proj-title">
      <CardHead icon="folder" title="Project" id="proj-title" sub="The FTC project folder on this laptop">
        {info && (
          <span className={`badge ${info.isFtcProject ? 'ok' : 'err'}`}>{info.isFtcProject ? '✓ FTC project' : '✕ Not an FTC project'}</span>
        )}
      </CardHead>
      <div className="cd-path" aria-label="Project folder">
        <Icon name="folder" />
        <PathText path={dir} placeholder="No project folder chosen yet" />
        {dir && (
          <button className="btn ghost small" onClick={() => void native.shell.openPath(dir)} title="Show this folder in the file manager">
            Show folder
          </button>
        )}
      </div>
      {!dir && <span className="hint">Choose the folder that holds TeamCode and FtcRobotController, or clone one from GitHub in the next card.</span>}
      <div className="cd-actions">
        <button className={`btn ${dir ? '' : 'primary'}`} onClick={choose}>
          <Icon name="folder" /> {dir ? 'Choose another folder…' : 'Choose folder…'}
        </button>
        {recent.filter((r) => r !== dir).length > 0 && (
          <select
            className="select"
            aria-label="Open a recent project"
            value=""
            onChange={(e) => e.target.value && ctx.setDir(e.target.value)}
            title="Switch to a project you opened before"
            style={{ flex: '1 1 160px', minWidth: 0 }}
          >
            <option value="">Recent projects…</option>
            {recent
              .filter((r) => r !== dir)
              .map((r) => (
                <option key={r} value={r} title={r}>
                  {r}
                </option>
              ))}
          </select>
        )}
      </div>
      {ctx.infoError && <Callout kind="err">{ctx.infoError}</Callout>}
      {info && (
        <dl className="cd-kv">
          {!info.isFtcProject && (
            <>
              <dt>FTC project</dt>
              <dd>✕ No: an Android Studio FTC project has gradlew, TeamCode, and FtcRobotController. Choose the folder that contains them.</dd>
            </>
          )}
          {git ? (
            <>
              <dt>Branch</dt>
              <dd>
                <strong className="mono">{git.branch}</strong>
              </dd>
              <dt>Changes</dt>
              <dd>
                {git.dirty ? (
                  <span className="badge warn">● {git.changedFiles.length} uncommitted file{git.changedFiles.length === 1 ? '' : 's'}</span>
                ) : (
                  <span className="badge ok">✓ Nothing uncommitted</span>
                )}
              </dd>
              <dt>Last commit</dt>
              <dd>
                {git.lastCommit ? (
                  <>
                    <code className="chip">{git.lastCommit.hash.slice(0, 7)}</code> {git.lastCommit.subject}
                    <div className="hint">
                      {formatWhen(git.lastCommit.date)} by {git.lastCommit.author}
                    </div>
                  </>
                ) : (
                  'No commits yet'
                )}
              </dd>
              {git.remote && (
                <>
                  <dt>Sync</dt>
                  <dd>
                    {git.ahead || git.behind ? (
                      <span className="badge warn">
                        {git.ahead ? `↑ ${git.ahead} to push` : ''}
                        {git.ahead && git.behind ? ', ' : ''}
                        {git.behind ? `↓ ${git.behind} to pull` : ''}
                      </span>
                    ) : (
                      <span className="badge ok">✓ Up to date with the last fetch</span>
                    )}
                  </dd>
                </>
              )}
            </>
          ) : (
            <>
              <dt>Git</dt>
              <dd>Not a git repository (no history, no branches).</dd>
            </>
          )}
          <dt>{PRODUCT} library</dt>
          <dd>
            {info.hasKinetic ? (
              <span className="badge ok">✓ Installed{info.hasKineticGradle ? '' : ` (${LIB_GRADLE} not applied)`}</span>
            ) : (
              <span className="badge off">✕ Not installed</span>
            )}
          </dd>
        </dl>
      )}
      {dir && (
        <div className="cd-actions">
          <button
            className="btn"
            onClick={() => void open('studio')}
            disabled={!tools?.androidStudio}
            title={tools?.androidStudio ?? 'Android Studio was not found'}
          >
            <Icon name="external" /> Open in Android Studio
          </button>
          <button className="btn" onClick={() => void open('code')} disabled={!tools?.vscode} title={tools?.vscode ?? 'VS Code was not found'}>
            <Icon name="code" /> Open in VS Code
          </button>
        </div>
      )}
      {info?.isFtcProject && !info.hasKinetic && (
        <Callout kind="info">
          <strong>Live telemetry, tuning, and “what code is on the robot?” need the {PRODUCT} robot library</strong> in this project.
          <div className="cd-actions" style={{ marginTop: 10 }}>
            <AsyncButton className="btn primary" onClick={install}>
              <Icon name="download" /> Install {PRODUCT} into this project
            </AsyncButton>
          </div>
        </Callout>
      )}
      {(!dir || (info && !info.isFtcProject)) && <OnRobotCodeNote />}
    </section>
  );
}

/**
 * For teams whose code is not an Android Studio project: Blocks and OnBot Java are edited and built on the Control
 * Hub itself, so this page (and Kinetic's live data, which needs the robot library) does not apply to them.
 */
function OnRobotCodeNote() {
  return (
    <Callout kind="info" icon="robot">
      <strong>Using Blocks or OnBot Java?</strong> That code is edited and built on the Control Hub: open the Robot Controller console on the Robot
      Web Apps page (port 8080). Build, Deploy, and Write to code here need an Android Studio project, and so do {PRODUCT}’s live pages, because
      they need the {PRODUCT} robot library in the code.
      <div className="cd-actions" style={{ marginTop: 10 }}>
        <button className="btn small" onClick={() => navigate('integrations')}>
          <Icon name="external" size={14} /> Robot Web Apps
        </button>
        <button className="btn small ghost" onClick={() => void openDoc(SETUP_DOC)}>
          <Icon name="book" size={14} /> Put {PRODUCT} in your robot code
        </button>
      </div>
    </Callout>
  );
}

// ===================================================================================================== Get code
function GetCodeCard({ ctx }: { ctx: Ctx }) {
  // No saved choice yet: GitHub when the project (or this laptop) uses git with a remote, else Local folder, so a team
  // without git or GitHub does not start on a tab that cannot work for them.
  const [saved, setTab] = useAppSetting<'github' | 'local' | 'robot' | ''>('codeSourceTab', '');
  const autoTab = ctx.info ? (ctx.info.git?.remote ? 'github' : 'local') : ctx.tools && !ctx.tools.git ? 'local' : 'github';
  const tab = saved || autoTab;
  const tabs: [typeof tab, string, IconName][] = [
    ['github', 'GitHub', 'cloud'],
    ['local', 'Local folder', 'folder'],
    ['robot', 'From the robot', 'robot'],
  ];
  return (
    <section className="panel pg-card cd-card" aria-labelledby="get-title">
      <CardHead icon="download" title="Get code" id="get-title" sub="From GitHub, a folder on this laptop, or the robot itself" />
      <div
        className="tabs"
        role="tablist"
        aria-label="Where the code comes from"
        onKeyDown={(e) => rovingKeyDown(e, tabs.map(([id]) => id), tab, setTab, undefined, 'tab')}
      >
        {tabs.map(([id, label, icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            aria-controls="get-tabpanel"
            tabIndex={tab === id ? 0 : -1}
            className={`tab ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
            id={`get-tab-${id}`}
          >
            <Icon name={icon} size={15} /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="get-tabpanel" aria-labelledby={`get-tab-${tab}`} className="cd-tab-body fade-in" key={tab}>
        {tab === 'github' && <GitHubTab ctx={ctx} />}
        {tab === 'local' && <LocalTab ctx={ctx} />}
        {tab === 'robot' && <RobotTab ctx={ctx} />}
      </div>
    </section>
  );
}

function GitHubTab({ ctx }: { ctx: Ctx }) {
  const { dir, info, online } = ctx;
  const git = info?.git;
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [target, setTarget] = useState('');
  const [url, setUrl] = useState('');
  const [cloneBranch, setCloneBranch] = useState('');
  const version = useCode((s) => s.version);

  useEffect(() => {
    if (!dir || !git) return setBranches([]);
    native.git.branches(dir).then(setBranches, () => setBranches([]));
  }, [dir, git?.branch, version]);
  useEffect(() => setTarget(git?.branch ?? ''), [git?.branch]);

  const offlineHint = 'No internet: the laptop is probably on the robot Wi-Fi. Join a network with internet to use GitHub.';
  const run = async (what: 'fetch' | 'pull') => {
    const r = what === 'fetch' ? await native.git.fetch(dir) : await native.git.pull(dir);
    if (r.ok) notify(`${what === 'fetch' ? 'Fetched' : 'Pulled'}: ${(r.stdout + r.stderr).trim().split('\n').pop() || 'done'}`, 'ok');
    else notify((r.stderr || r.stdout).trim(), 'err', { title: `git ${what} failed` });
    ctx.reload();
  };
  const checkout = async () => {
    if (!target || target === git?.branch) return;
    if (git?.dirty) {
      const ok = await askConfirm({
        title: `Switch to ${target}?`,
        message: `You have ${git.changedFiles.length} uncommitted file(s). Git keeps them if it can, or refuses to switch. Commit them first (Commit card) to be safe.`,
        okLabel: 'Switch anyway',
        danger: true,
      });
      if (!ok) return;
    }
    const r = await native.git.checkout(dir, target);
    if (r.ok) notify(`Switched to ${target}.`, 'ok');
    else notify((r.stderr || r.stdout).trim(), 'err', { title: 'Could not switch branch' });
    ctx.reload();
  };
  const clone = async () => {
    const parent = await native.dialog.openFolder('Choose the folder to clone into (a new subfolder is created)', dir ? dirName(dir) : undefined);
    if (!parent) return;
    const target = joinPath(parent, repoFolderName(url));
    const exit = await runJob('Clone', () => native.git.clone(url.trim(), parent, cloneBranch.trim() || undefined));
    if (exit.ok) {
      notify(`Cloned into ${target}`, 'ok', { action: { label: 'Open as project', onClick: () => ctx.setDir(target) } });
      ctx.setDir(target);
    }
  };
  const local = branches.filter((b) => !b.remote);
  const remote = branches.filter((b) => b.remote && !local.some((l) => b.name.endsWith('/' + l.name)));
  const page = githubPage(git?.remote);
  const noGit = !!ctx.tools && !ctx.tools.git;

  if (noGit) {
    return (
      <EmptyState icon="branch" title="Git isn't installed on this laptop" compact>
        GitHub needs Git. Install Git for Windows and press Refresh, or copy the project onto this laptop (a USB stick, or Download ZIP on GitHub)
        and open it from Local folder. Building and deploying work without Git.
      </EmptyState>
    );
  }

  return (
    <>
      {dir && git ? (
        <>
          <div className="cd-field">
            <span className="cd-field-label">Remote</span>
            <div className="cd-path">
              <Icon name="cloud" />
              <span className="truncate" title={git.remote ?? undefined}>
                {git.remote ?? <span className="pg-path-none">No remote (origin) configured</span>}
              </span>
              {page && (
                <button className="btn ghost small" onClick={() => void native.shell.openExternal(page)} aria-label="Open the GitHub page" title={page}>
                  <Icon name="external" size={14} /> GitHub
                </button>
              )}
            </div>
          </div>
          <div className="cd-actions">
            <AsyncButton onClick={() => run('fetch')} disabled={!online || !git.remote} title={!online ? offlineHint : 'Download new commits and branches (changes nothing in your files)'}>
              <Icon name="refresh" /> Fetch
            </AsyncButton>
            <AsyncButton onClick={() => run('pull')} disabled={!online || !git.remote} title={!online ? offlineHint : 'Fetch and fast-forward the current branch'}>
              <Icon name="download" /> Pull
            </AsyncButton>
          </div>
          {online === false && <Callout kind="warn">{offlineHint}</Callout>}
          <div className="cd-field">
            <label htmlFor="branch-select">Branch</label>
            <div className="cd-inline">
              <select id="branch-select" className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
                <optgroup label="On this computer">
                  {local.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                      {b.current ? ' (current)' : ''}
                    </option>
                  ))}
                </optgroup>
                {remote.length > 0 && (
                  <optgroup label="On GitHub (from the last fetch)">
                    {remote.map((b) => (
                      <option key={b.name} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <AsyncButton className="btn primary" onClick={checkout} disabled={!target || target === git.branch} title="Check out the chosen branch">
                <Icon name="branch" /> Switch branch
              </AsyncButton>
            </div>
            {git.dirty && target !== git.branch && (
              <span className="hint text-warn">! {git.changedFiles.length} uncommitted file(s): commit them before switching.</span>
            )}
          </div>
        </>
      ) : (
        <Callout>
          {dir
            ? 'This folder is not a git repository, so there is nothing to fetch or pull. You can still clone a repository below.'
            : 'Choose a project folder, or clone one from GitHub below.'}
        </Callout>
      )}
      <div className="cd-field">
        <label htmlFor="clone-url">Clone a repository</label>
        <div className="cd-inline">
          <input
            id="clone-url"
            className="input mono"
            placeholder="https://github.com/team/FtcRobotController.git"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <input
            className="input mono"
            style={{ flex: '0 1 150px' }}
            placeholder="branch (optional)"
            aria-label="Branch to clone (optional)"
            value={cloneBranch}
            onChange={(e) => setCloneBranch(e.target.value)}
          />
          <AsyncButton className="btn" onClick={clone} disabled={!online || !/^(https?:\/\/|git@)\S+$/.test(url.trim())} title={!online ? offlineHint : undefined}>
            <Icon name="download" /> Clone into…
          </AsyncButton>
        </div>
        <span className="hint">Paste the repository address from GitHub (Code, then HTTPS). A new subfolder is created for it.</span>
      </div>
    </>
  );
}

function LocalTab({ ctx }: { ctx: Ctx }) {
  const [recent] = useAppSetting<string[]>('recentProjects', []);
  const choose = async () => {
    const d = await native.dialog.openFolder('Choose an FTC project folder (the one with TeamCode)', ctx.dir || undefined);
    if (d) ctx.setDir(d);
  };
  return (
    <>
      <p>
        Use any FTC project on this computer: a USB stick copy, a teammate’s folder, or code you downloaded from the robot. {PRODUCT} builds it
        with the project’s own Gradle wrapper, like Android Studio.
      </p>
      <div className="cd-actions">
        <button className="btn primary" onClick={choose}>
          <Icon name="folder" /> Choose folder…
        </button>
      </div>
      {recent.length > 0 && (
        <div className="cd-field">
          <span className="cd-field-label">Recent projects</span>
          <ul className="cd-file-list" aria-label="Recent projects">
            {recent.map((r) => (
              <li key={r}>
                <Icon name="folder" size={15} />
                <PathText path={r} />
                {r === ctx.dir ? (
                  <span className="badge ok">✓ Open</span>
                ) : (
                  <button className="btn small" onClick={() => ctx.setDir(r)} aria-label={`Open ${r}`}>
                    Open
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function RobotTab({ ctx }: { ctx: Ctx }) {
  const status = useRobot((s) => s.status);
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const source = useRobot((s) => s.source);
  const noLibrary = useRobot((s) => s.noLibrary);
  const build = useRobot((s) => s.hello?.build ?? null) as BuildInfo | null;
  const [downloadDir, setDownloadDir] = useAppSetting<string>('robotDownloadDir', '');
  const [result, setResult] = useState<{ dir: string; buildable: boolean } | null>(null);
  const head = ctx.info?.git?.lastCommit?.hash ?? null;
  const cmp = compareRobotCode(build, head, ctx.info?.git?.dirty);
  // Without a build report the robot has no source snapshot either (both come from kinetic.gradle); a replay has none.
  const canDownload = status === 'connected' && !!build && source !== 'replay';

  const download = async () => {
    const dest = await native.dialog.openFolder('Where to save the robot code (a new folder is created inside)', downloadDir || (ctx.dir ? dirName(ctx.dir) : undefined));
    if (!dest) return;
    setDownloadDir(dest);
    try {
      if (ctx.info?.isFtcProject) {
        const r = await native.robot.downloadSourceAsProject(host, port, dest, ctx.dir);
        setResult({ dir: r.dir, buildable: r.buildable });
      } else {
        const r = await native.robot.downloadSource(host, port, dest);
        const info = await native.project.info(r.dir).catch(() => null);
        setResult({ dir: r.dir, buildable: !!info?.isFtcProject });
      }
      notify('Robot code downloaded.', 'ok');
    } catch (e) {
      notify(errMsg(e), 'err', { title: 'Download failed' });
    }
  };

  return (
    <>
      <div className="cd-actions">
        <span className={`badge ${status === 'connected' ? 'ok' : status === 'connecting' ? 'warn' : 'off'}`}>
          {status === 'connected' ? `✓ Connected to ${host}` : status === 'connecting' ? `… Connecting to ${host}` : `✕ Not connected (${host})`}
        </span>
      </div>
      {status === 'connected' ? (
        <>
          <Callout kind={cmp.kind === 'same' ? 'ok' : cmp.kind === 'different' || cmp.kind === 'same-dirty' ? 'warn' : 'info'}>
            <strong>{cmp.text}</strong>
          </Callout>
          {build && (
            <dl className="cd-kv">
              <dt>Commit</dt>
              <dd>
                <code className="chip">{build.commit?.slice(0, 7) ?? 'unknown'}</code> {build.message ?? ''}
              </dd>
              <dt>Branch</dt>
              <dd className="mono">{build.branch ?? 'unknown'}</dd>
              <dt>Built</dt>
              <dd>
                {build.time ? formatWhen(build.time) : 'unknown'}
                {build.user ? ` by ${build.user}` : ''}
                {build.host ? ` on ${build.host}` : ''}
              </dd>
              <dt>Uncommitted changes</dt>
              <dd>{build.dirty ? <span className="badge warn">! Yes</span> : <span className="badge ok">✓ No</span>}</dd>
            </dl>
          )}
        </>
      ) : (
        <Callout kind={noLibrary ? 'warn' : 'info'}>
          {noLibrary
            ? `The robot app answers, but its code has no ${PRODUCT} robot library, so it cannot report which code it runs. Install ${PRODUCT} into the project (Project card), then build and deploy.`
            : 'Join the robot Wi-Fi and connect (top bar) to see which code the robot runs.'}
        </Callout>
      )}
      <div className="cd-actions">
        <AsyncButton
          className="btn primary"
          onClick={download}
          disabled={!canDownload}
          title={
            status !== 'connected'
              ? `Connect to the robot first (its code needs the ${PRODUCT} robot library)`
              : !build
                ? `The robot keeps no copy of its code: apply ${LIB_GRADLE} in TeamCode/build.gradle, then build and deploy once`
                : `Downloads http://${host}:${port}/api/source.zip`
          }
        >
          <Icon name="download" /> Download the robot’s code…
        </AsyncButton>
        <span className="hint">
          {status !== 'connected'
            ? `Needs a connection to the robot, and the ${PRODUCT} robot library and ${LIB_GRADLE} in its code.`
            : build
              ? 'The robot keeps a copy of the source it was built from.'
              : `This robot keeps no copy of its code. Apply ${LIB_GRADLE} in TeamCode/build.gradle (Install ${PRODUCT} does it), then build and deploy once.`}
        </span>
      </div>
      {result && (
        <Callout kind="ok">
          <div className="col" style={{ gap: 6 }}>
            <span className="pg-inline" style={{ maxWidth: '100%' }}>
              <span style={{ flex: 'none' }}>Saved to</span> <PathText path={result.dir} />
            </span>
            {!result.buildable && <span className="hint">It holds only the TeamCode sources (no Gradle files), so it cannot be built on its own.</span>}
            <div className="cd-actions">
              {result.buildable && (
                <button className="btn primary small" onClick={() => ctx.setDir(result.dir)}>
                  Open as project
                </button>
              )}
              <button className="btn small" onClick={() => void native.shell.openPath(result.dir)}>
                Show folder
              </button>
              <button className="btn small" onClick={() => void native.tools.openInVSCode(result.dir)} disabled={!ctx.tools?.vscode}>
                Open in VS Code
              </button>
            </div>
          </div>
        </Callout>
      )}
    </>
  );
}

// ===================================================================================================== Build
function useApkInfo(dir: string) {
  const version = useCode((s) => s.version);
  const [apk, setApk] = useState<{ path: string; size: number; modified: number } | null>(null);
  useEffect(() => {
    let alive = true;
    if (!dir) return setApk(null);
    (async () => {
      const p = await native.build.apkPath(dir);
      const st = p ? await native.fs.stat(p) : null;
      if (alive) setApk(p && st ? { path: p, size: st.size, modified: st.modified } : null);
    })().catch(() => alive && setApk(null));
    return () => {
      alive = false;
    };
  }, [dir, version]);
  return apk;
}

function useBuildOptions(ctx: Ctx) {
  const [jdkSetting, setJdk] = useAppSetting<string>('buildJdk', '');
  const offlineOverride = useCode((s) => s.offlineOverride);
  const setOfflineOverride = (v: boolean | null) => useCode.setState({ offlineOverride: v });
  const jdks = ctx.tools?.jdks ?? [];
  const jdk = jdks.some((j) => j.path === jdkSetting) ? jdkSetting : (ctx.tools?.recommendedJdk ?? '');
  const offline = offlineOverride ?? ctx.online === false;
  return { jdk, setJdk, offline, offlineAuto: offlineOverride == null && ctx.online === false, setOffline: setOfflineOverride };
}

function BuildCard({ ctx }: { ctx: Ctx }) {
  const opts = useBuildOptions(ctx);
  const status = useCode((s) => s.status);
  const pipeline = useCode((s) => s.pipelineRunning);
  const apk = useApkInfo(ctx.dir);
  const jdks = ctx.tools?.jdks ?? [];
  const running = status === 'running' || pipeline;
  const canBuild = !!ctx.dir && !!ctx.info?.isFtcProject && !!opts.jdk && !running;

  const build = () => runJob('Build', () => native.build.start({ dir: ctx.dir, jdk: opts.jdk || undefined, offline: opts.offline }));
  const chosenJdk = jdks.find((j) => j.path === opts.jdk);
  const whyNot = !ctx.dir
    ? 'Choose a project folder first (Project card)'
    : !ctx.info?.isFtcProject
      ? 'Choose an FTC project first (Project card)'
      : !opts.jdk
        ? 'Install JDK 17 first, then press Refresh'
        : undefined;

  return (
    <section className="panel pg-card cd-card span-all" aria-labelledby="build-title">
      <CardHead
        icon="box"
        title="Build"
        id="build-title"
        sub={
          <>
            Runs <span className="mono">{DEFAULT_TASK}</span> with the project’s own Gradle wrapper, like Android Studio
          </>
        }
      />
      <div className="cd-options">
        <div className="cd-field" style={{ flex: '1 1 320px' }}>
          <label htmlFor="jdk-select">Java (JDK)</label>
          <select
            id="jdk-select"
            className="select"
            value={opts.jdk}
            onChange={(e) => opts.setJdk(e.target.value)}
            disabled={running || jdks.length === 0}
            title={chosenJdk?.path ?? 'The Java Development Kit that runs Gradle. FTC projects build with JDK 17.'}
          >
            {jdks.length === 0 && <option value="">No JDK found: install JDK 17 (Eclipse Temurin)</option>}
            {jdks.map((j) => (
              <option key={j.path} value={j.path} title={j.path}>
                Java {j.version} · {j.source}
                {j.path === ctx.tools?.recommendedJdk ? ' · recommended' : ''}
              </option>
            ))}
          </select>
          <span className="cd-field-note">
            {chosenJdk ? (
              <>
                {chosenJdk.path === ctx.tools?.recommendedJdk && <span className="badge ok">✓ Recommended</span>}
                <PathText path={chosenJdk.path} />
              </>
            ) : ctx.tools ? (
              'FTC projects build with JDK 17. Install Eclipse Temurin 17, then press Refresh.'
            ) : (
              'Looking for installed JDKs…'
            )}
          </span>
        </div>
        <div className="cd-field" style={{ flex: '0 1 auto' }}>
          <span className="cd-field-label" id="offline-label">
            Offline build
          </span>
          <Switch
            checked={opts.offline}
            onChange={(v) => opts.setOffline(v)}
            disabled={running}
            label={opts.offlineAuto ? 'On (no internet)' : opts.offline ? 'On' : 'Off'}
            title="Gradle --offline: use only downloaded dependencies (needed on the robot Wi-Fi)"
          />
          <span className="cd-field-note">Needed on the robot Wi-Fi.</span>
        </div>
        <span className="spacer" />
        {running && status === 'running' ? null : (
          <button className="btn go cd-big-btn" onClick={() => void build()} disabled={!canBuild} title={whyNot ?? 'Build the APK without installing it'}>
            <Icon name="play" /> Build
          </button>
        )}
      </div>
      {opts.jdk && /Android Studio/.test(chosenJdk?.source ?? '') && (
        <Callout kind="warn">Android Studio’s bundled Java fails on some computers. If the build fails early, pick an Eclipse Adoptium or Microsoft JDK 17.</Callout>
      )}
      <Console />
      {apk && (
        <div className="cd-artifact fade-in">
          <span className="badge info">APK</span>
          <span className="mono truncate" title={apk.path}>
            {APK_REL}
          </span>
          <strong className="mono">{formatSize(apk.size)}</strong>
          <span className="hint">built {formatWhen(apk.modified)}</span>
          <button className="btn small" onClick={() => void native.shell.showItemInFolder(apk.path)} title={apk.path}>
            <Icon name="folder" size={14} /> Show in folder
          </button>
        </div>
      )}
    </section>
  );
}

// ===================================================================================================== Deploy
function DeployCard({ ctx }: { ctx: Ctx }) {
  const [kind, setKind] = useAppSetting<'wifi' | 'usb'>('deployTarget', 'wifi');
  const [address, setAddress] = useAppSetting<string>('deployWifiAddress', WIFI_ADB);
  const [restart, setRestart] = useAppSetting<boolean>('restartAfterInstall', true);
  const [devices, setDevices] = useState<AdbDevice[] | null>(null);
  const [devError, setDevError] = useState<string | null>(null);
  const [serial, setSerial] = useState('');
  const status = useCode((s) => s.status);
  const pipeline = useCode((s) => s.pipelineRunning);
  const busy = status === 'running' || pipeline;
  const o = useBuildOptions(ctx);

  const refresh = useCallback(async () => {
    try {
      const d = await native.adb.devices();
      setDevices(d);
      setDevError(null);
      setSerial((cur) => (d.some((x) => x.serial === cur) ? cur : (d.find((x) => x.transport === 'usb' && x.state === 'device')?.serial ?? '')));
    } catch (e) {
      setDevices([]);
      setDevError(errMsg(e));
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const usb = (devices ?? []).filter((d) => d.transport === 'usb');
  const wifiConnected = (devices ?? []).some((d) => d.transport === 'wifi' && d.state === 'device' && d.serial === (address.includes(':') ? address : `${address}:5555`));
  const target = kind === 'wifi' ? ({ kind: 'wifi', address } as const) : ({ kind: 'usb', serial } as const);
  const targetOk = kind === 'wifi' ? !!address.trim() : !!serial;
  const canDeploy = !!ctx.info?.isFtcProject && targetOk && !busy;

  const connect = async () => {
    const r = await native.adb.connect(address);
    if (r.ok) notify((r.stdout || 'Connected.').trim(), 'ok');
    else notify(`${(r.stdout + r.stderr).trim()}\nIs the laptop on the robot Wi-Fi?`, 'err', { title: 'adb connect failed' });
    void refresh();
  };
  const deploy = async (build: boolean, apkPath?: string) => {
    try {
      const ok = await buildAndDeploy({
        dir: ctx.dir,
        jdk: o.jdk || undefined,
        offline: o.offline,
        target,
        restart,
        build,
        apk: apkPath,
        hasLib: !!ctx.info?.hasKinetic,
        hasKineticGradle: !!ctx.info?.hasKineticGradle,
        hasGit: !!ctx.info?.git,
      });
      notify(ok ? 'Deployed to the robot.' : 'Deploy stopped: see the step list.', ok ? 'ok' : 'err');
    } catch (e) {
      notifyError('Could not deploy to the robot', e);
    }
    void refresh();
  };
  const installOther = async () => {
    const p = await native.dialog.openFile('Choose an APK to install', [{ name: 'Android app', extensions: ['apk'] }]);
    if (p) await deploy(false, p);
  };

  return (
    <section className="panel pg-card cd-card" aria-labelledby="deploy-title">
      <CardHead icon="rocket" title="Deploy" id="deploy-title" sub="Install the app on the Control Hub over Wi-Fi or a USB cable">
        {kind === 'wifi' ? (
          <span className={`badge ${wifiConnected ? 'ok' : 'off'}`}>{wifiConnected ? '✓ adb connected' : '○ adb not connected'}</span>
        ) : (
          <span className={`badge ${serial ? 'ok' : 'off'}`}>{serial ? '✓ USB device ready' : '○ No USB device'}</span>
        )}
      </CardHead>
      <div className="cd-field">
        <span className="cd-field-label" id="target-label">
          How is the robot connected?
        </span>
        <div className="cd-choices" role="radiogroup" aria-labelledby="target-label">
          {(
            [
              ['wifi', 'Wi-Fi', 'This laptop is on the robot Wi-Fi', 'wifi'],
              ['usb', 'USB cable', 'The Control Hub is plugged into this laptop', 'usb'],
            ] as const
          ).map(([id, label, hint, icon]) => (
            <button
              key={id}
              role="radio"
              aria-checked={kind === id}
              className={`cd-choice ${kind === id ? 'active' : ''}`}
              onClick={() => setKind(id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setKind(id === 'wifi' ? 'usb' : 'wifi');
                  const other = e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-kind="${id === 'wifi' ? 'usb' : 'wifi'}"]`);
                  other?.focus();
                }
              }}
              data-kind={id}
              tabIndex={kind === id ? 0 : -1}
            >
              <span className="cd-choice-icon" aria-hidden>
                <Icon name={icon} size={18} />
              </span>
              <span className="cd-choice-text">
                <span className="cd-choice-title">{label}</span>
                <span className="cd-choice-hint">{hint}</span>
              </span>
              <span className="cd-choice-mark" aria-hidden>
                <Icon name="check" size={12} />
              </span>
            </button>
          ))}
        </div>
      </div>
      {kind === 'wifi' ? (
        <div className="cd-field fade-in">
          <label htmlFor="wifi-addr">Robot address for adb</label>
          <div className="cd-inline">
            <input id="wifi-addr" className="input mono" value={address} onChange={(e) => setAddress(e.target.value)} placeholder={WIFI_ADB} />
            <AsyncButton onClick={connect} disabled={!address.trim() || busy} title="Run adb connect now (Deploy also does this by itself)">
              <Icon name="wifi" /> Connect
            </AsyncButton>
          </div>
          <span className={`hint ${wifiConnected ? 'text-go' : ''}`}>
            {wifiConnected ? '✓ adb is connected to the robot.' : `Join the robot Wi-Fi first. Deploy connects automatically. A Control Hub answers at ${WIFI_ADB}.`}
          </span>
        </div>
      ) : (
        <div className="cd-field fade-in">
          <span className="cd-field-label">USB devices</span>
          {usb.length === 0 ? (
            devices == null ? (
              <span className="hint">
                <span className="spinner" aria-hidden /> Looking for devices…
              </span>
            ) : (
              <Callout>No USB device found. Plug the Control Hub into this laptop (some cables only charge), then press Refresh.</Callout>
            )
          ) : (
            <ul className="cd-file-list" role="radiogroup" aria-label="USB devices">
              {usb.map((d) => (
                <li key={d.serial}>
                  <label className="checkbox" style={{ flex: 1, minWidth: 0 }}>
                    <input type="radio" name="usb-device" checked={serial === d.serial} onChange={() => setSerial(d.serial)} disabled={d.state !== 'device'} />
                    <span className="truncate" title={`Serial ${d.serial}`}>
                      {d.model ?? d.serial}
                    </span>
                  </label>
                  <span className={`badge ${d.state === 'device' ? 'ok' : 'warn'}`}>{d.state === 'device' ? '✓ Ready' : `! ${d.state}`}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="cd-actions">
            <AsyncButton className="btn small" onClick={refresh} ariaLabel="Refresh the device list" title="Look for USB devices again">
              <Icon name="refresh" size={14} /> Refresh
            </AsyncButton>
          </div>
        </div>
      )}
      {devError && <Callout kind="err">{devError}</Callout>}
      <label className="checkbox" title="After the install, start the robot app again so the new code runs">
        <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} />
        Restart the robot app after install
      </label>
      <div className="cd-actions">
        <button
          className="btn go cd-big-btn"
          onClick={() => void deploy(true)}
          disabled={!canDeploy}
          title="Build the APK, install it on the robot, and check that the robot runs it"
        >
          <Icon name="rocket" size={18} /> Build &amp; Deploy
        </button>
        <button className="btn" onClick={() => void deploy(false)} disabled={!canDeploy} title="Install the APK from the last build, without building again">
          Install last build
        </button>
        <button className="btn ghost" onClick={() => void installOther()} disabled={!targetOk || busy} title="Install any .apk file from this laptop">
          Install an .apk…
        </button>
      </div>
      {!ctx.info?.isFtcProject && <span className="hint">Choose an FTC project folder first (Project card).</span>}
      <StepList />
    </section>
  );
}

// ===================================================================================================== Commit
function CommitCard({ ctx }: { ctx: Ctx }) {
  const git = ctx.info?.git;
  const files = useMemo(() => git?.changedFiles ?? [], [git?.changedFiles]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(DEFAULT_COMMIT_MESSAGE);
  const [diff, setDiff] = useState<string | null>(null);

  useEffect(() => setSelected(new Set(files)), [files]);

  const showDiff = async () => {
    if (diff != null) return setDiff(null);
    setDiff(await native.git.diff(ctx.dir));
  };
  const commit = async () => {
    const list = files.filter((f) => selected.has(f));
    const ok = await askConfirm({
      title: `Commit ${list.length} file${list.length === 1 ? '' : 's'}?`,
      message: (
        <div className="col" style={{ gap: 6 }}>
          <span>
            Message: <strong>{message}</strong>
          </span>
          <span className="hint">This makes a commit on {git?.branch} on this computer. Push it from GitHub Desktop, VS Code, or Android Studio.</span>
        </div>
      ),
      okLabel: 'Commit',
    });
    if (!ok) return;
    const r = await native.git.commit(ctx.dir, message, list);
    if (r.ok) notify(r.stdout.trim().split('\n')[0] || 'Committed.', 'ok', { title: 'Committed' });
    else notify((r.stderr || r.stdout).trim(), 'err', { title: 'Commit failed' });
    setDiff(null);
    ctx.reload();
  };

  return (
    <section className="panel pg-card cd-card" aria-labelledby="commit-title">
      <CardHead icon="commit" title="Commit" id="commit-title" sub="Save tuned values and code changes in the git history">
        {git && (git.dirty ? <span className="badge warn">● {files.length} changed</span> : <span className="badge ok">✓ Clean</span>)}
      </CardHead>
      {!git ? (
        <EmptyState compact icon="commit" title={ctx.dir ? 'Not a git repository' : 'No project yet'}>
          {ctx.dir ? 'This folder has no git history, so there is nothing to commit.' : 'Choose a project folder first (Project card).'}
        </EmptyState>
      ) : !git.dirty ? (
        <EmptyState compact icon="check" title="Nothing to commit">
          Values you write back from the Tunables page show up here, ready to commit.
        </EmptyState>
      ) : (
        <>
          <div className="cd-list-head">
            <span>
              <strong>{selected.size}</strong> of {files.length} file{files.length === 1 ? '' : 's'} selected
            </span>
            <span className="spacer" />
            <button
              className="btn ghost small"
              onClick={() => setSelected(selected.size === files.length ? new Set() : new Set(files))}
              title="Select every changed file, or none"
            >
              {selected.size === files.length ? 'Select none' : 'Select all'}
            </button>
          </div>
          <ul className="cd-file-list" aria-label="Changed files">
            {files.map((f) => (
              <li key={f}>
                <label className="checkbox" style={{ flex: 1, minWidth: 0 }}>
                  <input
                    type="checkbox"
                    checked={selected.has(f)}
                    onChange={(e) => {
                      const s = new Set(selected);
                      if (e.target.checked) s.add(f);
                      else s.delete(f);
                      setSelected(s);
                    }}
                  />
                  <span className="truncate" title={f}>
                    {f}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="cd-field">
            <label htmlFor="commit-msg">Message</label>
            <textarea id="commit-msg" className="textarea" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <div className="cd-actions">
            <AsyncButton className="btn primary" onClick={commit} disabled={!selected.size || !message.trim()} title="Commit on this computer (push it later from your git tool)">
              <Icon name="check" /> Commit {selected.size} file{selected.size === 1 ? '' : 's'}…
            </AsyncButton>
            <AsyncButton className="btn ghost" onClick={showDiff}>
              {diff != null ? 'Hide changes' : 'Show changes'}
            </AsyncButton>
          </div>
          {diff != null && (
            <pre className="code cd-diff fade-in" aria-label="Changes (git diff)" tabIndex={0}>
              {diff.split('\n').map((l, i) => (
                <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'diff-after' : l.startsWith('-') && !l.startsWith('---') ? 'diff-before' : undefined}>
                  {l || ' '}
                </div>
              ))}
            </pre>
          )}
        </>
      )}
    </section>
  );
}

