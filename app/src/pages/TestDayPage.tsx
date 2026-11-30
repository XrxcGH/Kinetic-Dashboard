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
import type { OpModeInfo, TelemetryItem } from '@shared/protocol';
import './testday.css';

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
        for (const name of ['TEST_DAY.md', 'TEST-DAY.md', 'test_day.md', 'test-day.md']) {
          const p = joinPath(projectDir, 'docs', name);
          if (await native.fs.exists(p).catch(() => false)) return load(p);
        }
      }
    })();
  }, [projectDir]); // eslint-disable-line react-hooks/exhaustive-deps

  // Markdown files of the project, to switch checklists quickly.
  useEffect(() => {
    if (!isElectron || !projectDir) return;
    native.fs
      .findFiles(projectDir, '*.md')
      .then((files) => setCandidates(files.filter((f) => !/[\\/](node_modules|build|\.git)[\\/]/.test(f)).slice(0, 60)))
      .catch(() => setCandidates([]));
  }, [projectDir]);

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
          requestAnimationFrame(() => document.getElementById(`td-${next.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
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
          document.getElementById(`td-${n.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      } else if (k === 'k' || k === 'arrowup') {
        const n = items[Math.max(idx - 1, 0)];
        if (n) {
          setSelected(n.id);
          document.getElementById(`td-${n.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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
    return (
      <div className="testday-empty fade-in">
        <div className="page-header">
          <h1>Test Day</h1>
          <span className="page-sub">Run a markdown checklist next to the live robot.</span>
        </div>
        <div className="panel col" style={{ maxWidth: 720 }}>
          <p>
            Open a checklist written in markdown, such as <code>docs/TEST_DAY.md</code>. Every <code>- [ ]</code> box becomes a step
            with <b>Pass</b>, <b>Fail</b>, and <b>Skip</b> buttons, notes, fill-in blanks, one-click OpMode controls, live telemetry, and a{' '}
            <b>Capture</b> button that saves what the robot reported.
          </p>
          {loadError && <div className="badge err">✕ {loadError}</div>}
          <div className="row">
            <button className="btn primary" onClick={openFile}>
              Open a checklist…
            </button>
            {isElectron && !projectDir && (
              <button className="btn" onClick={() => void chooseProjectDir()}>
                Choose the project folder
              </button>
            )}
          </div>
          {candidates.length > 0 && (
            <div className="col">
              <span className="label">Markdown files in your project</span>
              <div className="testday-candidates stagger">
                {candidates.map((c) => (
                  <button key={c} className="btn ghost small truncate" title={c} onClick={() => void load(c)}>
                    {c.slice(projectDir.length + 1)}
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

  return (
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
            <button className="btn small" onClick={openFile} title="Open another markdown checklist">
              Open…
            </button>
            {isElectron && file && (
              <button className="btn small" onClick={() => void load(file)} title="Read the file again (after editing it)">
                Reload
              </button>
            )}
            <button className="btn small" onClick={newSession} title="Clear all results of this checklist">
              New session
            </button>
            <button className="btn primary small" onClick={exportReport} title="Write a markdown report with every result, note, and capture">
              Export report
            </button>
          </div>
        </div>

        <div className="testday-progress panel" aria-label={`${done} of ${items.length} steps done`}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row">
              <b className="mono">
                {done} / {items.length}
              </b>
              <span className="muted">steps done ({pct}%)</span>
            </div>
            <div className="row">
              <span className="badge ok">✓ {counts.pass} passed</span>
              <span className={`badge ${counts.fail ? 'err' : 'off'}`}>✕ {counts.fail} failed</span>
              <span className="badge off">– {counts.skip} skipped</span>
            </div>
          </div>
          <div className="testday-bar" role="progressbar" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done}>
            <span className="pass" style={{ width: `${(counts.pass / Math.max(items.length, 1)) * 100}%` }} />
            <span className="fail" style={{ width: `${(counts.fail / Math.max(items.length, 1)) * 100}%` }} />
            <span className="skip" style={{ width: `${(counts.skip / Math.max(items.length, 1)) * 100}%` }} />
          </div>
          <div className="row testday-filters">
            <div className="seg" role="tablist" aria-label="Show">
              {(['all', 'todo', 'fail'] as const).map((f) => (
                <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
                  {f === 'all' ? 'All' : f === 'todo' ? 'Not done' : 'Failed'}
                </button>
              ))}
            </div>
            <input
              className="input"
              placeholder="Search steps…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search steps"
              style={{ flex: '1 1 180px', maxWidth: 320 }}
            />
            {nextTodo && (
              <button
                className="btn small"
                onClick={() => {
                  setSelected(nextTodo);
                  document.getElementById(`td-${nextTodo}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                }}
              >
                Go to the next open step
              </button>
            )}
            <span className="hint">
              Keys: <span className="kbd">P</span> pass, <span className="kbd">F</span> fail, <span className="kbd">S</span> skip,{' '}
              <span className="kbd">U</span> undo, <span className="kbd">J</span>/<span className="kbd">K</span> next/previous
            </span>
          </div>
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
                    ▸
                  </span>
                  <span className="truncate" dangerouslySetInnerHTML={{ __html: inlineHtml(block.text) }} />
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
        </div>
      </div>
      <LivePanel />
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
        <div className="testday-status" role="group" aria-label="Result">
          <button
            className={`tick pass ${status === 'pass' ? 'on' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onStatus(item.id, status === 'pass' ? 'todo' : 'pass');
            }}
            title="Pass (P)"
            aria-pressed={status === 'pass'}
          >
            ✓
          </button>
          <button
            className={`tick fail ${status === 'fail' ? 'on' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onStatus(item.id, status === 'fail' ? 'todo' : 'fail');
            }}
            title="Fail (F)"
            aria-pressed={status === 'fail'}
          >
            ✕
          </button>
          <button
            className={`tick skip ${status === 'skip' ? 'on' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onStatus(item.id, status === 'skip' ? 'todo' : 'skip');
            }}
            title="Skip (S)"
            aria-pressed={status === 'skip'}
          >
            –
          </button>
        </div>
        <div className="testday-item-text">
          {item.num && <span className="testday-num mono">{item.num}</span>}
          {renderWithBlanks(item.text)}
          {isNext && status === 'todo' && <span className="badge info testday-next-badge">next</span>}
        </div>
      </div>

      {item.body.length > 0 && (
        <div className="testday-body">
          {item.body.map((line, i) => {
            const kind = /^you should see/i.test(line) ? 'see' : /^if not/i.test(line) ? 'ifnot' : '';
            return (
              <div key={i} className={`testday-line ${kind}`}>
                {renderWithBlanks(line)}
              </div>
            );
          })}
        </div>
      )}

      {item.callouts.length > 0 && (
        <div className={`testday-callout ${status === 'fail' ? 'active' : ''}`} role={status === 'fail' ? 'alert' : undefined}>
          {status === 'fail' && <b>This step failed. Follow this: </b>}
          {item.callouts.map((c, i) => (
            <span key={i} dangerouslySetInnerHTML={{ __html: inlineHtml(c) }} />
          ))}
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
            Capture values
          </button>
          <button className="btn small ghost" onClick={() => setShowNotes(!showNotes)} aria-expanded={showNotes}>
            {showNotes ? 'Hide notes' : result.notes ? 'Notes ✎' : 'Add a note'}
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
      const r = await useRobot.getState().opMode(action, action === 'init' ? op.name : undefined);
      if (!r.ok) notify(r.error || `Could not ${action} ${op.name}`, 'err');
    } catch (e) {
      notifyError(`Could not ${action} ${op.name}`, e);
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
          ▶ START
        </button>
      )}
      {active && (
        <button className={`btn small stop ${busy ? 'busy' : ''}`} onClick={() => run('stop')}>
          ■ STOP
        </button>
      )}
      {active && <span className={`badge ${state?.state === 'RUNNING' ? 'ok' : 'warn'}`}>{state?.state === 'RUNNING' ? '● running' : '◐ INIT'}</span>}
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
      <div className="panel-title">
        <span className={`dot ${status === 'connected' ? 'ok' : status === 'connecting' ? 'warn' : 'err'}`} />
        Live robot
        <span className="spacer" />
        {typeof battery === 'number' && (
          <span className={`badge ${battery < 12 ? 'err' : battery < 12.6 ? 'warn' : 'ok'}`} title="Battery voltage">
            {battery < 12 ? '! ' : ''}
            {battery.toFixed(2)} V
          </span>
        )}
      </div>
      {status !== 'connected' ? (
        <p className="muted">
          Not connected. Join the robot's Wi-Fi; Kinetic connects by itself. You can still tick boxes and take notes.
        </p>
      ) : (
        <>
          <div className="row">
            <span className={`badge ${active?.state === 'RUNNING' ? 'ok' : active ? 'warn' : 'off'}`}>
              {active ? `${active.state === 'RUNNING' ? '● RUNNING' : '◐ INIT'}` : '○ No OpMode'}
            </span>
            {active && <b className="truncate" title={active.name ?? ''}>{active.name}</b>}
          </div>
          <div className="row">
            {active?.state === 'INIT' && (
              <button className={`btn go ${busy ? 'busy' : ''}`} onClick={() => act('start')}>
                ▶ START
              </button>
            )}
            {active && (
              <button className={`btn stop ${busy ? 'busy' : ''}`} onClick={() => act('stop')}>
                ■ STOP
              </button>
            )}
            {!active && (
              <button className="btn small" onClick={() => navigate('driver')}>
                Choose an OpMode…
              </button>
            )}
          </div>
        </>
      )}
      <div className="label" style={{ marginTop: 10 }}>
        Telemetry
      </div>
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
          <div className="nodata">No telemetry yet.</div>
        )}
      </div>
    </aside>
  );
}
