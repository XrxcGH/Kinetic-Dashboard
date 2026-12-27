// Settings > About, "Updates" card body: current version, "Check for updates" with live status, last checked time,
// "Download updates automatically", "Beta updates", the link to all releases, and the robot library versions with
// "Update Kinetic in this project" when the project's copy is older.  On a Mac app that cannot install updates itself
// (status.manualInstall), the card still checks, says why it cannot install, offers "Download X" (the new DMG in the
// browser) instead of "Restart and update", and has no "Download updates automatically" switch.
import { useEffect, useState } from 'react';
import type { UpdateState } from '@shared/ipc';
import { isElectron, native } from '../../lib/ipc';
import { useRobot } from '../../robot/store';
import { noteSavedSettings, useProjectDir } from '../../lib/appSettings';
import { Switch } from '../../components/Switch';
import { notifyError } from '../../components/toast';
import { compareLibrary, updateLibraryInProject, useLibraryVersions } from './libraryCheck';
import { formatAgo, formatBytes, openUpdatePrompt, showNotes, startUpdateWatch, useUpdate } from './updateStore';
import './update.css';

function describe(state: UpdateState, current: string, manual: boolean): { tone: '' | 'ok' | 'warn' | 'err'; icon: string; text: string } {
  switch (state.kind) {
    case 'checking':
      return { tone: '', icon: '', text: 'Checking for updates…' };
    case 'notAvailable':
      return { tone: 'ok', icon: '✓', text: `Kinetic ${current} is the newest version.` };
    case 'available':
      return {
        tone: 'warn',
        icon: '↓',
        text: manual ? `Kinetic ${state.version} is available. Download the new DMG and drag Kinetic to the Applications folder to install it.` : `Kinetic ${state.version} is available.`,
      };
    case 'downloading':
      return {
        tone: '',
        icon: '↓',
        text: `Downloading Kinetic ${state.version}: ${Math.round(state.percent)}%${state.total ? ` of ${formatBytes(state.total)}` : ''}${state.bytesPerSecond ? ` (${formatBytes(state.bytesPerSecond)}/s)` : ''}`,
      };
    case 'downloaded':
      return { tone: 'ok', icon: '✓', text: `Kinetic ${state.version} is ready. It installs when you choose Restart and update.` };
    case 'error':
      return { tone: 'err', icon: '✕', text: state.message };
    default:
      return { tone: '', icon: '', text: 'Kinetic checks for updates when it starts and every 4 hours.' };
  }
}

export function UpdatesPanel() {
  useEffect(() => startUpdateWatch(), []);
  const status = useUpdate((s) => s.status);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000); // keeps "5 minutes ago" current
    return () => window.clearInterval(t);
  }, []);

  if (!isElectron) return <p className="settings-row-hint">Updates are handled by the Kinetic desktop app.</p>;
  if (!status) return <p className="settings-row-hint">Loading the update status…</p>;

  const st = status.state;
  const manual = status.supported ? status.manualInstall || null : null;
  const d = describe(st, status.currentVersion, !!manual);
  const working = st.kind === 'checking' || st.kind === 'downloading';
  const setOpt = (opts: { autoDownload?: boolean; allowPrerelease?: boolean }) =>
    void native.update.setOptions(opts).then(
      () =>
        noteSavedSettings({
          ...(opts.autoDownload !== undefined && { updateAutoDownload: opts.autoDownload }),
          ...(opts.allowPrerelease !== undefined && { updateBeta: opts.allowPrerelease }),
        }),
      (e) => notifyError('Could not save the update setting', e),
    );

  return (
    <div className="col" style={{ gap: 'var(--space-3)' }}>
      <div>
        <div className={`update-status ${d.tone}`} role="status" aria-live="polite">
          {(st.kind === 'checking' || d.icon) && (
            <span className="update-status-icon" aria-hidden>
              {st.kind === 'checking' ? <span className="spinner" /> : d.icon}
            </span>
          )}
          <span className="update-status-text">{status.supported ? d.text : status.unsupportedReason}</span>
        </div>
        {st.kind === 'downloading' && (
          <div className="update-progress" role="progressbar" aria-label="Update download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(st.percent)}>
            <span style={{ width: `${Math.round(st.percent)}%` }} />
          </div>
        )}
        {manual && <p className="settings-row-hint update-manual-note">{manual}</p>}
        <div className="update-actions">
          <button type="button" className="btn" disabled={!status.supported || working || st.kind === 'downloaded'} onClick={() => void native.update.checkNow().catch((e) => notifyError('Update check failed', e))}>
            Check for updates
          </button>
          {st.kind === 'available' && (
            <button
              type="button"
              className="btn primary"
              onClick={() => void native.update.download().catch((e) => notifyError(manual ? 'Could not open the download' : 'Could not download the update', e))}
              title={manual ? 'Opens the new DMG in your browser' : undefined}
            >
              Download {st.version}
            </button>
          )}
          {st.kind === 'downloaded' && !manual && (
            <button type="button" className="btn primary" onClick={openUpdatePrompt}>
              Restart and update
            </button>
          )}
          {(st.kind === 'available' || st.kind === 'downloaded') && (
            <button type="button" className="btn ghost" onClick={() => showNotes({ version: st.version, notes: st.notes, url: '' })}>
              Release notes
            </button>
          )}
          <button type="button" className="settings-link" onClick={() => void native.update.openReleasePage().catch(() => {})} title="Opens github.com/XrxcGH/Kinetic-Dashboard/releases">
            All releases
          </button>
        </div>
      </div>

      <div className="kv settings-kv">
        <span>Installed version</span>
        <span className="mono">{status.currentVersion}</span>
        <span>Last checked</span>
        <span>{formatAgo(status.lastChecked)}</span>
      </div>

      <div className="settings-rows">
        {!manual && (
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">Download updates automatically</span>
              <span className="settings-row-hint">Downloads in the background; nothing installs until you choose Restart and update.</span>
            </div>
            <div className="settings-row-control">
              <Switch
                checked={status.autoDownload}
                onChange={(v) => setOpt({ autoDownload: v })}
                label={
                  <span className="settings-onoff">
                    <span className="sr-only">Download updates automatically: </span>
                    {status.autoDownload ? 'On' : 'Off'}
                  </span>
                }
              />
            </div>
          </div>
        )}
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-label">Beta updates</span>
            <span className="settings-row-hint">
              Also offers pre-releases. Kinetic never goes back to an older version, so after turning this off you keep the beta until the next release.
            </span>
          </div>
          <div className="settings-row-control">
            <Switch
              checked={status.allowPrerelease}
              onChange={(v) => setOpt({ allowPrerelease: v })}
              label={
                <span className="settings-onoff">
                  <span className="sr-only">Beta updates: </span>
                  {status.allowPrerelease ? 'On' : 'Off'}
                </span>
              }
            />
          </div>
        </div>
      </div>

      <LibraryRow />
    </div>
  );
}

/** Robot library versions: bundled with the app, in the project folder, and on the connected robot. */
function LibraryRow() {
  const [projectDir] = useProjectDir();
  const hello = useRobot((s) => s.hello);
  const [n, setN] = useState(0);
  const v = useLibraryVersions(projectDir, n);
  if (!v) return null;
  const c = compareLibrary(v.bundled, v.project, hello, v.differs);
  return (
    <div className="update-lib">
      <div className="kv settings-kv">
        <span>Robot library in this app</span>
        <span className="mono">{v.bundled ?? '—'}</span>
        <span>In the project</span>
        <span className={projectDir && v.project ? 'mono' : undefined}>{projectDir ? v.project ?? 'Not installed' : 'No project folder chosen'}</span>
        <span>On the robot</span>
        <span className={c.robot ? 'mono' : undefined}>{c.robot ?? 'Not connected'}</span>
      </div>
      {c.message && (
        <div className="update-actions">
          <span className="update-status warn">
            <span className="update-status-icon" aria-hidden>
              !
            </span>
            <span className="update-status-text">{c.message}</span>
          </span>
          {projectDir && c.projectOutdated && (
            <button type="button" className="btn" onClick={() => void updateLibraryInProject(projectDir).then(() => setN((x) => x + 1))}>
              Update Kinetic in this project
            </button>
          )}
        </div>
      )}
    </div>
  );
}
