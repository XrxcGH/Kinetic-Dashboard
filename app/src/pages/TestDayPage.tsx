// Test Day: runs a markdown checklist (docs/TEST_DAY.md or any other) next to the live robot.
// Each "- [ ]" box gets Pass / Fail / Skip, notes, fill-in blanks, one-click OpMode buttons for the OpModes it names,
// live telemetry for the captions it quotes, and a Capture button that stores the robot's values as evidence.
// Results survive restarts (localStorage) and export as a markdown report into the project's docs/test-results folder.
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { parseChecklist, quotedPhrases, type Checklist, type ChecklistItem } from '../testday/parse';
import {
  clearSession, emptyResult, loadSession, reportMarkdown, saveSession, type ItemResult, type ItemStatus, type Session,
} from '../testday/session';
import { useRobot } from '../robot/store';
import { isElectron, native } from '../lib/ipc';
import { navigate } from '../lib/nav';
import { useProjectDir, chooseProjectDir } from '../components/appSettings';
import { notify, notifyError } from '../components/toast';
import { askConfirm } from '../components/Modal';
import { browserDownload, fileStamp } from '../components/files';
import { DEVICE_TESTER_OPMODE, type OpModeInfo, type TelemetryItem } from '@shared/protocol';
import { Icon, type IconName } from '../code/icons';
import { scrollBehavior } from '../dashboard/a11y';
import { rovingKeyDown, rovingTabIndex } from '../special/pickers';
import './testday.css';

const TD_FILTERS = ['all', 'todo', 'fail'] as const;

const LAST_FILE_KEY = 'kinetic.testday.file';

function joinPath(dir: string, ...parts: string[]) {
  const sep = dir.includes('\\') ? '\\' : '/';
  return [dir.replace(/[\\/]+$/, ''), ...parts].join(sep);
}
function dirOf(file: string) {
  return file.replace(/[\\/][^\\/]*$/, '');
}
function inlineHtml(md: string): string {
  try {
    return marked.parseInline(md, { async: false }) as string;
  } catch {
    return md;
  }
}

/** Telemetry items whose caption (or line start) matches one of the phrases. */
function matchTelemetry(items: TelemetryItem[] | undefined, phrases: string[]): TelemetryItem[] {
  if (!items || phrases.length === 0) return [];
  const want = phrases.map((p) => p.toLowerCase());
  const out: TelemetryItem[] = [];
  for (const it of items) {
    const cap = (it.k ?? '').trim().toLowerCase();
    const line = it.v.trim().toLowerCase();
    if (cap && want.some((w) => cap === w || (w.length >= 4 && cap.startsWith(w)))) out.push(it);
    else if (!cap && want.some((w) => w.length >= 4 && line.startsWith(w))) out.push(it);
  }
  return out;
}

function telemetryText(items: TelemetryItem[]): string {
  return items.map((i) => (i.k ? `${i.k}: ${i.v}` : i.v)).join('\n');
}

const STATUS_LABEL: Record<ItemStatus, string> = { todo: 'Not done', pass: 'Passed', fail: 'Failed', skip: 'Skipped' };
type DoneStatus = Exclude<ItemStatus, 'todo'>;
const STATUS_ICON: Record<DoneStatus, IconName> = { pass: 'check', fail: 'x', skip: 'skip' };
const RESULT_BUTTONS: { status: DoneStatus; label: string; key: string }[] = [
  { status: 'pass', label: 'Pass', key: 'P' },
  { status: 'fail', label: 'Fail', key: 'F' },
  { status: 'skip', label: 'Skip', key: 'S' },
];
const FEATURES: { icon: IconName; text: string }[] = [
  { icon: 'check', text: 'Pass, Fail, and Skip on every step' },
  { icon: 'pencil', text: 'Notes and fill-in blanks' },
  { icon: 'play', text: 'One-click OpMode controls' },
  { icon: 'camera', text: 'Capture what the robot reported' },
];

/** Checklist file names Test Day opens by itself from the project's docs folder (the first one found). */
const AUTO_NAMES = ['TEST_DAY.md', 'TEST-DAY.md', 'test_day.md', 'test-day.md'];
/** A checklist has at least one "- [ ]" (or "* [ ]") box. */
const HAS_BOX = /^\s*[-*+]\s+\[[ xX]\]\s/m;

/**
 * A generic starter checklist for any robot.  With a live robot it names the real OpModes (in quotes, so each step
 * gets Run buttons) and the active configuration; without one it uses placeholders the team edits.
 */
function starterChecklist(opModes: OpModeInfo[], configName: string | undefined): string {
  const user = opModes.filter((o) => o.flavor !== 'SYSTEM' && !o.name.startsWith('$') && o.name !== DEVICE_TESTER_OPMODE);
  const tele = user.filter((o) => o.flavor === 'TELEOP');
  const autos = user.filter((o) => o.flavor === 'AUTONOMOUS');
  const q = (o: OpModeInfo) => `"${o.name}"`;
  const lines: string[] = [
    '# Test day checklist',
    '',
    'A starter checklist from Kinetic. Edit it to fit your robot: add a step for each mechanism, and write OpMode names in quotes',
    '(like "TeleOp") so Test Day shows buttons to run them. Steps are "- [ ]" lines; "____" is a blank to fill in.',
    '',
    '## 1. Before power-on',
    '',
    '- [ ] **1.1** The battery is charged: ____ V (12.6 V or more is good)',
    '- [ ] **1.2** Wires, connectors, and the battery strap are secure, and nothing rubs on a moving part',
    '- [ ] **1.3** The robot is on blocks or has room to move, and everyone knows who presses STOP',
    '',
    '## 2. Connect',
    '',
    `- [ ] **2.1** The Driver Station and the Control Hub are paired, and the active configuration is ${configName ? `**${configName}**` : '____'}`,
    '- [ ] **2.2** Every device has the name the code expects (Hardware page, Name check)',
    '  > **STOP** if a name is wrong: fix the configuration before you drive.',
    '',
    '## 3. Drive',
    '',
    tele.length
      ? `- [ ] **3.1** Run ${q(tele[0])} and drive forward, back, left, and right slowly: every wheel turns the right way`
      : '- [ ] **3.1** Run your TeleOp and drive forward, back, left, and right slowly: every wheel turns the right way',
    '- [ ] **3.2** Turn in place both ways: the heading changes the right way',
    '- [ ] **3.3** STOP works from the Driver Station and from Kinetic',
    '',
    '## 4. Mechanisms',
    '',
    '- [ ] **4.1** Mechanism ____ moves through its whole range without binding',
    '- [ ] **4.2** Mechanism ____ moves through its whole range without binding',
    '',
    '## 5. Autonomous',
    '',
  ];
  if (autos.length) {
    autos.slice(0, 8).forEach((o, i) => {
      lines.push(`- [ ] **5.${i + 1}** Place the robot at the start pose of ${q(o)}, INIT, then START: it finishes and parks. Result: ____`);
    });
  } else {
    lines.push('- [ ] **5.1** Place the robot at the start pose, INIT your autonomous, then START: it finishes and parks. Result: ____');
  }
  const others = tele.slice(1, 9);
  if (others.length) {
    lines.push('', '## 6. Other OpModes', '');
    others.forEach((o, i) => lines.push(`- [ ] **6.${i + 1}** Run ${q(o)}: it starts, runs, and stops without errors`));
  }
  const n = others.length ? 7 : 6;
  lines.push(
    '',
    `## ${n}. Wrap up`,
    '',
    `- [ ] **${n}.1** Battery at the end: ____ V`,
    `- [ ] **${n}.2** Notes for the next session are written down, and the report is exported`,
    '',
  );
  return lines.join('\n');
}

/** CSS custom properties for the progress bar (the stops of its three segments). */
function barStops(pass: number, fail: number, skip: number, total: number): React.CSSProperties {
  const pct = (n: number) => `${(n / Math.max(total, 1)) * 100}%`;
  return { '--td-a': pct(pass), '--td-b': pct(pass + fail), '--td-c': pct(pass + fail + skip) } as React.CSSProperties;
}

export default function TestDayPage() {
  const [projectDir] = useProjectDir();
  const [file, setFile] = useState<string>(() => localStorage.getItem(LAST_FILE_KEY) || '');
  const [source, setSource] = useState<string | null>(null);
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
    } catch (e) {
      setLoadError(`Cannot read ${path}: ${(e as Error).message}`);
    }
  }, []);

  // First visit: the project's docs/TEST_DAY.md (or TEST-DAY.md), else the last file used.
  useEffect(() => {
    if (!isElectron || source) return;
    (async () => {
      if (file && (await native.fs.exists(file).catch(() => false))) return load(file);
      if (projectDir) {
        for (const name of AUTO_NAMES) {
          const p = joinPath(projectDir, 'docs', name);
          if (await native.fs.exists(p).catch(() => false)) return load(p);
        }
      }
    })();
  }, [projectDir]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const battery = useRobot((s) => s.values['Robot/Battery'] as number | undefined);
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
      const head = [
        st.opModeState?.name && !st.opModeState.name.startsWith('$') ? `OpMode: ${st.opModeState.name} (${st.opModeState.state})` : 'OpMode: none',
        typeof st.values['Robot/Battery'] === 'number' ? `Battery: ${(st.values['Robot/Battery'] as number).toFixed(2)} V` : null,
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

/** Relative .md links open on the Help page; web links open in the browser. */
function handleLink(e: React.MouseEvent, baseDir: string) {
  const a = (e.target as HTMLElement).closest('a');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  e.preventDefault();
  e.stopPropagation();
  if (/^https?:/.test(href)) {
    if (isElectron) void native.shell.openExternal(href);
    else window.open(href, '_blank');
  } else if (href && baseDir) {
    const [p, hash] = href.split('#');
    navigate('docs', { path: joinPath(baseDir, ...p.split('/')), hash });
  }
}

// ----------------------------------------------------------------------------------------------------------- item card

interface ItemCardProps {
  item: ChecklistItem;
  result: ItemResult;
  selected: boolean;
  isNext: boolean;
  baseDir: string;
  /** Text of the section heading: OpModes named there apply to every step of the section. */
  context: string;
  onSelect(id: string): void;
  onStatus(id: string, s: ItemStatus): void;
  onUpdate(id: string, patch: Partial<ItemResult>): void;
  onCapture(id: string, phrases: string[]): void;
}

const ItemCard = memo(function ItemCard({ item, result, selected, isNext, baseDir, context, onSelect, onStatus, onUpdate, onCapture }: ItemCardProps) {
  const phrases = useMemo(() => quotedPhrases([item.text, ...item.body, ...item.callouts].join(' ')), [item]);
  const opModes = useRobot((s) => s.opModes);
  const linkedOpModes = useMemo(() => {
    const own = phrases.map((p) => p.toLowerCase());
    const ownMatch = opModes.filter((o) => o.name.length >= 3 && own.includes(o.name.toLowerCase()));
    if (ownMatch.length) return ownMatch;
    // The section heading names the OpMode for all its steps, quoted or not (e.g. "2.2 Manual TeleOp: drive ...").
    const lower = quotedPhrases(context).map((p) => p.toLowerCase());
    const heading = context.toLowerCase();
    return opModes.filter(
      (o) => o.name.length >= 3 && (lower.includes(o.name.toLowerCase()) || (o.name.length >= 6 && heading.includes(o.name.toLowerCase()))),
    );
  }, [opModes, phrases, context]);
  const [showNotes, setShowNotes] = useState(!!result.notes);
  const status = result.status;
  let blankIndex = 0;

  const renderWithBlanks = (md: string) => {
    const parts = md.split(/_{3,}/);
    return parts.map((part, i) => {
      const node = <span key={`p${i}`} dangerouslySetInnerHTML={{ __html: inlineHtml(part) }} />;
      if (i === parts.length - 1) return node;
      const bi = blankIndex++;
      return (
        <Fragment key={`f${i}`}>
          {node}
          <input
            className="input testday-blank mono"
            value={result.blanks[bi] ?? ''}
            placeholder="____"
            aria-label={`Fill-in value ${bi + 1} for step ${item.num ?? ''}`}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              const blanks = [...result.blanks];
              blanks[bi] = e.target.value;
              onUpdate(item.id, { blanks });
            }}
          />
        </Fragment>
      );
    });
  };

  return (
    <div
      id={`td-${item.id}`}
      className={`testday-item slide-up status-${status} ${selected ? 'selected' : ''} ${isNext ? 'next' : ''}`}
      onClick={(e) => {
        onSelect(item.id);
        handleLink(e, baseDir);
      }}
      tabIndex={0}
      onFocus={() => onSelect(item.id)}
      aria-label={`Step ${item.num ?? ''}: ${STATUS_LABEL[status]}`}
    >
      <div className="testday-item-head">
        <span className={`td-state ${status === 'todo' ? (isNext ? 'next' : '') : status}`} key={status} aria-hidden>
          {status === 'todo' ? isNext ? <span className="td-state-dot" /> : null : <Icon name={STATUS_ICON[status]} size={16} />}
        </span>
        <div className="testday-item-text">
          {item.num && <span className="testday-num mono">{item.num}</span>}
          {renderWithBlanks(item.text)}
          {isNext && status === 'todo' && <span className="badge info testday-next-badge">Next step</span>}
          {status !== 'todo' && result.doneAt && (
            <span className="td-done" title={new Date(result.doneAt).toLocaleString()}>
              {STATUS_LABEL[status]} at {new Date(result.doneAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </span>
          )}
        </div>
        <div className="testday-status" role="group" aria-label="Result">
          {RESULT_BUTTONS.map((b) => (
            <button
              key={b.status}
              className={`tick ${b.status} ${status === b.status ? 'on' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onStatus(item.id, status === b.status ? 'todo' : b.status);
              }}
              title={status === b.status ? `${STATUS_LABEL[b.status]}. Press again to undo (U)` : `${b.label} (${b.key})`}
              aria-pressed={status === b.status}
            >
              <Icon name={STATUS_ICON[b.status]} size={16} />
              {b.label}
            </button>
          ))}
        </div>
      </div>

      {item.body.length > 0 && (
        <div className="testday-body">
          {item.body.map((line, i) => {
            const kind = /^you should see/i.test(line) ? 'see' : /^if not/i.test(line) ? 'ifnot' : '';
            return (
              <div key={i} className={`testday-line ${kind}`}>
                {kind && <Icon name={kind === 'see' ? 'eye' : 'alert'} size={15} />}
                <span className="td-line-text">{renderWithBlanks(line)}</span>
              </div>
            );
          })}
        </div>
      )}

      {item.callouts.length > 0 && (
        <div className={`testday-callout ${status === 'fail' ? 'active' : ''}`} role={status === 'fail' ? 'alert' : undefined}>
          <span className="td-callout-icon" aria-hidden>
            <Icon name="stopSign" size={18} />
          </span>
          <div className="td-callout-body">
            {status === 'fail' && <b>This step failed. Follow this: </b>}
            {item.callouts.map((c, i) => (
              <Fragment key={i}>
                {i > 0 && ' '}
                <span dangerouslySetInnerHTML={{ __html: inlineHtml(c) }} />
              </Fragment>
            ))}
          </div>
        </div>
      )}

      {(linkedOpModes.length > 0 || selected) && (
        <div className="testday-tools row" onClick={(e) => e.stopPropagation()}>
          {linkedOpModes.map((o) => (
            <OpModeButtons key={o.name} op={o} />
          ))}
          {selected && <LiveValues phrases={phrases} />}
          <span className="spacer" />
          <button className="btn small" onClick={() => onCapture(item.id, phrases)} title="Save the robot's current values in this step">
            <Icon name="camera" size={14} /> Capture values
          </button>
          <button className="btn small ghost" onClick={() => setShowNotes(!showNotes)} aria-expanded={showNotes}>
            <Icon name="pencil" size={14} /> {showNotes ? 'Hide notes' : result.notes ? 'Notes' : 'Add a note'}
          </button>
        </div>
      )}

      {showNotes && (
        <textarea
          className="textarea testday-notes fade-in"
          placeholder="What you saw, the numbers you measured, what you changed…"
          value={result.notes}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onUpdate(item.id, { notes: e.target.value })}
          aria-label={`Notes for step ${item.num ?? ''}`}
        />
      )}

      {result.captures.length > 0 && (
        <details className="testday-captures" onClick={(e) => e.stopPropagation()}>
          <summary>
            <Icon name="chevron" size={12} />
            {result.captures.length} capture{result.captures.length === 1 ? '' : 's'}
          </summary>
          {result.captures.map((c, i) => (
            <div key={i} className="testday-capture">
              <div className="row">
                <span className="hint">{new Date(c.at).toLocaleTimeString()}</span>
                <span className="spacer" />
                <button
                  className="btn ghost small"
                  aria-label="Delete this capture"
                  onClick={() => onUpdate(item.id, { captures: result.captures.filter((_, j) => j !== i) })}
                >
                  Delete
                </button>
              </div>
              <pre className="code">{c.text}</pre>
            </div>
          ))}
        </details>
      )}
    </div>
  );
});

/** INIT / START / STOP for an OpMode named in a step. */
function OpModeButtons({ op }: { op: OpModeInfo }) {
  const state = useRobot((s) => s.opModeState);
  const connected = useRobot((s) => s.status === 'connected');
  const [busy, setBusy] = useState(false);
  const active = state?.name === op.name && state.state !== 'STOPPED';
  const run = async (action: 'init' | 'start' | 'stop') => {
    setBusy(true);
    try {
      const verb = action === 'init' ? 'INIT' : action;
      const r = await useRobot.getState().opMode(action, action === 'init' ? op.name : undefined);
      if (!r.ok) notify(r.error || `Could not ${verb} ${op.name}`, 'err');
    } catch (e) {
      notifyError(`Could not ${action === 'init' ? 'INIT' : action} ${op.name}`, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="testday-opmode">
      <span className="chip truncate" title={`${op.flavor === 'AUTONOMOUS' ? 'Autonomous' : 'TeleOp'} OpMode`}>
        {op.flavor === 'AUTONOMOUS' ? 'Auto' : 'TeleOp'}: {op.name}
      </span>
      {!active && (
        <button className={`btn small primary ${busy ? 'busy' : ''}`} disabled={!connected} onClick={() => run('init')}>
          INIT
        </button>
      )}
      {active && state?.state === 'INIT' && (
        <button className={`btn small go ${busy ? 'busy' : ''}`} onClick={() => run('start')}>
          {!busy && <Icon name="play" size={12} />} START
        </button>
      )}
      {active && (
        <button className={`btn small stop ${busy ? 'busy' : ''}`} onClick={() => run('stop')}>
          {!busy && <Icon name="stop" size={12} />} STOP
        </button>
      )}
      {active && <span className={`badge ${state?.state === 'RUNNING' ? 'ok' : 'warn'}`}>{state?.state === 'RUNNING' ? '● Running' : '◐ INIT'}</span>}
    </span>
  );
}

/** Live telemetry values for the captions a step quotes (shown on the selected step only). */
function LiveValues({ phrases }: { phrases: string[] }) {
  const tel = useRobot((s) => s.telemetry);
  const matched = matchTelemetry(tel?.items, phrases);
  if (matched.length === 0) return null;
  return (
    <span className="testday-live" aria-live="off">
      {matched.slice(0, 6).map((m, i) => (
        <span key={i} className="testday-live-chip" title={m.k ? `${m.k}: ${m.v}` : m.v}>
          {m.k && <b>{m.k}:</b>} <span className="mono">{m.v}</span>
        </span>
      ))}
    </span>
  );
}

/** Right side: robot status, the active OpMode with START / STOP, and the telemetry screen. */
function LivePanel() {
  const status = useRobot((s) => s.status);
  const state = useRobot((s) => s.opModeState);
  const tel = useRobot((s) => s.telemetry);
  const battery = useRobot((s) => s.values['Robot/Battery'] as number | undefined);
  const active = state?.name && !state.name.startsWith('$') && state.state !== 'STOPPED' ? state : null;
  const [busy, setBusy] = useState(false);
  const act = async (action: 'start' | 'stop') => {
    setBusy(true);
    try {
      const r = await useRobot.getState().opMode(action);
      if (!r.ok) notify(r.error || `Could not ${action} the OpMode`, 'err');
    } catch (e) {
      notifyError(`Could not ${action} the OpMode`, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <aside className="testday-side panel" aria-label="Live robot">
      <div className="td-side-head">
        <Icon name="robot" size={18} />
        <h2>Live robot</h2>
        <span className="spacer" />
        <span className={`badge ${status === 'connected' ? 'ok' : status === 'connecting' ? 'warn' : 'off'}`} role="status">
          <span className={`dot ${status === 'connected' ? 'ok' : status === 'connecting' ? 'warn' : 'err'}`} />
          {status === 'connected' ? 'Connected' : status === 'connecting' ? 'Connecting…' : 'Not connected'}
        </span>
        {typeof battery === 'number' && (
          <span className={`badge mono ${battery < 12 ? 'err' : battery < 12.6 ? 'warn' : 'ok'}`} title="Battery voltage">
            {battery < 12 ? '! ' : ''}
            {battery.toFixed(2)} V
          </span>
        )}
      </div>
      <div className="td-side-body">
        {status !== 'connected' ? (
          <div className="td-offline">
            <Icon name="wifi" size={18} />
            <span>
              <strong>Not connected</strong>
              Join the robot's Wi-Fi; Kinetic connects by itself. You can still tick boxes and take notes.
            </span>
          </div>
        ) : (
          <>
            <div className="td-side-op">
              <span className={`badge ${active?.state === 'RUNNING' ? 'ok' : active ? 'warn' : 'off'}`}>
                {active ? `${active.state === 'RUNNING' ? '● RUNNING' : '◐ INIT'}` : '○ No OpMode'}
              </span>
              {active && (
                <b className="truncate" title={active.name ?? ''}>
                  {active.name}
                </b>
              )}
            </div>
            <div className="td-side-actions">
              {active?.state === 'INIT' && (
                <button className={`btn go ${busy ? 'busy' : ''}`} onClick={() => act('start')}>
                  {!busy && <Icon name="play" size={14} />} START
                </button>
              )}
              {active && (
                <button className={`btn stop ${busy ? 'busy' : ''}`} onClick={() => act('stop')}>
                  {!busy && <Icon name="stop" size={14} />} STOP
                </button>
              )}
              {!active && (
                <button className="btn" onClick={() => navigate('driver')}>
                  Choose an OpMode…
                </button>
              )}
            </div>
          </>
        )}
        <div className="td-tel">
          <div className="label">Telemetry</div>
          <div className="testday-telemetry mono" aria-live="off">
            {tel?.items?.length ? (
              tel.items.map((it, i) => (
                <div key={i} className="testday-tel-line">
                  {it.k ? (
                    <>
                      <span className="muted">{it.k}: </span>
                      {it.v}
                    </>
                  ) : (
                    it.v
                  )}
                </div>
              ))
            ) : (
              <div className="nodata">{status === 'connected' ? 'No telemetry yet. Run an OpMode to see its screen here.' : 'No telemetry yet.'}</div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
