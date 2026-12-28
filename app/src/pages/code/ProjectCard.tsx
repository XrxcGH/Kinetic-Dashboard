// Code & Deploy, Project card: the FTC project folder, with tabs for its status (Overview), its branches and commits
// (History), the three ways to get code onto this laptop (a folder, GitHub, or the robot itself), and a new project
// from the starter template (Template).
import { native } from '../../lib/ipc';
import { useAppSetting } from '../../lib/appSettings';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { formatWhen } from './logic';
import { LIB_GRADLE, LIB_JAVA_PATH, PRODUCT } from '@shared/names';
import { Icon } from '../../components/icons';
import { Callout, CardHead, EmptyState, PathText } from '../../components/pageKit';
import { navigate, openDoc, SETUP_DOC } from '../../lib/nav';
import { AsyncButton, CardTabPanel, CardTabs, type CardTab, type Ctx } from './shared';
import { GitHubTab, LocalTab, RobotTab, TemplateTab } from './SourceTabs';
import { HistoryTab } from './HistoryTab';
import { compareLibrary, updateLibraryInProject, useLibraryVersions } from '../../shell/update/libraryCheck';

type ProjectTab = 'overview' | 'history' | 'local' | 'github' | 'robot' | 'template';

export function ProjectCard({ ctx }: { ctx: Ctx }) {
  const { dir, info } = ctx;
  // No saved choice yet: Overview once a folder is chosen, else Folder.  A saved choice always shows (Overview and
  // History have their own "no project yet" states), so every tab in the list can be selected.
  const [saved, setTab] = useAppSetting<ProjectTab | ''>('codeProjectTab', '');
  const tab: ProjectTab = saved || (dir ? 'overview' : 'local');
  // Opening a project from any source tab shows its Overview.
  const tabCtx: Ctx = {
    ...ctx,
    setDir: (d) => {
      ctx.setDir(d);
      setTab('overview');
    },
  };
  const tabs: CardTab<ProjectTab>[] = [
    { id: 'overview', label: 'Overview', icon: 'info', title: 'The project: git status, the library, and editors' },
    { id: 'history', label: 'History', icon: 'branch', title: 'Switch branches, test an older commit, undo a commit, or put changes aside' },
    { id: 'local', label: 'Folder', icon: 'folder', title: 'Open a project folder on this laptop' },
    { id: 'github', label: 'GitHub', icon: 'cloud', title: 'Fetch, pull, or clone' },
    { id: 'robot', label: 'Robot', icon: 'robot', title: 'See and download the code the robot runs' },
    { id: 'template', label: 'Template', icon: 'box', title: `Start a new robot project from the ${PRODUCT} starter template` },
  ];
  return (
    <section className="panel pg-card cd-card" aria-labelledby="proj-title">
      <CardHead icon="folder" title="Project" id="proj-title" sub="Open, get, and check the FTC project on this laptop">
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
      <CardTabs idBase="proj" label="Project and where its code comes from" tabs={tabs} value={tab} onChange={setTab} />
      <CardTabPanel idBase="proj" id="overview" active={tab === 'overview'}>
        <OverviewTab ctx={tabCtx} goTo={setTab} />
      </CardTabPanel>
      <CardTabPanel idBase="proj" id="history" active={tab === 'history'}>
        <HistoryTab ctx={tabCtx} />
      </CardTabPanel>
      <CardTabPanel idBase="proj" id="local" active={tab === 'local'}>
        <LocalTab ctx={tabCtx} />
      </CardTabPanel>
      <CardTabPanel idBase="proj" id="github" active={tab === 'github'}>
        <GitHubTab ctx={tabCtx} onHistory={() => setTab('history')} />
      </CardTabPanel>
      <CardTabPanel idBase="proj" id="robot" active={tab === 'robot'}>
        <RobotTab ctx={tabCtx} />
      </CardTabPanel>
      <CardTabPanel idBase="proj" id="template" active={tab === 'template'}>
        <TemplateTab ctx={tabCtx} active={tab === 'template'} />
      </CardTabPanel>
    </section>
  );
}

function OverviewTab({ ctx, goTo }: { ctx: Ctx; goTo(tab: ProjectTab): void }) {
  const { dir, info, tools } = ctx;
  const git = info?.git;
  // `info` is a new object after every reload, so the version is read again after an install or an update.
  const versions = useLibraryVersions(dir, info);
  const lib = compareLibrary(versions?.bundled ?? null, versions?.project ?? null, null, versions?.differs);
  const loading = versions === undefined;
  const unknown = versions === null || (!!lib.bundled && !lib.project); // a copy without a version that can be read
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
              Adds one line, <code className="chip">apply from: '{LIB_GRADLE}'</code>, to <code className="chip">TeamCode/build.gradle</code> (or its Kotlin form
              to <code className="chip">build.gradle.kts</code>).
            </li>
          </ol>
          <span className="hint">Android Studio keeps working with the project as before.</span>
        </div>
      ),
      okLabel: `Install ${PRODUCT}`,
    });
    if (!ok) return;
    const r = await native.project.installKinetic(dir);
    if (r.ok) notify(r.stdout, 'ok', { title: `${PRODUCT} installed`, keep: /not part of this version/.test(r.stdout) });
    else notify(`${r.stderr}\n${r.stdout}`.trim(), 'err', { title: 'Install failed' });
    ctx.reload();
  };

  const update = async () => {
    await updateLibraryInProject(dir);
    ctx.reload();
  };

  if (!dir) {
    return (
      <>
        <EmptyState compact icon="folder" title="No project yet">
          Open the folder that holds TeamCode and FtcRobotController, or clone your team’s repository from GitHub.
        </EmptyState>
        <div className="cd-actions">
          <button className="btn primary" onClick={() => void choose()}>
            <Icon name="folder" /> Choose folder…
          </button>
          <button className="btn" onClick={() => goTo('github')}>
            <Icon name="cloud" /> Clone from GitHub
          </button>
        </div>
        <OnRobotCodeNote />
      </>
    );
  }
  return (
    <>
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
                <span className="pg-inline cd-branch-row">
                  <strong className="mono">{git.branch}</strong>
                  <button className="btn ghost small" onClick={() => goTo('history')} title="Switch branches or test an older commit">
                    <Icon name="branch" size={13} /> Switch or go back
                  </button>
                </span>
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
                      {formatWhen(git.lastCommit.date).replace(/^./, (c) => c.toUpperCase())} by {git.lastCommit.author}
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
              <dd>Not a Git repository (no history, no branches).</dd>
            </>
          )}
          <dt>{PRODUCT} library</dt>
          <dd>
            {info.hasKinetic ? (
              <>
                <span className="pg-inline cd-branch-row">
                  <span className={`badge ${loading ? 'off' : lib.projectOutdated || unknown ? 'warn' : 'ok'}`}>
                    {loading ? 'Reading the version…' : unknown ? '! Unknown version' : lib.projectMixed ? '! Files differ' : lib.projectOutdated ? '! Older version' : '✓ Installed'}
                    {info.hasKineticGradle ? '' : ` (${LIB_GRADLE} not applied)`}
                  </span>
                  {lib.project && <span className="mono">{lib.project}</span>}
                  {(lib.projectOutdated || unknown) && (
                    <AsyncButton className="btn small" onClick={update}>
                      <Icon name="download" size={13} /> Update {PRODUCT} in this project
                    </AsyncButton>
                  )}
                </span>
                {lib.message && <div className="hint">{lib.message}</div>}
              </>
            ) : (
              <span className="badge off">✕ Not installed</span>
            )}
          </dd>
        </dl>
      )}
      {dir && (
        <div className="cd-actions">
          <button className="btn primary" onClick={() => navigate('editor')} title={`Edit the code in ${PRODUCT}'s Code Editor`}>
            <Icon name="pencil" /> Edit code
          </button>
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
      {info && !info.isFtcProject && <OnRobotCodeNote />}
    </>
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
