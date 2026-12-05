// Code & Deploy, Get code card: clone or pull from GitHub, copy a folder, or pull the code from the robot.
import { useEffect, useState } from 'react';
import type { GitBranch } from '@shared/ipc';
import type { BuildInfo } from '@shared/protocol';
import { ipcErrorText, native } from '../../lib/ipc';
import { useAppSetting } from '../../lib/appSettings';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { useRobot } from '../../robot/store';
import { runJob, useCode } from './codeStore';
import { compareRobotCode, formatWhen, githubPage, repoFolderName } from './logic';
import { dirName, joinPath } from '../../lib/paths';
import { LIB_GRADLE, PRODUCT } from '@shared/names';
import { Icon, type IconName } from '../../components/icons';
import { Callout, CardHead, EmptyState, PathText } from '../../components/pageKit';
import { rovingKeyDown } from '../../lib/a11y';
import { IS_MAC } from '../../lib/platform';
import { AsyncButton, type Ctx } from './shared';

export function GetCodeCard({ ctx }: { ctx: Ctx }) {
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
        {IS_MAC
          ? 'GitHub needs Git. Open Terminal and run xcode-select --install (or brew install git with Homebrew), then press Refresh. '
          : 'GitHub needs Git. Install Git for Windows and press Refresh. '}
        Or copy the project onto this laptop (a USB stick, or Download ZIP on GitHub) and open it from Local folder. Building and deploying work
        without Git.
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
      notify(ipcErrorText(e), 'err', { title: 'Download failed' });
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
