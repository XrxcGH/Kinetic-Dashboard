// Code & Deploy: choose the project, get code (GitHub, a folder, or the robot itself), build with the project's own
// Gradle wrapper, deploy over Wi-Fi or USB with adb, and commit tuned values.  Android Studio stays compatible:
// same wrapper, same project files.
import { useCallback, useEffect, useState } from 'react';
import type { ProjectInfo, ToolsInfo } from '@shared/ipc';
import { ipcErrorText, isElectron, native } from '../lib/ipc';
import { useAppSetting, useProjectDir } from '../lib/appSettings';
import { notifyError } from '../components/toast';
import { useCode } from './code/codeStore';
import { PRODUCT } from '@shared/names';
import { Icon } from '../components/icons';
import { DesktopOnly } from './code/DesktopOnly';
import type { Ctx } from './code/shared';
import { ProjectCard } from './code/ProjectCard';
import { BuildDeployCard } from './code/BuildDeployCard';
import { confirmLeaveSimSetup, hasUnsavedSimSetup } from './code/sim/SimSetup';
import { OutputCard } from './code/OutputCard';
import { NewProjectPreviewHost } from './code/NewProjectDialog';
import './code/code.css';

// Dev builds: window.__kineticNewProjectSeed for scripts/ui-audit/audit.mjs (only while the audit runs; left out of
// production builds), which lays out the Template tab and the New project dialog in the plain browser.
if (import.meta.env.DEV) void import('./code/newProjectAuditSeed.dev');

const SUBTITLE = 'Get code, build, and deploy over Wi-Fi or USB, without Android Studio.';

// =====================================================================================================
export default function CodePage() {
  if (!isElectron) {
    return (
      <div className="fade-in">
        <header className="page-header">
          <h1>Code &amp; Deploy</h1>
          <span className="page-sub">{SUBTITLE}</span>
        </header>
        <DesktopOnly title="Desktop app only">
          Building and deploying run Gradle, git, and adb on this laptop, so they need the {PRODUCT} desktop app.
        </DesktopOnly>
        {import.meta.env.DEV && <NewProjectPreviewHost />}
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
  // The project info with the folder it was read for: right after the folder changes, the old project's info must not
  // be shown as the new one's (the History tab, mounted under every tab, would act on it: it forgot the new project's
  // saved way back from an older version because the old project was on a branch).
  const [loaded, setLoaded] = useState<{ dir: string; info: ProjectInfo | null; error: string | null } | null>(null);
  const info = loaded && loaded.dir === dir ? loaded.info : null;
  const infoError = loaded && loaded.dir === dir ? loaded.error : null;
  const [tick, setTick] = useState(0);

  // switching projects closes the simulator setup card, so its unsaved changes are asked about first
  const setDir = useCallback(
    (d: string) => {
      const open = () => {
        setDirSetting(d);
        setRecent([d, ...recent.filter((r) => r !== d)].slice(0, 8));
      };
      if (d === dir || !hasUnsavedSimSetup()) open();
      else void confirmLeaveSimSetup().then((ok) => ok && open());
    },
    [dir, recent, setDirSetting, setRecent],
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
      setLoaded(null);
      return;
    }
    native.project.info(dir).then(
      (i) => alive && setLoaded({ dir, info: i, error: null }),
      (e) => alive && setLoaded({ dir, info: null, error: ipcErrorText(e) }),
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
        <span className="page-sub">{SUBTITLE}</span>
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
        <ProjectCard ctx={ctx} />
        <BuildDeployCard ctx={ctx} />
        <OutputCard />
      </div>
    </div>
  );
}
