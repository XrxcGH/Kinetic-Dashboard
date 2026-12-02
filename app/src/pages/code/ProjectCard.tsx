// Code & Deploy, Project card: the FTC project folder, its tools, and the library status.
import { native } from '../../lib/ipc';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { formatWhen } from './logic';
import { LIB_GRADLE, LIB_JAVA_PATH, PRODUCT } from '@shared/names';
import { Icon } from '../../components/icons';
import { Callout, CardHead, PathText } from '../../components/pageKit';
import { navigate, openDoc, SETUP_DOC } from '../../lib/nav';
import { AsyncButton, type Ctx } from './shared';

export function ProjectCard({ ctx, recent }: { ctx: Ctx; recent: string[] }) {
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
