// Test Day: runs a markdown checklist (docs/TEST_DAY.md or any other) next to the live robot.
// Each "- [ ]" box gets Pass / Fail / Skip, notes, fill-in blanks, one-click OpMode buttons for the OpModes it names,
// live telemetry for the captions it quotes, and a Capture button that stores the robot's values as evidence.
// Results survive restarts (localStorage) and export as a markdown report into the project's docs/test-results folder.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { parseChecklist, type Checklist, type ChecklistItem } from './testday/parse';
import {
  clearSession, emptyResult, loadSession, reportMarkdown, saveSession, type ItemResult, type ItemStatus, type Session,
} from './testday/session';
import { useRobot } from '../robot/store';
import { batteryTopic, useBatteryVolts } from '../robot/selectors';
import { toNumber } from '../robot/history';
import { isElectron, native } from '../lib/ipc';
import { useProjectDir, chooseProjectDir } from '../lib/appSettings';
import { navigate } from '../lib/nav';
import { notify, notifyError } from '../components/toast';
import { askConfirm } from '../components/Modal';
import { browserDownload, fileStamp } from '../lib/files';
import { Icon, type IconName } from '../components/icons';
import { rovingKeyDown, rovingTabIndex, scrollBehavior } from '../lib/a11y';
import { dirOf, handleLink, inlineHtml, joinPath } from './testday/markdown';
import { AUTO_NAMES, HAS_BOX, PRACTICE_STEP_RE, starterChecklist } from './testday/starter';
import { ItemCard } from './testday/ItemCard';
import { LivePanel, matchTelemetry, telemetryText } from './testday/LivePanel';
import './testday/testday.css';

const TD_FILTERS = ['all', 'todo', 'fail'] as const;

const LAST_FILE_KEY = 'kinetic.testday.file';
/**
 * A starter checklist opened without a file (no project folder, or the save dialog cancelled): its text, kept for this
 * app run so it is still open after a visit to Practice Match, Drive Tuning, or Mechanisms from the toolbar.
 */
const UNSAVED_KEY = 'kinetic.testday.unsaved';

const FEATURES: { icon: IconName; text: string }[] = [
  { icon: 'check', text: 'Pass, Fail, and Skip on every step' },
  { icon: 'pencil', text: 'Notes and fill-in blanks' },
  { icon: 'play', text: 'One-click OpMode controls' },
  { icon: 'camera', text: 'Capture what the robot reported' },
];

/** CSS custom properties for the progress bar (the stops of its three segments). */
function barStops(pass: number, fail: number, skip: number, total: number): React.CSSProperties {
  const pct = (n: number) => `${(n / Math.max(total, 1)) * 100}%`;
  return { '--td-a': pct(pass), '--td-b': pct(pass + fail), '--td-c': pct(pass + fail + skip) } as React.CSSProperties;
}

export default function TestDayPage() {
  const [projectDir] = useProjectDir();
  const [file, setFile] = useState<string>(() => (sessionStorage.getItem(UNSAVED_KEY) != null ? '' : localStorage.getItem(LAST_FILE_KEY) || ''));
  const [source, setSource] = useState<string | null>(() => sessionStorage.getItem(UNSAVED_KEY));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'todo' | 'fail'>('all');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [candidates, setCandidates] = useState<string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  const list: Checklist | null = useMemo(() => (source ? parseChecklist(source) : null), [source]);

  // ------------------------------------------------------------------ loading
  const load = useCallback(async (path: string) => {
    if (!path) return;
    try {
      const text = await native.fs.readText(path);
      setSource(text);
      setFile(path);
      setLoadError(null);
      localStorage.setItem(LAST_FILE_KEY, path);
      sessionStorage.removeItem(UNSAVED_KEY);
    } catch (e) {
      setLoadError(`Cannot read ${path}: ${(e as Error).message}`);
    }
  }, []);

  // First visit: the project's docs/TEST_DAY.md (or TEST-DAY.md), else the last file used.  An unsaved starter
  // checklist does not stop this: once a project folder is chosen, the project's checklist opens, or the starter is
  // written to docs/TEST_DAY.md (no file is there) with its results, as its notice promised.
  useEffect(() => {
    if (!isElectron || (source && file)) return;
    (async () => {
      if (file && (await native.fs.exists(file).catch(() => false))) return load(file);
      if (!projectDir) return;
      for (const name of AUTO_NAMES) {
        const p = joinPath(projectDir, 'docs', name);
        if (await native.fs.exists(p).catch(() => false)) return load(p);
      }
      const unsaved = sessionStorage.getItem(UNSAVED_KEY);
      if (!unsaved) return;
      const target = joinPath(projectDir, 'docs', AUTO_NAMES[0]);
      try {
        // the results move with it: an unsaved checklist's session is stored under its title, a file's under its path
        const parsed = parseChecklist(unsaved);
        const results = loadSession(parsed.title, parsed);
        await native.fs.writeText(target, unsaved);
        saveSession({ ...results, file: target });
        await load(target);
        notify(`Saved the starter checklist as docs/${AUTO_NAMES[0]}.`, 'ok', {
          action: { label: 'Edit the file', onClick: () => void native.shell.openPath(target) },
        });
      } catch (e) {
        notifyError('Could not save the starter checklist', e);
      }
    })();
  }, [projectDir]);

  // Checklists in the project (markdown files with at least one "- [ ]" box), to switch quickly.  READMEs and other
  // docs without boxes are left out: they would open as "no checklist steps".
  useEffect(() => {
    if (!isElectron || !projectDir) return setCandidates([]);
    let alive = true;
    (async () => {
      const files = (await native.fs.findFiles(projectDir, '*.md')).filter((f) => !/[\\/](node_modules|build|\.git|\.gradle)[\\/]/.test(f)).slice(0, 300);
      const out: string[] = [];
      for (let i = 0; i < files.length && out.length < 60; i += 16) {
        const batch = files.slice(i, i + 16);
        const texts = await Promise.all(batch.map((f) => native.fs.readText(f).catch(() => '')));
        batch.forEach((f, j) => HAS_BOX.test(texts[j].slice(0, 64 * 1024)) && out.push(f));
      }
      if (alive) setCandidates(out.slice(0, 60));
    })().catch(() => alive && setCandidates([]));
    return () => {
      alive = false;
    };
  }, [projectDir]);

  // A starter checklist: written to docs/TEST_DAY.md in the project (never over an existing file), or, with no
  // project folder, saved where the user picks (or opened unsaved when they cancel).
  const createStarter = async () => {
    const st = useRobot.getState();
    const live = st.status === 'connected' && st.source === 'live';
    const text = starterChecklist(live ? st.opModes : [], live ? st.devices?.configName : undefined);
    const openUnsaved = () => {
      setSource(text);
      setFile('');
      sessionStorage.setItem(UNSAVED_KEY, text);
      setLoadError(null);
      notify('Starter checklist opened. It is not saved as a file yet; choose a project folder to keep it in docs/TEST_DAY.md.', 'info');
    };
    if (!isElectron) return openUnsaved();
    try {
      let target: string | null;
      if (projectDir) {
        target = joinPath(projectDir, 'docs', AUTO_NAMES[0]);
        if (await native.fs.exists(target).catch(() => false)) {
          notify(`docs/${AUTO_NAMES[0]} already exists, so it was opened instead.`, 'info');
          return load(target);
        }
      } else {
        target = await native.dialog.saveFile('Save the starter checklist', AUTO_NAMES[0], [{ name: 'Markdown', extensions: ['md'] }]);
        if (!target) return openUnsaved();
      }
      await native.fs.writeText(target, text);
      await load(target);
      const saved = target;
      notify(projectDir ? `Created docs/${AUTO_NAMES[0]}. Edit it to fit your robot.` : 'Checklist saved. Edit it to fit your robot.', 'ok', {
        action: { label: 'Edit the file', onClick: () => void native.shell.openPath(saved) },
      });
    } catch (e) {
      notifyError('Could not create the checklist', e);
    }
  };

  useEffect(() => {
    if (!list) return;
    const key = file || list.title;
    setSession(loadSession(key, list));
  }, [list, file]);

  useEffect(() => {
    if (session) saveSession(session);
  }, [session]);

  // Battery at the start of the session (first reading).
  const battery = useBatteryVolts();
  const robotConnected = useRobot((s) => s.status === 'connected' && s.source === 'live' && s.opModes.length > 0);
  useEffect(() => {
    if (session && typeof battery === 'number' && session.robot?.batteryStart == null) {
      setSession({ ...session, robot: { ...session.robot, batteryStart: battery } });
    }
  }, [battery, session]);

  const openFile = async () => {
    if (isElectron) {
      const p = await native.dialog.openFile('Open a markdown checklist', [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }]);
      if (p) await load(p);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,.markdown,.txt';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      setSource(await f.text());
      setFile(f.name);
    };
    input.click();
  };

  // ------------------------------------------------------------------ results
  const update = useCallback((id: string, patch: Partial<ItemResult>) => {
    setSession((s) => {
      if (!s) return s;
      const prev = s.results[id];
      const next = { ...prev, ...patch };
      if (patch.status && patch.status !== 'todo') next.doneAt = new Date().toISOString();
      if (patch.status === 'todo') delete next.doneAt;
      return { ...s, results: { ...s.results, [id]: next } };
    });
  }, []);

  const items = list?.items ?? [];
  const counts = useMemo(() => {
    const c = { pass: 0, fail: 0, skip: 0, todo: 0 };
    if (session) for (const it of items) c[session.results[it.id]?.status ?? 'todo']++;
    return c;
  }, [session, items]);
  const done = counts.pass + counts.fail + counts.skip;
  const nextTodo = useMemo(() => items.find((it) => (session?.results[it.id]?.status ?? 'todo') === 'todo')?.id ?? null, [items, session]);

  const setStatus = useCallback(
    (id: string, status: ItemStatus) => {
      update(id, { status });
      if (status === 'pass' || status === 'skip') {
        // Move the focus to the next open box, like ticking a paper list.
        const idx = items.findIndex((i) => i.id === id);
        const next = items.slice(idx + 1).find((i) => (session?.results[i.id]?.status ?? 'todo') === 'todo');
        if (next) {
          setSelected(next.id);
          requestAnimationFrame(() => document.getElementById(`td-${next.id}`)?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() }));
        }
      }
    },
    [items, session, update],
  );

  // Keyboard: P pass, F fail, S skip, U undo (back to not done), J / K next / previous, C capture.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (!selected || e.ctrlKey || e.metaKey || e.altKey) return;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const idx = items.findIndex((i) => i.id === selected);
      const k = e.key.toLowerCase();
      if (k === 'p') setStatus(selected, 'pass');
      else if (k === 'f') setStatus(selected, 'fail');
      else if (k === 's') setStatus(selected, 'skip');
      else if (k === 'u') update(selected, { status: 'todo' });
      else if (k === 'j' || k === 'arrowdown') {
        const n = items[Math.min(idx + 1, items.length - 1)];
        if (n) {
          setSelected(n.id);
          document.getElementById(`td-${n.id}`)?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
        }
      } else if (k === 'k' || k === 'arrowup') {
        const n = items[Math.max(idx - 1, 0)];
        if (n) {
          setSelected(n.id);
          document.getElementById(`td-${n.id}`)?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
        }
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, items, setStatus, update]);

  const capture = useCallback(
    (id: string, phrases: string[]) => {
      const tel = useRobot.getState().telemetry;
      const matched = matchTelemetry(tel?.items, phrases);
      const lines = matched.length ? matched : tel?.items ?? [];
      const st = useRobot.getState();
      const rawVolts = st.values[batteryTopic(st.topics)];
      const volts = typeof rawVolts === 'number' || typeof rawVolts === 'string' ? toNumber(rawVolts) : NaN;
      const head = [
        st.opModeState?.name && !st.opModeState.name.startsWith('$') ? `OpMode: ${st.opModeState.name} (${st.opModeState.state})` : 'OpMode: none',
        Number.isFinite(volts) ? `Battery: ${volts.toFixed(2)} V` : null,
      ].filter(Boolean) as string[];
      const text = [...head, ...(lines.length ? [telemetryText(lines)] : ['(no telemetry: connect to the robot and run the OpMode)'])].join('\n');
      setSession((s) => {
        if (!s) return s;
        const r = s.results[id];
        return { ...s, results: { ...s.results, [id]: { ...r, captures: [...r.captures, { at: new Date().toISOString(), text }] } } };
      });
      notify(matched.length ? `Captured ${matched.length} value${matched.length === 1 ? '' : 's'}` : 'Captured the whole telemetry screen', 'ok');
    },
    [],
  );

  // ------------------------------------------------------------------ export
  const exportReport = async () => {
    if (!session || !list) return;
    const s2: Session = {
      ...session,
      robot: {
        ...session.robot,
        batteryEnd: typeof battery === 'number' ? battery : session.robot?.batteryEnd,
        build: (() => {
          const b = useRobot.getState().hello?.build;
          return b?.commit ? `${b.branch ?? '?'}@${b.commit.slice(0, 7)}${b.dirty ? ' (uncommitted changes)' : ''}` : session.robot?.build;
        })(),
      },
    };
    setSession(s2);
    const md = reportMarkdown(s2, list);
    const name = `${fileStamp()}-${list.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'checklist'}.md`;
    try {
      if (isElectron && projectDir) {
        const out = joinPath(projectDir, 'docs', 'test-results', name);
        await native.fs.writeText(out, md);
        notify(`Report saved: docs/test-results/${name}`, 'ok', {
          action: { label: 'Show in folder', onClick: () => void native.shell.showItemInFolder(out) },
        });
      } else if (isElectron) {
        const p = await native.dialog.saveFile('Save the test report', name, [{ name: 'Markdown', extensions: ['md'] }]);
        if (p) {
          await native.fs.writeText(p, md);
          notify('Report saved', 'ok');
        }
      } else {
        browserDownload(name, md, 'text/markdown');
      }
    } catch (e) {
      notifyError('Could not save the report', e);
    }
  };

  const newSession = async () => {
    if (!list) return;
    const ok = await askConfirm({
      title: 'Start a new session?',
      message: 'This clears every Pass, Fail, Skip, note, blank, and capture of this checklist. Export the report first if you need it.',
      okLabel: 'Clear and start over',
      danger: true,
    });
    if (!ok) return;
    const key = file || list.title;
    clearSession(key);
    setSession(loadSession(key, list));
    setSelected(list.items[0]?.id ?? null);
  };

  // ------------------------------------------------------------------ render
  if (!list || !session) {
    const connected = robotConnected;
    return (
      <div className="testday-empty fade-in">
        <div className="page-header">
          <h1>Test Day</h1>
          <span className="page-sub">Run a markdown checklist next to the live robot.</span>
        </div>
        <div className="panel td-welcome">
          <div className="td-welcome-top">
            <span className="td-welcome-icon" aria-hidden>
              <Icon name="clipboard" size={28} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h2>{candidates.length ? 'Open a checklist to begin' : 'Start a checklist'}</h2>
              <p>
                Pick a checklist written in markdown, such as <code>docs/TEST_DAY.md</code>. Every <code>- [ ]</code> box becomes a step you
                work through next to the live robot. Results are saved as you go, and they export as a report.
              </p>
            </div>
          </div>
          <ul className="td-features">
            {FEATURES.map((f) => (
              <li key={f.text}>
                <Icon name={f.icon} />
                <span>{f.text}</span>
              </li>
            ))}
          </ul>
          {loadError && (
            <div className="td-alert" role="alert">
              <Icon name="alert" />
              <span>{loadError}</span>
            </div>
          )}
          <div className="row td-welcome-actions">
            {candidates.length === 0 && (
              <button
                className="btn primary"
                onClick={() => void createStarter()}
                title={
                  projectDir
                    ? `Writes a generic checklist to docs/${AUTO_NAMES[0]} in your project, ready to edit`
                    : 'Opens a generic checklist: battery, hardware names, drive, mechanisms, autonomous'
                }
              >
                <Icon name="plus" /> Create a starter checklist
              </button>
            )}
            <button className={`btn ${candidates.length === 0 ? '' : 'primary'}`} onClick={openFile}>
              <Icon name="folder" /> Open a checklist…
            </button>
            <button className="btn ghost" onClick={() => navigate('drivetuning')} title="Drive Tuning: measure the drivetrain and tune its constants, step by step">
              <Icon name="robot" /> Drive Tuning
            </button>
            <button className="btn ghost" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a lift, arm, turret, flywheel, roller, or servo">
              <Icon name="chart" /> Mechanisms
            </button>
            {isElectron && !projectDir && (
              <button className="btn ghost" onClick={() => void chooseProjectDir()}>
                Choose the project folder
              </button>
            )}
          </div>
          {candidates.length === 0 && (
            <p className="hint td-welcome-note">
              {projectDir
                ? `No checklist in this project yet. The starter covers the battery, hardware names, driving, mechanisms, and autonomous${
                    connected ? ", and names this robot's OpModes" : ''
                  }. It is saved as docs/${AUTO_NAMES[0]}, so you can edit it and commit it with your code.`
                : 'The starter covers the battery, hardware names, driving, mechanisms, and autonomous. Choose the project folder to keep it in docs/TEST_DAY.md.'}
            </p>
          )}
          {candidates.length > 0 && (
            <div className="col">
              <span className="label">Checklists in your project</span>
              <div className="testday-candidates stagger">
                {candidates.map((c) => (
                  <button key={c} className="td-candidate" title={c} onClick={() => void load(c)}>
                    <Icon name="file" />
                    <span className="truncate">{c.slice(projectDir.length + 1)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const visible = (it: ChecklistItem) => {
    const st = session.results[it.id]?.status ?? 'todo';
    if (filter === 'todo' && st !== 'todo') return false;
    if (filter === 'fail' && st !== 'fail') return false;
    if (q && !`${it.num ?? ''} ${it.text} ${it.body.join(' ')}`.toLowerCase().includes(q)) return false;
    return true;
  };
  const sectionItems = (sectionId: string) => items.filter((i) => i.section === sectionId);
  const headingText: Record<string, string> = {};
  for (const b of list.blocks) if (b.kind === 'heading') headingText[b.id] = b.text;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;
  const baseDir = file ? dirOf(file) : projectDir;
  const allDone = items.length > 0 && done === items.length;
  const anyVisible = items.some(visible);
  const goToNext = () => {
    if (!nextTodo) return;
    setSelected(nextTodo);
    document.getElementById(`td-${nextTodo}`)?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  };

  return (
    <div className="testday-wrap">
      <div className="testday">
        <div className="testday-main">
          <div className="page-header">
            <h1 className="truncate" title={list.title}>
              {list.title}
            </h1>
            <span className="page-sub truncate" title={file}>
              {file ? file.split(/[\\/]/).slice(-2).join('/') : ''}
            </span>
            <div className="toolbar">
              <button className="btn" onClick={openFile} title="Open another markdown checklist">
                <Icon name="folder" /> Open…
              </button>
              {isElectron && file && (
                <button className="btn" onClick={() => void load(file)} title="Read the file again (after editing it)">
                  <Icon name="refresh" /> Reload
                </button>
              )}
              <button className="btn" onClick={newSession} title="Clear all results of this checklist">
                New session
              </button>
              <button className="btn" onClick={() => navigate('drivetuning')} title="Drive Tuning: measure the drivetrain and tune its constants, step by step">
                <Icon name="robot" /> Drive Tuning
              </button>
              <button className="btn" onClick={() => navigate('mechanisms')} title="Mechanisms: set up, check, and tune a lift, arm, turret, flywheel, roller, or servo">
                <Icon name="chart" /> Mechanisms
              </button>
              {/* Practice Match (PRACTICE-MATCH-SPEC 4.8): opened for the checklist's practice match step, if it has one,
                  so the saved match's summary attaches to that step as a capture. */}
              <button
                className="btn"
                onClick={() => {
                  const step = items.find((it) => PRACTICE_STEP_RE.test(it.text));
                  navigate('practice', step ? { testday: { file: session.file, itemId: step.id, step: step.num ?? step.text } } : {});
                }}
                title="Practice Match: run a practice match with your season rules; a step that names a practice match gets its summary"
              >
                <Icon name="clock" /> Practice match
              </button>
              <button className="btn primary" onClick={exportReport} title="Write a markdown report with every result, note, and capture">
                <Icon name="download" /> Export report
              </button>
            </div>
          </div>

          <div className="testday-progress panel" aria-label={`${done} of ${items.length} steps done`}>
            <div className="td-progress-top">
              <div className="td-count">
                <span className="td-count-num">{done}</span>
                <span className="td-count-of">/ {items.length}</span>
                <span className="td-count-label">steps done ({pct}%)</span>
              </div>
              <div className="td-badges">
                <span className="badge ok">✓ {counts.pass} passed</span>
                <span className={`badge ${counts.fail ? 'err' : 'off'}`}>✕ {counts.fail} failed</span>
                <span className="badge off">– {counts.skip} skipped</span>
              </div>
              {nextTodo ? (
                <button className="btn primary small td-next-btn" onClick={goToNext} title="Scroll to the next step that is not done yet">
                  Next open step <Icon name="arrowDown" size={14} />
                </button>
              ) : (
                allDone && (
                  <span className={`badge ${counts.fail ? 'warn' : 'ok'} pop-in`}>{counts.fail ? '! Done, with failed steps' : '✓ Checklist complete'}</span>
                )
              )}
            </div>
            <div
              className="testday-bar"
              role="progressbar"
              aria-label="Checklist progress"
              aria-valuemin={0}
              aria-valuemax={items.length}
              aria-valuenow={done}
              style={barStops(counts.pass, counts.fail, counts.skip, items.length)}
            />
          </div>

          <div className="testday-filters">
            <div className="seg" role="radiogroup" aria-label="Show" onKeyDown={(e) => rovingKeyDown(e, TD_FILTERS, filter, setFilter)}>
              {TD_FILTERS.map((f, i) => (
                <button key={f} role="radio" aria-checked={filter === f} tabIndex={rovingTabIndex(TD_FILTERS, filter, i)} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
                  {f === 'all' ? `All (${items.length})` : f === 'todo' ? `Not done (${counts.todo})` : `Failed (${counts.fail})`}
                </button>
              ))}
            </div>
            <label className="td-search">
              <Icon name="search" />
              <input className="input" type="search" placeholder="Search steps…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search steps" />
            </label>
            <span className="td-keys" aria-label="Keyboard shortcuts">
              <span>
                <span className="kbd">P</span> pass
              </span>
              <span>
                <span className="kbd">F</span> fail
              </span>
              <span>
                <span className="kbd">S</span> skip
              </span>
              <span>
                <span className="kbd">U</span> undo
              </span>
              <span>
                <span className="kbd">J</span> <span className="kbd">K</span> next, previous
              </span>
            </span>
          </div>

          <div className="testday-list" ref={listRef}>
            {list.blocks.map((block) => {
              if (block.kind === 'heading') {
                const its = sectionItems(block.id);
                const sDone = its.filter((i) => (session.results[i.id]?.status ?? 'todo') !== 'todo').length;
                const sFail = its.some((i) => session.results[i.id]?.status === 'fail');
                if (block.level === 1) return null;
                const isCollapsed = collapsed[block.id];
                return (
                  <button
                    key={block.id}
                    className={`testday-heading level-${block.level}`}
                    onClick={() => setCollapsed({ ...collapsed, [block.id]: !isCollapsed })}
                    aria-expanded={!isCollapsed}
                  >
                    <span className={`chev ${isCollapsed ? '' : 'open'}`} aria-hidden>
                      <Icon name="chevron" size={14} />
                    </span>
                    <span className="truncate td-heading-text" title={block.text.replace(/[*_`]/g, '')} dangerouslySetInnerHTML={{ __html: inlineHtml(block.text) }} />
                    {its.length > 0 && (
                      <span className={`badge ${sFail ? 'err' : sDone === its.length ? 'ok' : 'off'}`}>
                        {sFail ? '✕ ' : sDone === its.length ? '✓ ' : ''}
                        {sDone}/{its.length}
                      </span>
                    )}
                  </button>
                );
              }
              const sectionOf = block.kind === 'item' ? block.section : null;
              const parentCollapsed = (() => {
                // A block belongs to the most recent heading before it.
                const idx = list.blocks.indexOf(block);
                for (let i = idx - 1; i >= 0; i--) {
                  const b = list.blocks[i];
                  if (b.kind === 'heading') return !!collapsed[b.id] && b.level > 1;
                }
                return false;
              })();
              if (parentCollapsed) return null;
              if (block.kind === 'text') {
                if (q || filter !== 'all') return null;
                return (
                  <div key={block.id} className="testday-text markdown" onClick={(e) => handleLink(e, baseDir)}>
                    <div dangerouslySetInnerHTML={{ __html: marked.parse(block.markdown, { async: false }) as string }} />
                  </div>
                );
              }
              if (!visible(block)) return null;
              void sectionOf;
              return (
                <ItemCard
                  key={block.id}
                  item={block}
                  result={session.results[block.id] ?? emptyResult(block)}
                  selected={selected === block.id}
                  isNext={nextTodo === block.id}
                  baseDir={baseDir}
                  context={headingText[block.section] ?? ''}
                  onSelect={setSelected}
                  onStatus={setStatus}
                  onUpdate={update}
                  onCapture={capture}
                />
              );
            })}
            {!anyVisible && (
              <div className="td-none fade-in" role="status">
                <Icon name={q ? 'search' : filter === 'fail' ? 'check' : 'clipboard'} size={28} />
                <strong>
                  {items.length === 0
                    ? 'This file has no checklist steps'
                    : q
                      ? 'No step matches the search'
                      : filter === 'todo'
                        ? 'Every step is done'
                        : 'No failed steps'}
                </strong>
                <span>
                  {items.length === 0
                    ? 'Steps are lines that start with "- [ ]". Open another file, or add steps and press Reload.'
                    : q
                      ? 'Try another word, or clear the search box.'
                      : filter === 'todo'
                        ? 'Export the report to save the results.'
                        : 'Steps you mark as failed show up here.'}
                </span>
                {(q || filter !== 'all') && items.length > 0 && (
                  <button
                    className="btn small"
                    onClick={() => {
                      setQuery('');
                      setFilter('all');
                    }}
                  >
                    Show all steps
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        <LivePanel />
      </div>
    </div>
  );
}
