// Code & Deploy, Build tab: build the APK with the project's own Gradle wrapper.  Its output shows in the Output card.
import { useEffect, useState } from 'react';
import { native } from '../../lib/ipc';
import { Switch } from '../../components/Switch';
import { runJob, useCode } from './codeStore';
import { formatSize, formatWhen } from './logic';
import { APK_REL, DEFAULT_TASK } from '@shared/names';
import { Icon } from '../../components/icons';
import { Callout, PathText } from '../../components/pageKit';
import { useBuildOptions, type Ctx } from './shared';
import { saveEditorBefore } from '../editor/editorSaveGuard';
import { showInFolderLabel } from '../../lib/platform';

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

export function BuildTab({ ctx }: { ctx: Ctx }) {
  const opts = useBuildOptions(ctx);
  const status = useCode((s) => s.status);
  const pipeline = useCode((s) => s.pipelineRunning);
  const apk = useApkInfo(ctx.dir);
  const jdks = ctx.tools?.jdks ?? [];
  const running = status === 'running' || pipeline;
  const canBuild = !!ctx.dir && !!ctx.info?.isFtcProject && !!opts.jdk && !running;

  // Gradle builds the files on disk: unsaved Code Editor text is saved first, or left out on the student's say.
  const build = async () => {
    if (!(await saveEditorBefore('building'))) return;
    await runJob('Build', () => native.build.start({ dir: ctx.dir, jdk: opts.jdk || undefined, offline: opts.offline }));
  };
  const chosenJdk = jdks.find((j) => j.path === opts.jdk);
  const whyNot = !ctx.dir
    ? 'Choose a project folder first (Project card, Folder tab)'
    : !ctx.info?.isFtcProject
      ? 'Choose an FTC project first (Project card, Folder tab)'
      : !opts.jdk
        ? 'Install JDK 17 first, then press Refresh'
        : undefined;

  return (
    <>
      <p className="hint">
        Runs <span className="mono">{DEFAULT_TASK}</span> with the project’s own Gradle wrapper, like Android Studio. The output shows below.
      </p>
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
                {/* Not on the chosen one: the closed list shows it, and the badge under the list says so (the longer
                    text was cut in a half-width card). */}
                {j.path === ctx.tools?.recommendedJdk && j.path !== opts.jdk ? ' · recommended' : ''}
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
          <span className="cd-field-label">
            Offline build
          </span>
          {/* The switch's own name says what it controls (its visible label is only the state; role=switch says on or off). */}
          <Switch
            checked={opts.offline}
            onChange={(v) => opts.setOffline(v)}
            disabled={running}
            ariaLabel={opts.offlineAuto ? 'Offline build (on because there is no internet)' : 'Offline build'}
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
      {apk && (
        <div className="cd-artifact fade-in">
          <span className="badge info">APK</span>
          <span className="mono truncate" title={apk.path}>
            {APK_REL}
          </span>
          <strong className="mono">{formatSize(apk.size)}</strong>
          <span className="hint">built {formatWhen(apk.modified)}</span>
          <button className="btn small" onClick={() => void native.shell.showItemInFolder(apk.path)} title={apk.path}>
            <Icon name="folder" size={14} /> {showInFolderLabel()}
          </button>
        </div>
      )}
    </>
  );
}
