// Side panels of the Code Editor besides the Explorer: Search (find in files), Outline (classes and members of the
// open Java file), and Problems (the compiler's messages from the last Check or Build, plus live lint of the open Java
// files).
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/icons';
import { rovingKeyDown, rovingTabIndex } from '../../lib/a11y';
import { baseName, currentText, normPath, openFile, useEditor } from './editorStore';
import { relPath, searchProject, type SearchHit } from './projectFiles';
import { outline, type OutlineItem } from './lang/projectIndex';
import { lintJava } from './lang/javaLint';
import { langOf } from './cm/languages';

// ------------------------------------------------------------------------------------------------ Search
export function SearchPanel({ root, focusSeq }: { root: string; focusSeq: number }) {
  const [q, setQ] = useState('');
  const [caseSensitive, setCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [wholeWord, setWhole] = useState(false);
  const [res, setRes] = useState<{ hits: SearchHit[]; files: number; truncated: boolean; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusSeq) input.current?.focus();
  }, [focusSeq]);

  useEffect(() => {
    if (!q.trim()) {
      setRes(null);
      setBusy(false);
      return;
    }
    const signal = { cancelled: false };
    const t = window.setTimeout(async () => {
      setBusy(true);
      // Open files are searched in the editor's text (unsaved changes included), so the lines match what is shown.
      const r = await searchProject(root, q, { caseSensitive, regex, wholeWord }, signal, currentText);
      if (!signal.cancelled) {
        setRes(r);
        setBusy(false);
      }
    }, 300);
    return () => {
      // A newer search (or an empty box) replaces this one, so "Searching…" never outlives it.
      signal.cancelled = true;
      clearTimeout(t);
      setBusy(false);
    };
  }, [q, caseSensitive, regex, wholeWord, root]);

  const groups = useMemo(() => {
    const m = new Map<string, SearchHit[]>();
    for (const h of res?.hits ?? []) m.set(h.path, [...(m.get(h.path) ?? []), h]);
    return [...m];
  }, [res]);

  const toggle = (label: string, on: boolean, set: (v: boolean) => void, text: string) => (
    <button type="button" className={`ed-toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => set(!on)} title={label} aria-label={label}>
      {text}
    </button>
  );

  return (
    <div className="ed-side-body">
      <div className="ed-search-box">
        <input
          ref={input}
          className="input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search the project"
          aria-label="Search the project's files"
          spellCheck={false}
        />
        <div className="ed-toggles">
          {toggle('Match case', caseSensitive, setCase, 'Aa')}
          {toggle('Whole word', wholeWord, setWhole, 'ab')}
          {toggle('Regular expression', regex, setRegex, '.*')}
        </div>
      </div>
      <p className="hint ed-side-note" role="status" aria-live="polite">
        {busy
          ? 'Searching…'
          : res?.error
            ? `Not a valid pattern: ${res.error}`
            : res
              ? `${res.hits.length}${res.truncated ? '+' : ''} result${res.hits.length === 1 ? '' : 's'} in ${groups.length} file${groups.length === 1 ? '' : 's'}`
              : 'Searches every text file in the project (not build output).'}
      </p>
      <ul className="ed-results" aria-label="Search results">
        {groups.map(([path, hits]) => (
          <li key={path}>
            <div className="ed-result-file" title={path}>
              <Icon name="file" size={13} />
              <span className="ed-result-name">{baseName(path)}</span>
              {/* Cut on purpose in a narrow panel: the row's tooltip has the whole path. */}
              <span className="ed-result-dir" data-audit-allow-truncate="">
                {relPath(root, path).slice(0, -baseName(path).length).replace(/[\\/]$/, '')}
              </span>
              <span className="ed-count">{hits.length}</span>
            </div>
            <ul>
              {hits.slice(0, 50).map((h) => {
                const start = Math.max(0, h.column - 1 - 30);
                // A line cut in front of the match starts with an ellipsis (drawn by CSS, so the text is the line's own).
                const before = h.text.slice(start, h.column - 1).trimStart();
                return (
                  <li key={`${h.line}:${h.column}`}>
                    <button type="button" className="ed-result-line" title={h.text.trim()} onClick={() => void openFile(h.path, { line: h.line, column: h.column })}>
                      <span className="ed-result-ln">{h.line}</span>
                      {/* One line of code, cut at the panel's edge on purpose: the tooltip has the whole line. */}
                      <span className={`ed-result-text${start > 0 ? ' cut' : ''}`} data-audit-allow-truncate="">
                        {before}
                        <mark>{h.text.slice(h.column - 1, h.column - 1 + h.length)}</mark>
                        {h.text.slice(h.column - 1 + h.length, h.column - 1 + h.length + 80)}
                      </span>
                    </button>
                  </li>
                );
              })}
              {hits.length > 50 && <li className="hint ed-side-note">{hits.length - 50} more in this file</li>}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ Outline
export function OutlinePanel({ tick }: { tick: number }) {
  const active = useEditor((s) => s.active);
  const [filter, setFilter] = useState('');
  const items = useMemo(() => {
    if (!active || langOf(active) !== 'java') return null;
    const text = currentText(active);
    return text == null ? null : outline(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, tick]);
  if (!active) return <p className="hint ed-side-note">Open a Java file to see its classes and members.</p>;
  if (!items) return <p className="hint ed-side-note">The outline lists the classes, methods, and fields of Java files.</p>;
  const f = filter.trim().toLowerCase();
  const show = (i: OutlineItem): boolean => !f || i.name.toLowerCase().includes(f) || (i.children ?? []).some(show);
  const render = (list: OutlineItem[], depth: number) =>
    list.filter(show).map((i) => (
      <li key={`${i.name}:${i.line}`}>
        <button type="button" className="ed-outline-item" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => void openFile(active, { line: i.line })}>
          <span className={`ed-sym ed-sym-${i.kind}`} aria-hidden>
            {SYMBOL_GLYPH[i.kind] ?? '•'}
          </span>
          <span className="ed-outline-name">{i.name}</span>
          {i.detail && <span className="ed-outline-detail">{i.detail}</span>}
        </button>
        {i.children?.length ? <ul>{render(i.children, depth + 1)}</ul> : null}
      </li>
    ));
  return (
    <div className="ed-side-body">
      <div className="ed-search-box">
        <input className="input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter symbols" aria-label="Filter the outline" />
      </div>
      {items.length === 0 ? <p className="hint ed-side-note">No classes found in this file.</p> : <ul className="ed-outline" aria-label={`Outline of ${baseName(active)}`}>{render(items, 0)}</ul>}
    </div>
  );
}

const SYMBOL_GLYPH: Record<string, string> = { class: 'C', interface: 'I', enum: 'E', record: 'R', method: 'm', constructor: 'c', field: 'f', enumConstant: 'e', annotation: '@' };

// ------------------------------------------------------------------------------------------------ Problems
export interface Problem {
  path: string;
  line: number;
  column?: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
  source: string;
}

/** Live lint of each open file's last text: a file whose text did not change is not linted again. */
const lintCache = new Map<string, { text: string; problems: Problem[] }>();

function lintOpenFile(path: string, text: string): Problem[] {
  const key = normPath(path);
  const hit = lintCache.get(key);
  if (hit && hit.text === text) return hit.problems.map((p) => ({ ...p, path }));
  const starts = lineStarts(text);
  const problems: Problem[] = lintJava(text).map((l) => {
    const line = lineAt(starts, l.from);
    return { path, line: line + 1, column: l.from - starts[line] + 1, severity: l.severity, message: l.message, source: l.source };
  });
  lintCache.set(key, { text, problems });
  return problems;
}

/**
 * The compiler's messages plus live lint of the open Java files (sorted: errors first, then by file and line).
 * `version` changes when the text may have changed (the page passes its settled edit counter, not cursor moves).
 */
export function useProblems(version: number): Problem[] {
  const compile = useEditor((s) => s.compile);
  const open = useEditor((s) => s.open);
  return useMemo(() => {
    const out: Problem[] = [];
    for (const list of Object.values(compile)) for (const d of list) out.push({ path: d.file, line: d.line, column: d.column, severity: d.severity, message: d.message, source: 'javac' });
    for (const k of [...lintCache.keys()]) if (!open.some((f) => normPath(f.path) === k)) lintCache.delete(k);
    for (const f of open) {
      if (langOf(f.path) !== 'java') continue;
      const text = currentText(f.path);
      if (text == null) continue;
      out.push(...lintOpenFile(f.path, text));
    }
    const rank = { error: 0, warning: 1, info: 2 };
    return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.path.localeCompare(b.path) || a.line - b.line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compile, open, version]);
}

function lineStarts(text: string): number[] {
  const s = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) s.push(i + 1);
  return s;
}
function lineAt(starts: number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

type ProblemFilter = 'all' | 'error' | 'warning';
const PROBLEM_FILTERS: readonly ProblemFilter[] = ['all', 'error', 'warning'];

export function ProblemsPanel({ problems, root, compileAt }: { problems: Problem[]; root: string; compileAt: number | null }) {
  const [only, setOnly] = useState<ProblemFilter>('all');
  const list = problems.filter((p) => only === 'all' || p.severity === only);
  const errors = problems.filter((p) => p.severity === 'error').length;
  const warnings = problems.filter((p) => p.severity === 'warning').length;
  return (
    <div className="ed-side-body">
      <div className="seg ed-seg" role="radiogroup" aria-label="Show" onKeyDown={(e) => rovingKeyDown(e, PROBLEM_FILTERS, only, setOnly)}>
        {(
          [
            ['all', `All ${problems.length}`],
            ['error', `Errors ${errors}`],
            ['warning', `Warnings ${warnings}`],
          ] as const
        ).map(([id, label], i) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={only === id}
            tabIndex={rovingTabIndex(PROBLEM_FILTERS, only, i)}
            className={only === id ? 'active' : ''}
            onClick={() => setOnly(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="hint ed-side-note">
        Live checks of the open Java files, and the compiler’s messages from the last Check or Build
        {compileAt ? ` (${new Date(compileAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : ''}.
      </p>
      {list.length === 0 ? (
        <p className="ed-side-note ed-ok">
          <Icon name="check" size={14} /> No problems found.
        </p>
      ) : (
        <ul className="ed-problems" aria-label="Problems">
          {list.map((p, i) => (
            <li key={i}>
              <button type="button" className="ed-problem" onClick={() => void openFile(p.path, { line: p.line, column: p.column })}>
                {/* Hidden text, not aria-label (not allowed on a plain span), in the docs' words: hints, not "info". */}
                <span className={`ed-sev ed-sev-${p.severity}`}>
                  <Icon name={p.severity === 'error' ? 'x' : p.severity === 'warning' ? 'alert' : 'info'} size={12} />
                  <span className="sr-only">{p.severity === 'error' ? 'Error: ' : p.severity === 'warning' ? 'Warning: ' : 'Hint: '}</span>
                </span>
                <span className="ed-problem-text">
                  <span className="ed-problem-msg">{p.message}</span>
                  <span className="ed-problem-where">
                    {/* Lines break after a folder, not inside a name. */}
                    {relPath(root, p.path)
                      .split(/(?<=[\\/])/)
                      .map((part, j) => (
                        <Fragment key={j}>
                          {part}
                          {/[\\/]$/.test(part) && <wbr />}
                        </Fragment>
                      ))}
                    :{p.line}
                    {p.column ? `:${p.column}` : ''} · {p.source}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function problemCounts(problems: Problem[], path?: string | null) {
  const mine = path ? problems.filter((p) => normPath(p.path) === normPath(path)) : problems;
  return { errors: mine.filter((p) => p.severity === 'error').length, warnings: mine.filter((p) => p.severity === 'warning').length };
}
