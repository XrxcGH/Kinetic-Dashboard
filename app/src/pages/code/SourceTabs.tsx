// Code & Deploy, the Project card's source tabs: clone or pull from GitHub, open a folder, get the code from the robot,
// or start a new project from the Kinetic starter template.
import { useEffect, useState } from 'react';
import type { BuildInfo } from '@shared/protocol';
import type { TemplateInfo } from '@shared/ipc';
import { ipcErrorText, native } from '../../lib/ipc';
import { useAppSetting } from '../../lib/appSettings';
import { notify } from '../../components/toast';
import { cantReachText, NOT_RESPONDING, useNotResponding, useUnreachable } from '../../robot/reach';
import { robotServerEndpoint, useRobotUrl } from '../../robot/robotUrls';
import { isConnecting, useRobot } from '../../robot/store';
import { runJob } from './codeStore';
import { compareRobotCode, formatWhen, githubPage, repoFolderName } from './logic';
import { dirName, joinPath } from '../../lib/paths';
import { LIB_GRADLE, PRODUCT } from '@shared/names';
import { Icon } from '../../components/icons';
import { Callout, EmptyState, PathText } from '../../components/pageKit';
import { IS_MAC } from '../../lib/platform';
import { AsyncButton, type Ctx } from './shared';
import { NewProjectDialog, TemplateSummary } from './NewProjectDialog';

export function GitHubTab({ ctx, onHistory }: { ctx: Ctx; onHistory?: () => void }) {
  const { dir, info, online } = ctx;
  const git = info?.git;
  const [url, setUrl] = useState('');
  const [cloneBranch, setCloneBranch] = useState('');


  const offlineHint = 'No internet: the laptop is probably on the robot Wi-Fi. Join a network with internet to use GitHub.';
  const run = async (what: 'fetch' | 'pull') => {
    const r = what === 'fetch' ? await native.git.fetch(dir) : await native.git.pull(dir);
    if (r.ok) notify(`${what === 'fetch' ? 'Fetched' : 'Pulled'}: ${(r.stdout + r.stderr).trim().split('\n').pop() || 'done'}`, 'ok');
    else notify((r.stderr || r.stdout).trim(), 'err', { title: `Git ${what} failed` });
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
  const page = githubPage(git?.remote);
  const noGit = !!ctx.tools && !ctx.tools.git;

  if (noGit) {
    return (
      <EmptyState icon="branch" title="Git isn't installed on this laptop" compact>
        {IS_MAC
          ? 'GitHub needs Git. Open Terminal and run xcode-select --install (or brew install git with Homebrew), then press Refresh. '
          : 'GitHub needs Git. Install Git for Windows and press Refresh. '}
        Or copy the project onto this laptop (a USB stick, or Download ZIP on GitHub) and open it from the Folder tab. Building and deploying
        work without Git.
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
              {/* The repository name stays in view; the address in front of it is cut first (the tooltip has all). */}
              <PathText path={git.remote} placeholder="No remote (origin) configured" />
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
          {onHistory && (
            <span className="hint cd-build-note">
              {/* One flex item, so the sentence wraps as text (bare text runs would each become a flex item). */}
              <span>
                On <strong className="mono">{git.branch}</strong>. Switch branches, test an older commit, or undo one on the History tab.
              </span>
              <button type="button" className="btn ghost small" onClick={onHistory}>
                <Icon name="branch" size={13} /> History
              </button>
            </span>
          )}
        </>
      ) : (
        <Callout>
          {dir
            ? 'This folder is not a Git repository, so there is nothing to fetch or pull. You can still clone a repository below.'
            : 'Choose a project folder, or clone one from GitHub below.'}
        </Callout>
      )}
      <div className="cd-field">
        <label htmlFor="clone-url">Clone a repository</label>
        <div className="cd-inline">
          <input
            id="clone-url"
            className="input mono"
            style={{ flex: '1 1 100%' }}
            placeholder="https://github.com/team/FtcRobotController.git"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <input
            className="input mono"
            style={{ flex: '0 1 190px' }}
            placeholder="Branch (optional)"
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

export function LocalTab({ ctx }: { ctx: Ctx }) {
  const [recent] = useAppSetting<string[]>('recentProjects', []);
  const choose = async () => {
    const d = await native.dialog.openFolder('Choose an FTC project folder (the one with TeamCode)', ctx.dir || undefined);
    if (d) ctx.setDir(d);
  };
  return (
    <>
      <p>
        Use any FTC project on this laptop: a USB stick copy, a teammate’s folder, or code you downloaded from the robot. {PRODUCT} builds it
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

export function RobotTab({ ctx }: { ctx: Ctx }) {
  const status = useRobot((s) => s.status);
  const unreachable = useUnreachable();
  const quiet = useNotResponding();
  const host = useRobot((s) => s.host);
  const port = useRobot((s) => s.port);
  const overUsb = useRobot((s) => s.link?.kind === 'usb');
  // The real address of the download: the USB forward on 127.0.0.1 over a USB link, else the robot address.
  const sourceUrl = useRobotUrl(port, '/api/source.zip');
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
      const ep = robotServerEndpoint();
      if (ctx.info?.isFtcProject) {
        const r = await native.robot.downloadSourceAsProject(ep.host, ep.port, dest, ctx.dir, ep.rcPort);
        setResult({ dir: r.dir, buildable: r.buildable });
      } else {
        const r = await native.robot.downloadSource(ep.host, ep.port, dest, ep.rcPort);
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
        <span className={`badge ${quiet ? 'warn' : status === 'connected' ? 'ok' : isConnecting(status) ? 'warn' : 'off'}`}>
          {quiet
            ? `! ${NOT_RESPONDING} (${host})`
            : status === 'connected'
            ? `✓ Connected to ${host}${overUsb ? ' over USB' : ''}`
            : isConnecting(status) && unreachable
              ? `! ${cantReachText(host, overUsb ? useRobot.getState().link : null)}`
            : isConnecting(status)
              ? `… Connecting to ${host}${overUsb ? ' over USB' : ''}`
              : `✕ Not connected (${host})`}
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
                <code className="chip">{build.commit?.slice(0, 7) ?? 'Unknown'}</code> {build.message ?? ''}
              </dd>
              <dt>Branch</dt>
              <dd className="mono">{build.branch ?? 'Unknown'}</dd>
              <dt>Built</dt>
              <dd>
                {build.time ? formatWhen(build.time).replace(/^./, (c) => c.toUpperCase()) : 'Unknown'}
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
            ? `The robot app answers, but its code has no ${PRODUCT} robot library, so it cannot report which code it runs. Install ${PRODUCT} into the project (Project card, Overview tab), then build and deploy.`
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
                : `Downloads ${sourceUrl}`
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

/**
 * The Template tab: the bundled starter template's version and New project.  template.info() is read the
 * first time the tab shows (it hashes the zip).  A project made here opens through ctx.setDir, like the other tabs.
 */
export function TemplateTab({ ctx, active }: { ctx: Ctx; active: boolean }) {
  const [info, setInfo] = useState<TemplateInfo | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!active || info) return;
    let alive = true;
    native.template.info().then(
      (i) => alive && setInfo(i),
      () => alive && setInfo({ available: false }),
    );
    return () => {
      alive = false;
    };
  }, [active, info]);
  return (
    <>
      <TemplateSummary info={info} onNew={() => setOpen(true)} />
      {open && info?.available && (
        <NewProjectDialog
          info={info}
          currentDir={ctx.dir}
          tools={ctx.tools ? { git: !!ctx.tools.git, androidStudio: !!ctx.tools.androidStudio } : null}
          onClose={() => setOpen(false)}
          onOpenProject={(d) => ctx.setDir(d)}
        />
      )}
    </>
  );
}
