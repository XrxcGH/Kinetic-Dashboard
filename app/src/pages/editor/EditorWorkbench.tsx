// The Code Editor workbench (loaded on first visit): an activity bar (Explorer, Search, Outline, Problems), the side
// panel, editor tabs with the editor or a preview, an Output panel for Check and Build, and a status bar.
// Shortcuts: Ctrl+P go to file, Ctrl+S save, Ctrl+Alt+S save all, Ctrl+W close tab, Ctrl+Shift+E / F / O / M side
// panels, Ctrl+F9 Check (compile, like Android Studio's Make), Ctrl+Shift+B Build, F12 or Ctrl+click go to definition,
// Ctrl+F find, Ctrl+H replace, Ctrl+G go to line, Ctrl+/ comment, Alt+Up/Down move a line, Ctrl+D next match.  On a
// Mac, Command replaces Ctrl, and the keys that clash with macOS follow VS Code on the Mac (editorKeys.ts lists them).
import { Fragment, useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { native, ipcErrorText } from '../../lib/ipc';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { setAppSetting, useAppSetting, useProjectDir } from '../../lib/appSettings';
import { navigate } from '../../lib/nav';
import { notify } from '../../components/toast';
import { Icon, type IconName } from '../../components/icons';
import { EmptyState } from '../../components/pageKit';
import { PopupMenu, type MenuEntry } from '../../components/Menu';
import type { ToolsInfo } from '@shared/ipc';
import { runJob, useCode } from '../code/codeStore';
import { Console } from '../code/Console';
import { useBuildOptions, type Ctx } from '../code/shared';
import { CodeView, type CursorInfo } from './CodeView';
import { FileTree, fileIcon } from './FileTree';
import { MarkdownPreview } from './MarkdownPreview';
import { ImageView } from './ImageView';
import { QuickOpen } from './QuickOpen';
import { OutlinePanel, ProblemsPanel, SearchPanel, problemCounts, useProblems } from './SidePanels';
import {
  askDrafts, baseName, closeAll, closeFile, currentText, docs, focusEditor, normPath, openFile, readCompileJob, reloadChangedFiles, saveAll, saveFile,
  toggleSvgText, useEditor, withAutoSavePaused, type MdMode,
} from './editorStore';
import { askChoice, modalOpen } from '../../components/Modal';
import { indexProject } from './projectFiles';
import { crumbParts } from './editorLogic';
import { LANG_LABEL, langOf } from './cm/languages';
import { findDefinition, type ProjectIndex } from './lang/projectIndex';
import { editorKeyAction, editorKeys } from './editorKeys';
import { IS_MAC, shortcutLabel, showInFolderLabel } from '../../lib/platform';
import './editor.css';
import './preview.css';

type Side = 'explorer' | 'search' | 'outline' | 'problems';
const SIDE_TITLE: Record<Side, string> = { explorer: 'Explorer', search: 'Search', outline: 'Outline', problems: 'Problems' };
/** The project folder the workbench last showed (the tabs' project), to notice a folder change between visits. */
let lastRoot: string | null = null;
const MD_MODES: readonly MdMode[] = ['edit', 'split', 'preview'];
const MD_MODE_LABEL: Record<MdMode, string> = { edit: 'Edit', split: 'Split', preview: 'Document' };
const CHECK_TASK = ':TeamCode:compileDebugJavaWithJavac';
/** The shortcut labels, for this platform (written the Windows way; shown through shortcutLabel). */
const KEYS = editorKeys();
/** "Explorer (Ctrl+Shift+E)", in this platform's form. */
const withKey = (text: string, keys: string) => `${text} (${shortcutLabel(keys)})`;

export default function EditorWorkbench() {
  const [dir, setDir] = useProjectDir();
  if (!dir) return <NoProject setDir={setDir} />;
  return <Workbench key={dir} root={dir} />;
}

function NoProject({ setDir }: { setDir(d: string): void }) {
  return (
    <div className="fade-in ed-pad">
      <header className="page-header">
        <h1>Code Editor</h1>
        <span className="page-sub">Edit, check, and build your robot code without Android Studio.</span>
      </header>
      <div className="panel">
        <EmptyState icon="code" title="Open your project first">
          Choose the FTC project folder (the one with TeamCode), or get it from GitHub or the robot on Code &amp; Deploy.
          <div className="cd-actions" style={{ justifyContent: 'center', marginTop: 12 }}>
            <button
              className="btn primary"
              onClick={async () => {
                const d = await native.dialog.openFolder('Choose your FTC project folder (the one with TeamCode)');
                if (d) setDir(d);
              }}
            >
              <Icon name="folder" /> Choose folder…
            </button>
            <button className="btn" onClick={() => navigate('code')}>
              <Icon name="download" /> Get code on Code &amp; Deploy
            </button>
          </div>
        </EmptyState>
      </div>
    </div>
  );
}

function Workbench({ root }: { root: string }) {
  const open = useEditor((s) => s.open);
  const active = useEditor((s) => s.active);
  const compileAt = useEditor((s) => s.compileAt);
  const mdMode = useEditor((s) => s.mdMode);
  const treeVersion = useEditor((s) => s.treeVersion);
  const diskVersion = useEditor((s) => s.diskVersion);
  const jobStatus = useCode((s) => s.status);
  const jobTitle = useCode((s) => s.title);
  const codeVersion = useCode((s) => s.version);
  const pipeline = useCode((s) => s.pipelineRunning);

  const [side, setSide] = useAppSetting<Side>('editorSide', 'explorer');
  const [sideOpen, setSideOpen] = useAppSetting<boolean>('editorSideOpen', true);
  const [sideWidth, setSideWidth] = useAppSetting<number>('editorSideWidth', 280);
  const [expandedByRoot, setExpandedByRoot] = useAppSetting<Record<string, string[]>>('editorExpanded', {});
  const [showHidden, setShowHidden] = useAppSetting<boolean>('editorShowHidden', false);
  const [wrap, setWrap] = useAppSetting<boolean>('editorWrap', false);
  const [autoSave, setAutoSave] = useAppSetting<boolean>('editorAutoSave', false);
  const [fontSize, setFontSize] = useAppSetting<number>('editorFontSize', 13.5);
  const [outputOpen, setOutputOpen] = useAppSetting<boolean>('editorOutputOpen', false);
  const [quick, setQuick] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  const [cursor, setCursor] = useState<CursorInfo | null>(null);
  // Text changes (not cursor moves), settled for 300 ms: the live checks in Problems and the Outline follow this.  Read
  // with a store subscription, not a hook, so a keystroke does not re-render the whole workbench (only the Markdown
  // preview follows every key: LivePreview below).
  const savedVersion = useEditor((s) => s.savedVersion);
  const [lintSeq, setLintSeq] = useState(() => useEditor.getState().edits);
  useEffect(() => {
    let t: number | undefined;
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.edits === prev.edits) return;
      window.clearTimeout(t);
      t = window.setTimeout(() => setLintSeq(s.edits), 300);
    });
    return () => {
      unsub();
      window.clearTimeout(t);
    };
  }, []);
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const [tools, setTools] = useState<ToolsInfo | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const index = useRef<ProjectIndex | null>(null);

  const expanded = expandedByRoot[root] ?? [];
  const setExpanded = (v: string[]) => setExpandedByRoot({ ...expandedByRoot, [root]: v });
  const opts = useBuildOptions({ tools, online } as Ctx);
  const busy = jobStatus === 'running' || pipeline;
  const activeFile = open.find((f) => active && normPath(f.path) === normPath(active)) ?? null;
  const problems = useProblems(lintSeq + diskVersion);
  const counts = problemCounts(problems);

  // Tools (for the JDK), the internet check (offline Gradle), and the project index.
  useEffect(() => {
    native.tools.detect().then(setTools, () => setTools(null));
    native.app.checkInternet().then(setOnline, () => setOnline(false));
  }, []);
  // Rebuilt after a save too.  Runs can overlap (a Check end bumps codeVersion and compileAt), so only the newest run's
  // index is kept.
  const indexGen = useRef(0);
  const reindex = useCallback(() => {
    const gen = ++indexGen.current;
    indexProject(root).then(
      (i) => {
        if (gen === indexGen.current) index.current = i;
      },
      () => undefined,
    );
  }, [root]);
  useEffect(reindex, [reindex, treeVersion, codeVersion, compileAt]);
  // After saves, once they settle: with auto save on, a save comes after every pause in typing, and each index run
  // reads up to 800 Java files over IPC.
  useEffect(() => {
    if (!savedVersion) return;
    const t = window.setTimeout(reindex, 1500);
    return () => clearTimeout(t);
  }, [reindex, savedVersion]);

  // Tabs of the previous project (the folder changed on Code & Deploy since they were opened): they would be linted
  // against this project, saved by Check and Build before compiling this one, and auto saved.  Clean ones close;
  // unsaved ones are saved or discarded on the student's say (Cancel keeps them open).  Their compiler messages go.
  // Only when the folder really changed, and only the old folder's files (a file opened from elsewhere stays).
  useEffect(() => {
    const prevRoot = lastRoot;
    lastRoot = root;
    if (!prevRoot || normPath(prevRoot) === normPath(root)) return;
    const under = (dir: string) => {
      const base = normPath(dir).replace(/\\+$/, '') + '\\';
      return (p: string) => normPath(p).startsWith(base);
    };
    const inRoot = under(root);
    const inPrev = under(prevRoot);
    const outside = useEditor.getState().open.filter((f) => inPrev(f.path) && !inRoot(f.path));
    const dropCompile = () =>
      useEditor.setState((s) => {
        const compile = Object.fromEntries(Object.entries(s.compile).filter(([k]) => !inPrev(k) || inRoot(k)));
        return Object.keys(compile).length === Object.keys(s.compile).length ? {} : { compile };
      });
    dropCompile();
    if (!outside.length) return;
    // Not cancelled on unmount: it only acts on the store, and lastRoot already moved on (a second run returns early).
    void (async () => {
      const dirty = outside.filter((f) => f.dirty);
      if (dirty.length) {
        const pick = await withAutoSavePaused(() =>
          askChoice({
            title: `Unsaved files from another project`,
            message: `${dirty.map((f) => baseName(f.path)).join(', ')} ${dirty.length === 1 ? 'is' : 'are'} from a different project folder than ${baseName(root)}. Save ${dirty.length === 1 ? 'it' : 'them'} and close, or close without saving?`,
            choices: [
              { id: 'save', label: 'Save and close' },
              { id: 'discard', label: 'Close without saving', danger: true },
            ],
          }),
        );
        if (pick == null) return;
        if (pick === 'save') {
          let ok = true;
          for (const f of dirty) ok = (await saveFile(f.path)) && ok;
          if (!ok) return;
        }
      }
      useEditor.setState((s) => {
        const closing = s.open.filter((f) => outside.some((o) => normPath(o.path) === normPath(f.path)));
        for (const f of closing) docs.delete(normPath(f.path));
        const open = s.open.filter((f) => !closing.includes(f));
        const active = s.active && !open.some((f) => normPath(f.path) === normPath(s.active!)) ? (open[0]?.path ?? null) : s.active;
        return { open, active, reveal: null };
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  // Unsaved text that an earlier run left (a Windows shutdown, a crash).
  useEffect(() => void askDrafts(root), []);

  // First visit: open the TeamCode package so the team's OpModes are one click away.
  useEffect(() => {
    if (expandedByRoot[root]) return;
    (async () => {
      const chain = ['TeamCode', 'TeamCode/src', 'TeamCode/src/main', 'TeamCode/src/main/java', 'TeamCode/src/main/java/org', 'TeamCode/src/main/java/org/firstinspires', 'TeamCode/src/main/java/org/firstinspires/ftc', 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode'];
      const sepc = root.includes('\\') ? '\\' : '/';
      const found: string[] = [];
      for (const c of chain) {
        const p = root + sepc + c.split('/').join(sepc);
        if (await native.fs.exists(p)) found.push(p);
        else break;
      }
      setExpandedByRoot({ ...expandedByRoot, [root]: found });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  // Files changed outside Kinetic (git pull, Write to code, another editor): reload the clean ones.
  useEffect(() => {
    const onFocus = () => void reloadChangedFiles();
    window.addEventListener('focus', onFocus);
    void reloadChangedFiles();
    return () => window.removeEventListener('focus', onFocus);
  }, [codeVersion]);

  // editorStore reads the compiler messages of every Check or Build as it ends (also one on Code & Deploy).  A job
  // that ended before the editor first loaded is read here.
  // Only this project's files: that job may have built another folder (chosen before the folder changed).
  useEffect(() => {
    const c = useCode.getState();
    const at = useEditor.getState().compileAt;
    if (c.endedAt && (at == null || c.endedAt > at)) readCompileJob(root);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A Check run here: say how it went, and open Problems and the first error.
  const lastStatus = useRef(jobStatus);
  useEffect(() => {
    const was = lastStatus.current;
    lastStatus.current = jobStatus;
    if (was === 'running' && (jobStatus === 'ok' || jobStatus === 'fail') && jobTitle === 'Check') {
      const diags = Object.values(useEditor.getState().compile).flat();
      const errors = diags.filter((d) => d.severity === 'error').length;
      if (jobStatus === 'ok') notify(diags.length ? `Compiles, with ${diags.length} warning${diags.length === 1 ? '' : 's'}.` : 'Compiles with no errors.', 'ok');
      else if (errors) {
        notify(`${errors} compile error${errors === 1 ? '' : 's'}: see Problems.`, 'err');
        setSide('problems');
        setSideOpen(true);
        const first = diags.find((d) => d.severity === 'error');
        if (first) void openFile(first.file, { line: first.line, column: first.column });
      } else notify('Check failed before compiling: see Output.', 'err');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobStatus]);

  // Auto save: a second after the last text change (cursor moves and focus changes do not count, so a question about
  // a file changed on disk is never asked again just because the dialog took the focus).  A store subscription, so
  // keystrokes do not re-render the workbench.  saveAll(true) skips while a discard question is open, and bumps
  // autoSaveRetry when that question ends.  Leaving the page (pages unmount) saves a pending change at once, so a Build
  // on Code & Deploy right after typing is not missing it.
  useEffect(() => {
    if (!autoSave) return;
    let t: number | undefined;
    const arm = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        t = undefined;
        void saveAll(true);
      }, 1000);
    };
    if (useEditor.getState().open.some((f) => f.dirty)) arm();
    const unsub = useEditor.subscribe((s, prev) => {
      // A text change, a file turning unsaved (the editor may patch dirty after it bumps edits), or a skipped save.
      if ((s.edits !== prev.edits || s.open !== prev.open || s.autoSaveRetry !== prev.autoSaveRetry) && s.open.some((f) => f.dirty)) arm();
    });
    return () => {
      unsub();
      const pending = t != null;
      window.clearTimeout(t);
      if (pending && useEditor.getState().open.some((f) => f.dirty)) void saveAll(true);
    };
  }, [autoSave]);

  const check = async () => {
    if (busy || !opts.jdk) return;
    if (!(await saveAll())) return;
    setOutputOpen(true);
    try {
      await runJob('Check', () => native.build.start({ dir: root, jdk: opts.jdk || undefined, offline: opts.offline, task: CHECK_TASK }));
    } catch (e) {
      notify(ipcErrorText(e), 'err', { title: 'Could not start the check' });
    }
  };
  const build = async () => {
    if (busy || !opts.jdk) return;
    if (!(await saveAll())) return;
    setOutputOpen(true);
    try {
      await runJob('Build', () => native.build.start({ dir: root, jdk: opts.jdk || undefined, offline: opts.offline }));
    } catch (e) {
      notify(ipcErrorText(e), 'err', { title: 'Could not start the build' });
    }
  };
  const deploy = async () => {
    if (!(await saveAll())) return;
    void setAppSetting('codeShipTab', 'deploy');
    navigate('code');
  };

  const goToDefinition = useCallback(
    (word: string) => {
      const idx = index.current;
      const hits = idx ? findDefinition(idx, word, active ?? undefined) : [];
      if (hits.length) void openFile(hits[0].path, { line: hits[0].line });
      else notify(`No definition of ${word} found in the project (SDK classes have no source here).`, 'info');
    },
    [active],
  );

  const showSide = (s: Side) => {
    if (sideOpen && side === s) setSideOpen(false);
    else {
      setSide(s);
      setSideOpen(true);
      if (s === 'search') setSearchFocus((n) => n + 1);
    }
  };

  // Page-wide shortcuts (the editor handles its own, like Ctrl+F).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // CodeMirror handled it (its keymaps prevent the default but let the event bubble): never run a second action.
      // Nothing runs behind a dialog or Quick Open either: Check or Build would save the edits a "Close without
      // saving" or Delete question is about to discard, and Ctrl+W or Ctrl+P would stack more dialogs.
      if (e.defaultPrevented || modalOpen() || quick) return;
      // Ctrl on Windows, Command on a Mac (editorKeys.ts has the Mac keys that differ).
      const action = editorKeyAction(e);
      if (action === 'quickOpen') setQuick(true);
      // A file with no changes is not written (only re-read if it changed on disk).
      else if (action === 'save') void (activeFile && (activeFile.dirty ? saveFile(activeFile.path) : reloadChangedFiles()));
      else if (action === 'saveAll') void saveAll();
      else if (action === 'closeTab') void (active && closeFile(active));
      else if (action === 'explorer') showSide('explorer');
      else if (action === 'search') {
        setSide('search');
        setSideOpen(true);
        setSearchFocus((n) => n + 1);
      } else if (action === 'outline') showSide('outline');
      else if (action === 'problems') showSide('problems');
      else if (action === 'build') void build();
      else if (action === 'check') void check();
      else if (action === 'output') setOutputOpen(!outputOpen);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Side panel width: drag the divider (or use arrow keys on it).
  const startResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = sideWidth;
    const move = (ev: MouseEvent) => setSideWidth(Math.min(560, Math.max(200, w0 + ev.clientX - x0)));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const tabItems = (path: string): MenuEntry[] => [
    { label: 'Close', shortcut: KEYS.closeTab, onSelect: () => void closeFile(path) },
    { label: 'Close others', onSelect: () => void closeAll(path) },
    { label: 'Close all', onSelect: () => void closeAll() },
    { kind: 'sep' },
    { label: 'Copy path', icon: <Icon name="copy" size={14} />, onSelect: () => void navigator.clipboard.writeText(path) },
    { label: showInFolderLabel(), icon: <Icon name="external" size={14} />, onSelect: () => void native.shell.showItemInFolder(path) },
  ];

  const activities: [Side, string, IconName, number | null][] = [
    ['explorer', withKey('Explorer', KEYS.explorer), 'folder', null],
    ['search', withKey('Search', KEYS.search), 'search', null],
    ['outline', withKey('Outline', KEYS.outline), 'list', null],
    ['problems', withKey('Problems', KEYS.problems), 'alert', counts.errors + counts.warnings || null],
  ];

  const md: MdMode = (activeFile && mdMode[normPath(activeFile.path)]) || 'split';
  const setMd = (m: MdMode) => activeFile && useEditor.setState((s) => ({ mdMode: { ...s.mdMode, [normPath(activeFile.path)]: m } }));
  const lang = activeFile ? langOf(activeFile.path) : null;
  const showsText = !!activeFile && (activeFile.kind === 'text' || (activeFile.kind === 'markdown' && md !== 'preview') || (activeFile.kind === 'image' && activeFile.asText));
  const fileProblems = activeFile ? problemCounts(problems, activeFile.path) : { errors: 0, warnings: 0 };
  const onCursor = useCallback((c: CursorInfo) => setCursor(c), []);

  const crumbs = activeFile ? crumbParts(root, activeFile.path) : [];

  return (
    <div className="ed-page fade-in" style={{ ['--ed-font-size' as string]: `${fontSize}px` }}>
      <header className="page-header ed-header">
        <h1>Code Editor</h1>
        <span className="page-sub ed-root" title={root}>
          {baseName(root)}
        </span>
        <div className="toolbar">
          <button className="btn" onClick={() => setQuick(true)} title={withKey('Go to a file by name', KEYS.goToFile)}>
            <Icon name="search" /> Go to file
          </button>
          <button className="btn" onClick={() => void (active && saveFile(active))} disabled={!activeFile?.dirty} title={withKey('Save this file', KEYS.save)}>
            <Icon name="save" /> Save
          </button>
          <button className="btn" onClick={() => void check()} disabled={busy || !opts.jdk} title={opts.jdk ? withKey('Save, then compile the Java code to find errors without building the app', KEYS.check) : 'Install JDK 17 first'}>
            <Icon name="check" /> Check
          </button>
          <button className="btn" onClick={() => void build()} disabled={busy || !opts.jdk} title={opts.jdk ? withKey('Save, then build the APK', KEYS.build) : 'Install JDK 17 first'}>
            <Icon name="box" /> Build
          </button>
          <button className="btn go" onClick={() => void deploy()} disabled={busy} title="Save, then open Deploy on Code & Deploy (Build & Deploy installs it on the robot)">
            <Icon name="rocket" /> Deploy…
          </button>
        </div>
      </header>

      <div className="ed-shell panel">
        <nav className="ed-activity" aria-label="Editor panels">
          {activities.map(([id, label, icon, badge]) => (
            <button
              key={id}
              type="button"
              className={`ed-activity-btn ${sideOpen && side === id ? 'active' : ''}`}
              aria-pressed={sideOpen && side === id}
              aria-label={label + (badge ? `, ${badge}` : '')}
              title={label}
              onClick={() => showSide(id)}
            >
              <Icon name={icon} size={18} />
              {badge ? <span className={`ed-activity-badge ${counts.errors ? 'err' : 'warn'}`}>{badge > 99 ? '99+' : badge}</span> : null}
            </button>
          ))}
        </nav>

        {sideOpen && (
          // Named with the visible title (not the internal id).
          <aside className="ed-side" style={{ width: sideWidth }} aria-label={SIDE_TITLE[side]}>
            <div className="ed-side-head">
              <span className="ed-side-title">{SIDE_TITLE[side]}</span>
              <span className="spacer" />
              {side === 'explorer' && (
                <>
                  <button
                    className={`btn ghost small icon-only ${showHidden ? 'on' : ''}`}
                    aria-pressed={showHidden}
                    onClick={() => setShowHidden(!showHidden)}
                    title={showHidden ? 'Hide build folders, tool folders, and Java crash logs' : 'Show build folders, tool folders, and Java crash logs'}
                    aria-label="Show build and tool folders"
                  >
                    <Icon name="eye" size={14} />
                  </button>
                  <button className="btn ghost small icon-only" onClick={() => setExpanded([])} title="Collapse all folders" aria-label="Collapse all folders">
                    <Icon name="collapse" size={14} />
                  </button>
                  <button
                    className="btn ghost small icon-only"
                    onClick={() => useEditor.setState((s) => ({ treeVersion: s.treeVersion + 1 }))}
                    title="Reload the file list"
                    aria-label="Reload the file list"
                  >
                    <Icon name="refresh" size={14} />
                  </button>
                </>
              )}
            </div>
            {side === 'explorer' && <FileTree root={root} showHidden={showHidden} expanded={expanded} setExpanded={setExpanded} />}
            {side === 'search' && <SearchPanel root={root} focusSeq={searchFocus} />}
            {side === 'outline' && <OutlinePanel tick={lintSeq + diskVersion} />}
            {side === 'problems' && <ProblemsPanel problems={problems} root={root} compileAt={compileAt} />}
          </aside>
        )}
        {sideOpen && (
          <div
            className="ed-splitter"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the side panel"
            aria-valuenow={sideWidth}
            aria-valuemin={200}
            aria-valuemax={560}
            tabIndex={0}
            onMouseDown={startResize}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') setSideWidth(Math.max(200, sideWidth - 20));
              else if (e.key === 'ArrowRight') setSideWidth(Math.min(560, sideWidth + 20));
              else return;
              e.preventDefault();
            }}
          />
        )}

        <section className="ed-main" aria-label="Editor">
          {open.length > 0 && (
            <div className="ed-tabs" role="tablist" aria-label="Open files">
              {open.map((f, i) => {
                const isActive = !!active && normPath(active) === normPath(f.path);
                const name = baseName(f.path);
                const dup = open.filter((o) => baseName(o.path) === name).length > 1;
                return (
                  // The visual tab: the role="tab" element and its close button are siblings inside it.
                  <div
                    key={f.path}
                    role="presentation"
                    className={`ed-tab ${isActive ? 'active' : ''} ${f.dirty ? 'dirty' : ''}`}
                    title={f.path}
                    onClick={() => {
                      useEditor.setState({ active: f.path });
                      focusEditor(f.path);
                    }}
                    onAuxClick={(e) => e.button === 1 && void closeFile(f.path)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setTabMenu({ x: e.clientX, y: e.clientY, path: f.path });
                    }}
                  >
                    <div
                      role="tab"
                      id={`ed-tab-${i}`}
                      className="ed-tab-label"
                      aria-selected={isActive}
                      aria-controls="ed-content"
                      aria-keyshortcuts={IS_MAC ? 'Backspace Delete' : 'Delete'}
                      tabIndex={isActive ? 0 : -1}
                      onKeyDown={(e) => {
                        // Arrow keys, Home, and End move through the tabs (the focus stays in the tab list); Delete closes
                        // (also Backspace on a Mac, whose Delete key is Backspace).
                        const list = e.currentTarget.closest('[role="tablist"]');
                        const n =
                          e.key === 'ArrowRight' ? open[(i + 1) % open.length]
                          : e.key === 'ArrowLeft' ? open[(i - 1 + open.length) % open.length]
                          : e.key === 'Home' ? open[0]
                          : e.key === 'End' ? open[open.length - 1]
                          : null;
                        if (n) {
                          useEditor.setState({ active: n.path });
                          requestAnimationFrame(() => (list?.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement | null)?.focus());
                          e.preventDefault();
                        } else if (e.key === 'Delete' || (IS_MAC && e.key === 'Backspace')) {
                          e.preventDefault();
                          // The focused tab goes away: the focus moves to the tab that is active now (or the
                          // welcome's Go to file button when none is left), never to the page body.
                          void closeFile(f.path).then(() =>
                            requestAnimationFrame(() => {
                              const tabs = list?.isConnected ? list : document.querySelector('.ed-tabs');
                              const t = tabs?.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement | null;
                              if (t) t.focus();
                              else (document.querySelector('#ed-content button') as HTMLElement | null)?.focus();
                            }),
                          );
                        }
                      }}
                    >
                      <Icon name={fileIcon(name)} size={13} />
                      <span className="ed-tab-name">
                        {name}
                        {dup && <span className="ed-tab-dir"> · {baseName(f.path.slice(0, -name.length - 1))}</span>}
                        {f.dirty && <span className="sr-only">, unsaved changes</span>}
                      </span>
                    </div>
                    {/* Pointer only, and hidden from assistive technology: a tablist may own only tabs, and keyboard
                        users close a tab with Delete or Ctrl+W (Backspace or Command+W on a Mac). */}
                    <span
                      className="ed-tab-close"
                      aria-hidden="true"
                      title={f.dirty ? `Unsaved changes: ${shortcutLabel(KEYS.save)} saves` : withKey('Close', KEYS.closeTab)}
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeFile(f.path);
                      }}
                    >
                      <span className="ed-tab-dot">●</span>
                      <Icon name="x" size={12} />
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {activeFile && (
            <div className="ed-crumbs">
              <span className="ed-crumb-path" title={activeFile.path}>
                {crumbs.map((c, i) => (
                  <span key={i} className={i === crumbs.length - 1 ? 'ed-crumb last' : 'ed-crumb'}>
                    {c}
                    {i < crumbs.length - 1 && <Icon name="chevron" size={10} />}
                  </span>
                ))}
              </span>
              <span className="spacer" />
              {activeFile.kind === 'markdown' && (
                <div className="seg ed-seg" role="radiogroup" aria-label="Markdown view" onKeyDown={(e) => rovingKeyDown(e, MD_MODES, md, setMd)}>
                  {MD_MODES.map((id, i) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={md === id}
                      tabIndex={rovingTabIndex(MD_MODES, md, i)}
                      className={md === id ? 'active' : ''}
                      onClick={() => setMd(id)}
                    >
                      {MD_MODE_LABEL[id]}
                    </button>
                  ))}
                </div>
              )}
              {activeFile.kind === 'image' && activeFile.asText && (
                <button className="btn small" onClick={() => void toggleSvgText(activeFile.path)}>
                  <Icon name="eye" size={14} /> View picture
                </button>
              )}
            </div>
          )}

          <div
            className={`ed-content ${activeFile?.kind === 'markdown' && md === 'split' ? 'split' : ''}`}
            id="ed-content"
            {...(activeFile ? { role: 'tabpanel', 'aria-labelledby': `ed-tab-${open.indexOf(activeFile)}` } : {})}
          >
            {!activeFile ? (
              <Welcome onQuick={() => setQuick(true)} />
            ) : (
              <>
                {showsText && (
                  <div className="ed-pane">
                    <CodeView path={activeFile.path} getIndex={() => index.current} onCursor={onCursor} onGoToDefinition={goToDefinition} wrap={wrap || activeFile.kind === 'markdown'} />
                  </div>
                )}
                {activeFile.kind === 'markdown' && md !== 'edit' && (
                  <div className="ed-pane">
                    <LivePreview path={activeFile.path} />
                  </div>
                )}
                {activeFile.kind === 'image' && !activeFile.asText && (
                  <div className="ed-pane">
                    <ImageView path={activeFile.path} version={diskVersion} onEditText={/\.svg$/i.test(activeFile.path) ? () => void toggleSvgText(activeFile.path) : undefined} />
                  </div>
                )}
              </>
            )}
          </div>

          {outputOpen && (
            <div className="ed-output">
              <Console height="100%" />
            </div>
          )}
        </section>
      </div>

      <footer className="ed-status" aria-label="Editor status">
        <button
          type="button"
          className="ed-status-item"
          onClick={() => showSide('problems')}
          title={withKey('Problems', KEYS.problems)}
          aria-label={`${counts.errors} error${counts.errors === 1 ? '' : 's'} and ${counts.warnings} warning${counts.warnings === 1 ? '' : 's'}: show Problems`}
        >
          <span className={counts.errors ? 'text-stop' : ''}>
            <Icon name="x" size={12} /> {counts.errors}
          </span>
          <span className={counts.warnings ? 'text-warn' : ''}>
            <Icon name="alert" size={12} /> {counts.warnings}
          </span>
        </button>
        <button type="button" className={`ed-status-item ${outputOpen ? 'on' : ''}`} onClick={() => setOutputOpen(!outputOpen)} aria-pressed={outputOpen} title={withKey('Show or hide the Output', KEYS.output)}>
          <Icon name="terminal" size={12} /> Output
          {jobStatus === 'running' && <span className="spinner" aria-hidden />}
          {jobStatus === 'running' && <span className="sr-only">{jobTitle} running</span>}
        </button>
        <span className="spacer" />
        {activeFile && showsText && cursor && (
          <span className="ed-status-item static">
            Ln {cursor.line}, Col {cursor.col}
            {cursor.selected ? ` (${cursor.selected} selected)` : ''}
          </span>
        )}
        {activeFile && fileProblems.errors + fileProblems.warnings > 0 && (
          <span className="ed-status-item static">
            {fileProblems.errors} error{fileProblems.errors === 1 ? '' : 's'}, {fileProblems.warnings} warning{fileProblems.warnings === 1 ? '' : 's'} here
          </span>
        )}
        {lang && <span className="ed-status-item static">{LANG_LABEL[lang]}</span>}
        <span className="ed-status-item static">Spaces: 4</span>
        <button type="button" className={`ed-status-item ${wrap ? 'on' : ''}`} aria-pressed={wrap} onClick={() => setWrap(!wrap)} title="Wrap long lines">
          <Icon name="wrap" size={12} /> Wrap
        </button>
        {/* The name stays "Auto save"; aria-pressed carries the state (the on / off word is only for sighted users). */}
        <button type="button" className={`ed-status-item ${autoSave ? 'on' : ''}`} aria-pressed={autoSave} aria-label="Auto save" onClick={() => setAutoSave(!autoSave)} title="Save each file a second after you stop typing">
          Auto save <span aria-hidden="true">{autoSave ? 'On' : 'Off'}</span>
        </button>
        <span className="ed-status-item static ed-font" role="group" aria-label="Editor text size">
          <button type="button" onClick={() => setFontSize(Math.max(10, fontSize - 1))} aria-label="Smaller text" title="Smaller text">
            A−
          </button>
          <span aria-live="polite">{Math.round(fontSize)}</span>
          <button type="button" onClick={() => setFontSize(Math.min(24, fontSize + 1))} aria-label="Larger text" title="Larger text">
            A+
          </button>
        </span>
      </footer>

      {quick && <QuickOpen root={root} onClose={() => setQuick(false)} />}
      {tabMenu && <PopupMenu x={tabMenu.x} y={tabMenu.y} items={tabItems(tabMenu.path)} onClose={() => setTabMenu(null)} label={baseName(tabMenu.path)} />}
    </div>
  );
}

/** The Markdown preview of the editor's current text: the one part of the workbench that follows every keystroke. */
function LivePreview({ path }: { path: string }) {
  useEditor((s) => s.edits);
  return <MarkdownPreview path={path} text={currentText(path) ?? ''} onOpenFile={(p) => void openFile(p)} />;
}

function Welcome({ onQuick }: { onQuick(): void }) {
  // Written the Windows way and shown in this platform's form (on a Mac: ⌘P, ⇧⌘F, ⌘B or ⌘F9, ...).
  const rows: [string, string][] = (
    [
      [KEYS.goToFile, 'Go to a file'],
      [KEYS.search, 'Search the project'],
      [KEYS.check, 'Check: compile and list errors'],
      [KEYS.build, 'Build the app'],
      ['Tab', 'Accept a suggestion, or indent'],
      // Tab indents inside the editor, so the way out must be told (WCAG 2.1.2).
      ['Esc', 'Then Tab leaves the editor'],
      [KEYS.tabFocus, 'Switch Tab between indenting and moving the focus'],
      [KEYS.definition, 'Go to a definition'],
      [KEYS.comment, 'Comment or uncomment lines'],
    ] as [string, string][]
  ).map(([k, v]) => [shortcutLabel(k), shortcutLabel(v)]);
  return (
    <div className="ed-welcome">
      <EmptyState icon="code" title="Open a file from the Explorer">
        Pick a file on the left, or press{' '}
        <kbd>{shortcutLabel(KEYS.goToFile)}</kbd>{' '}
        and type part of its name.
        <div className="cd-actions" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button className="btn primary" onClick={onQuick}>
            <Icon name="search" /> Go to file
          </button>
        </div>
      </EmptyState>
      <dl className="ed-keys">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>
              {k.split(' or ').map((key, i) => (
                <Fragment key={key}>
                  {i > 0 && ' or '}
                  <kbd>{key}</kbd>
                </Fragment>
              ))}
            </dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
