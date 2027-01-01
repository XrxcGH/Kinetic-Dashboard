// Auto Builder page: toolbar on top, project browser on the left, the field editor in the
// center, the inspector on the right, and the preview timeline at the bottom.  Also the first-run state (create a
// project here, open from the robot, example autos), the keyboard shortcuts of the shell, the project settings dialog,
// the conflict view, and recovery drafts of unsaved work.
import { Fragment, useEffect, useRef, useState, type RefObject } from 'react';
import { useNotConnectedText } from '../components/notConnected';
import { isTextTarget } from '../lib/dom';
import { openDoc } from '../lib/nav';
import { chooseProjectDir, useProjectDir } from '../lib/appSettings';
import { isElectron } from '../lib/ipc';
import { useRobot } from '../robot/store';
import { Browser } from './Browser';
import { ConflictHost } from './ConflictDialog';
import { AbIcon } from './icons';
import { addExamples, duplicateFile, newFile } from './files/fileActions';
import { createProjectAt, openLocation, openOtherFolder, openProjectFolder, openRobot, startUnsaved } from './files/openLocation';
import { lastLocation, projectRootInfo, useShell } from './files/storageLocation';
import { refreshRobot } from './files/robotSync';
import { robotLinkKey } from './files/robotFiles';
import { saveAll } from './files/saveFiles';
import { startDraftKeeper } from './files/drafts';
import { startFollowingDisk } from './files/followDisk';
import { useExportRequest } from './files/exportFiles';
import { useImportRequest } from './files/importFiles';
import { closeOptimizer, optimizerOpen, sayRouteWaits } from './optimize/ui/state';
import { ExportDialogSlot, FieldEditorSlot, ImportDialogSlot, InspectorSlot, ProjectSettingsDialogSlot } from './slots';
import { Timeline } from './Timeline';
import { Toolbar, TOOL_KEYS } from './Toolbar';
import { canRedo, canUndo, parseFileKey, useAutoBuilder, type DocEntry, type EditorTool, type HistoryKey } from './store';
import './shell.css';
import { isModKey } from '../lib/platform';

const PATH_ONLY_TOOLS: EditorTool[] = ['addWaypoint', 'rotationTarget', 'eventMarker', 'constraintZone', 'pointTowards'];
const BROWSER_KEY = 'kinetic.autoBuilder.browserOpen';
const NARROW_PX = 1180;

/** Keyboard shortcuts of the shell (the canvas handles its own when it has the focus and marks them handled). */
function useShortcuts(pageRef: RefObject<HTMLElement>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useAutoBuilder.getState();
      // The shortcut modifier: Ctrl on Windows, Command on macOS (lib/platform.ts).
      const mod = isModKey(e);
      const key = e.key.toLowerCase();
      const overlay = document.querySelector('.modal, [role="menu"]');
      const inProjectDialog = !!overlay && s.dialog?.kind === 'project' && !!(e.target as HTMLElement | null)?.closest?.('.modal');

      // Save works everywhere on the page, also from text fields (after they commit on blur).
      if (mod && !e.altKey && key === 's') {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        sayRouteWaits('save');
        void saveAll();
        return;
      }
      if (e.defaultPrevented) return;
      if (overlay && !inProjectDialog) return;
      const text = isTextTarget(e.target);

      if (mod && !e.altKey && (key === 'z' || key === 'y')) {
        // a field has its own undo; a list in Project settings has none, so there the project's runs
        if (text && !(inProjectDialog && e.target instanceof HTMLSelectElement)) return;
        const redo = key === 'y' || (key === 'z' && e.shiftKey);
        const can = (k: HistoryKey) => (redo ? canRedo(s, k) : canUndo(s, k));
        const target: HistoryKey | null = inProjectDialog || (s.selection.kind === 'keepOut' && can('project')) ? 'project' : s.active;
        if (!target) return;
        e.preventDefault();
        if (redo) s.redo(target);
        else s.undo(target);
        return;
      }
      if (inProjectDialog) return;
      if (mod && !e.altKey && key === 'd') {
        e.preventDefault();
        if (s.active) duplicateFile(s.active);
        return;
      }
      // Any modifier (also Control alone on a Mac) leaves the bare keys alone.
      if (text || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.code === 'Space') {
        if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return;
        if (useRobot.getState().source === 'replay') return; // the replay bar owns Space then
        if (!s.active) return;
        e.preventDefault();
        if (s.preview.playing) s.setPreview({ playing: false });
        else s.setPreview({ playing: true });
        return;
      }
      if (e.key === 'Home' && s.active && !(e.target as HTMLElement | null)?.closest?.('[role="tablist"], [role="radiogroup"], ul')) {
        e.preventDefault();
        s.setPreview({ timeS: 0, playing: false });
        return;
      }
      if (e.key === 'Escape') {
        if (optimizerOpen()) closeOptimizer();
        else if (s.tool !== 'select') s.setTool('select');
        else if (s.selection.kind !== 'none') s.select({ kind: 'none' });
        return;
      }
      if (!e.shiftKey && key.length === 1 && TOOL_KEYS[key] && s.active && !optimizerOpen()) {
        const tool = TOOL_KEYS[key];
        const isPath = parseFileKey(s.active).kind === 'path';
        if (!isPath && PATH_ONLY_TOOLS.includes(tool)) return;
        if (!pageRef.current?.contains(document.activeElement) && document.activeElement !== document.body) return;
        e.preventDefault();
        s.setTool(tool);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pageRef]);
}

/** Opens the last location once per app session (project folders only; the robot may be off). */
let triedRestore = false;
function useRestoreLocation() {
  useEffect(() => {
    if (triedRestore) return;
    triedRestore = true;
    const s = useAutoBuilder.getState();
    if (s.location.kind !== 'none' || Object.keys(s.files).length) return;
    const last = lastLocation();
    if (last?.kind === 'project' && isElectron) void openLocation(last, { skipConfirm: true });
  }, []);
}

/** The marks of the robot's copies: compared once when the page opens and after each new connection. */
function useRobotMarks() {
  const link = useRobot((r) => robotLinkKey(r));
  useEffect(() => {
    const s = useAutoBuilder.getState();
    if (link && s.location.kind !== 'robot' && Object.keys(s.files).length) void refreshRobot({ quiet: true });
  }, [link]);
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < NARROW_PX : false));
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${NARROW_PX - 1}px)`);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

function Placeholder({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="ab-placeholder" role="status">
      <p className="ab-placeholder-title">{title}</p>
      <p className="ab-placeholder-hint">{hint}</p>
    </div>
  );
}

/** A folder path that wraps after a separator, never inside a folder name (a word longer than the line still breaks). */
function BreakablePath({ path }: { path: string }) {
  return (
    <span className="ab-option-path mono" title={path}>
      {path.split(/(?<=[\\/])/).map((part, i) => (
        <Fragment key={i}>
          {part}
          {/[\\/]$/.test(part) && <wbr />}
        </Fragment>
      ))}
    </span>
  );
}

/** First run: nothing open yet. */
function FirstRun() {
  const [projectDir] = useProjectDir();
  const connected = useRobot((r) => r.status === 'connected' && r.source === 'live');
  const { noLibrary } = useNotConnectedText('its autos');
  const busy = useAutoBuilder((s) => s.busy);
  const [root, setRoot] = useState<{ root: string; exists: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    projectRootInfo().then((r) => live && setRoot(r ? { root: r.root, exists: r.exists } : null));
    return () => {
      live = false;
    };
  }, [projectDir]);

  const createHere = async () => {
    if (!root) {
      const dir = await chooseProjectDir();
      if (!dir) return;
      const r = await projectRootInfo();
      if (!r) return;
      if (r.exists) await openProjectFolder();
      else await createProjectAt(r.root);
      return;
    }
    if (root.exists) await openProjectFolder();
    else await createProjectAt(root.root);
  };

  const examples = async () => {
    if (root?.exists) {
      if (!(await openProjectFolder())) return;
    } else await startUnsaved();
    addExamples();
  };

  return (
    <div className="ab-firstrun">
      <div className="page-header">
        <h1>Auto Builder</h1>
        <span className="page-sub">Draw paths on the field and chain them into autos.</span>
      </div>
      <div className="ab-firstrun-card">
        <div className="ab-firstrun-icon" aria-hidden>
          <AbIcon name="path" size={28} />
        </div>
        <h2 className="ab-firstrun-title">Build autos on the field</h2>
        <p className="ab-firstrun-hint">
          Shape each path with draggable curves, add named commands and waits, and preview the whole auto before the robot drives it. Files live in your robot
          project, so they ship with your code, and Send to robot updates them without a redeploy.
        </p>
        <div className="ab-firstrun-options">
          {isElectron && (
            <button type="button" className="ab-option" onClick={() => void createHere()} disabled={!!busy}>
              <span className="ab-option-icon" aria-hidden>
                <AbIcon name="folder" size={20} />
              </span>
              <span className="ab-option-text">
                <span className="ab-option-title">{root?.exists ? 'Open the project' : 'Create a project here'}</span>
                <span className="ab-option-hint">
                  {root ? (
                    <BreakablePath path={root.root} />
                  ) : (
                    'Choose your FTC project folder (the one with TeamCode); files go in TeamCode/src/main/assets/kinetic'
                  )}
                </span>
              </span>
            </button>
          )}
          <button type="button" className="ab-option" onClick={() => void openRobot()} disabled={!!busy || !connected} aria-describedby={connected ? undefined : 'ab-robot-off'}>
            <span className="ab-option-icon" aria-hidden>
              <AbIcon name="robot" size={20} />
            </span>
            <span className="ab-option-text">
              <span className="ab-option-title">Open from the robot</span>
              <span className="ab-option-hint" id="ab-robot-off">
                {connected
                  ? 'Edit the paths and autos stored on the robot'
                  : noLibrary
                    ? "The robot's code does not include the Kinetic library yet"
                    : 'Connect to the robot first'}
              </span>
            </span>
          </button>
          <button type="button" className="ab-option" onClick={() => void examples()} disabled={!!busy}>
            <span className="ab-option-icon" aria-hidden>
              <AbIcon name="sparkle" size={20} />
            </span>
            <span className="ab-option-text">
              <span className="ab-option-title">Start with example autos</span>
              <span className="ab-option-hint">Four paths and two autos for the red alliance to learn from and change</span>
            </span>
          </button>
        </div>
        {!isElectron && (
          <p className="ab-firstrun-note">Saving autos into your project folder needs the Kinetic desktop app. Here, open them from the robot or start without saving.</p>
        )}
        <div className="ab-firstrun-more">
          {isElectron && (
            <button type="button" className="btn small ghost" onClick={() => void openOtherFolder()} disabled={!!busy}>
              Open another folder…
            </button>
          )}
          <button type="button" className="btn small ghost" onClick={() => void startUnsaved()} disabled={!!busy}>
            Start without saving yet
          </button>
          <button type="button" className="btn small ghost" onClick={() => void openDoc('auto-builder.md', 'run-it-on-the-robot')}>
            How the robot runs autos
          </button>
          <button type="button" className="btn small ghost" onClick={() => void openDoc('autos-field.md', 'how-autos-fit-together')}>
            How autos fit together
          </button>
        </div>
      </div>
    </div>
  );
}

/** A location is open but it has no paths or autos yet. */
function EmptyProject() {
  return (
    <div className="ab-empty-overlay">
      <div className="ab-empty-card" role="region" aria-label="Get started">
        <p className="ab-empty-title">No paths yet</p>
        <p className="ab-empty-hint">Start with a path: two waypoints you can drag, then add more by double-clicking the field.</p>
        <div className="ab-empty-actions">
          <button type="button" className="btn small primary" onClick={() => void newFile('path')}>
            <AbIcon name="plus" />
            New path
          </button>
          <button type="button" className="btn small" onClick={() => addExamples()}>
            <AbIcon name="sparkle" />
            Add example autos
          </button>
        </div>
      </div>
    </div>
  );
}

export function AutoBuilderPage() {
  const pageRef = useRef<HTMLDivElement>(null);
  const location = useAutoBuilder((s) => s.location);
  const fileCount = useAutoBuilder((s) => Object.keys(s.files).length);
  const hasActive = useAutoBuilder((s) => s.active !== null);
  const dialog = useAutoBuilder((s) => s.dialog);
  const setDialog = useAutoBuilder((s) => s.setDialog);
  const projectDirty = useAutoBuilder((s) => s.projectEntry.dirty && s.projectEntry.savedJson !== null);
  const narrow = useNarrow();
  const [browserPref, setBrowserPref] = useState<boolean>(() => {
    try {
      return localStorage.getItem(BROWSER_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [browserOverlay, setBrowserOverlay] = useState(false);
  const browserOpen = narrow ? browserOverlay : browserPref;
  const drawerRef = useRef<HTMLElement>(null);
  // The overlay file list (narrow windows) takes the focus when it opens and closes with Escape, giving the focus
  // back to the File list button, so keyboard users never work behind it.
  useEffect(() => {
    if (narrow && browserOverlay) drawerRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [narrow, browserOverlay]);
  const closeDrawer = () => {
    setBrowserOverlay(false);
    pageRef.current?.querySelector<HTMLElement>('.ab-toolbar button[aria-label="File list"]')?.focus();
  };
  const toggleBrowser = () => {
    if (narrow) setBrowserOverlay((v) => !v);
    else {
      const v = !browserPref;
      setBrowserPref(v);
      try {
        localStorage.setItem(BROWSER_KEY, v ? '1' : '0');
      } catch {
        /* ignore */
      }
    }
  };

  useShortcuts(pageRef);
  useRestoreLocation();
  useRobotMarks();
  useEffect(() => startDraftKeeper(), []);
  useEffect(() => startFollowingDisk(), []);

  // Path-only tools make no sense on an auto.
  useEffect(
    () =>
      useAutoBuilder.subscribe((s, prev) => {
        if (s.active === prev.active || !s.active) return;
        if (parseFileKey(s.active).kind === 'auto' && PATH_ONLY_TOOLS.includes(s.tool)) s.setTool('select');
      }),
    [],
  );
  // Opening a file from the overlay browser closes it.
  useEffect(
    () =>
      useAutoBuilder.subscribe((s, prev) => {
        if (s.active !== prev.active && s.active) setBrowserOverlay(false);
      }),
    [],
  );
  // Open the first file when a location opens with files but nothing is active.
  useEffect(() => {
    const s = useAutoBuilder.getState();
    if (s.active || !fileCount) return;
    const entries = Object.entries(s.files) as [keyof typeof s.files, DocEntry][];
    const firstAuto = entries.filter(([, e]) => e.kind === 'auto').sort((a, b) => a[1].name.localeCompare(b[1].name))[0];
    const firstPath = entries.filter(([, e]) => e.kind === 'path').sort((a, b) => a[1].name.localeCompare(b[1].name))[0];
    const pick = firstAuto ?? firstPath;
    if (pick) s.setActive(pick[0]);
  }, [fileCount, location]);

  const started = useShell((s) => s.started);
  const importOpen = useImportRequest((s) => !!s.sources);
  const exportOpen = useExportRequest((s) => s.open);
  const firstRun = !started && location.kind === 'none' && fileCount === 0 && !projectDirty;

  if (firstRun) {
    return (
      <div className="ab-page page fill" ref={pageRef}>
        <FirstRun />
        <ConflictHost />
      </div>
    );
  }

  return (
    <div className={`ab-page page fill${narrow ? ' ab-narrow' : ''}${browserOpen ? ' ab-browser-open' : ' ab-browser-closed'}`} ref={pageRef}>
      <Toolbar onToggleBrowser={toggleBrowser} browserOpen={browserOpen} browserCollapsible />
      <div className="ab-main">
        {browserOpen && (
          <>
            {narrow && <div className="ab-scrim" onClick={() => setBrowserOverlay(false)} aria-hidden />}
            <aside
              className="ab-col-browser"
              ref={drawerRef}
              onKeyDown={(e) => {
                if (!narrow || e.key !== 'Escape' || e.defaultPrevented) return;
                e.preventDefault();
                closeDrawer();
              }}
            >
              <Browser id="ab-browser" />
            </aside>
          </>
        )}
        <section className="ab-col-canvas" aria-label="Field editor">
          <FieldEditorSlot
            className="ab-field-editor"
            fallback={<Placeholder title="The field editor is not available" hint="Paths and autos can still be edited in the panel on the right." />}
          />
          {fileCount === 0 && <EmptyProject />}
          {fileCount > 0 && !hasActive && (
            <div className="ab-empty-overlay ab-empty-soft">
              <div className="ab-empty-card">
                <p className="ab-empty-title">Choose a path or an auto</p>
                <p className="ab-empty-hint">Pick one in the file list to edit it on the field.</p>
              </div>
            </div>
          )}
        </section>
        <aside className="ab-col-inspector" aria-label="Inspector">
          <InspectorSlot fallback={<Placeholder title="The inspector is not available" hint="Use the field to edit." />} />
        </aside>
      </div>
      <Timeline />
      {dialog?.kind === 'project' && (
        <ProjectSettingsDialogSlot open tab={dialog.tab} onTab={(tab) => setDialog({ kind: 'project', tab })} onClose={() => setDialog(null)} />
      )}
      <ConflictHost />
      {importOpen && <ImportDialogSlot />}
      {exportOpen && <ExportDialogSlot />}
    </div>
  );
}

export default AutoBuilderPage;
