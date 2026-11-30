// Help: the app's markdown docs and the project's docs, rendered with marked.  Relative links open in place
// (resolved against the doc's own folder), external links open in the browser, images load from disk.
// navigate('docs', { path: '<absolute .md>', hash: 'heading-slug' }) opens any markdown file.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isElectron, native } from '../lib/ipc';
import { useNav } from '../lib/nav';
import { useProjectDir } from '../components/appSettings';
import { notify } from '../components/toast';
import { docTitle, folderOf, linkOrder, renderMarkdown, snippet, type DocEntry } from '../code/docs';
import { PRODUCT } from '../code/names';
import '../code/code.css';

const LAST_DOC_KEY = 'kinetic.help.lastDoc';

function sameFile(a: string, b: string) {
  return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}

async function loadDocs(dir: string, group: DocEntry['group'], recursive: boolean): Promise<DocEntry[]> {
  if (!dir || !(await native.fs.exists(dir))) return [];
  const files = (await native.fs.findFiles(dir, '*.md')).filter((f) => recursive || sameFile(folderOf(f), dir));
  const out = await Promise.all(
    files.map(async (path) => {
      const text = await native.fs.readText(path).catch(() => '');
      return { path, text, title: docTitle(text, path), group };
    }),
  );
  return out;
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export default function DocsPage() {
  if (!isElectron) {
    return (
      <div className="fade-in">
        <header className="page-header">
          <h1>Help</h1>
        </header>
        <div className="panel empty">
          <strong>The help pages are read from disk in the {PRODUCT} desktop app.</strong> In a browser, read the markdown files in the{' '}
          <code className="chip">docs</code> folder of the {PRODUCT} repository.
        </div>
      </div>
    );
  }
  return <DocsDesktop />;
}

function DocsDesktop() {
  const [projectDir] = useProjectDir();
  const params = useNav((s) => s.params);
  const [appDocs, setAppDocs] = useState<DocEntry[]>([]);
  const [projDocs, setProjDocs] = useState<DocEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [current, setCurrent] = useState<{ path: string; text: string; hash?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const article = useRef<HTMLElement>(null);

  // ---- lists
  useEffect(() => {
    let alive = true;
    (async () => {
      const info = await native.app.info();
      const docs = await loadDocs(info.docsDir, 'app', false);
      const readme = docs.find((d) => /readme\.md$/i.test(d.path));
      const order = readme ? linkOrder(readme.text) : [];
      const rank = (d: DocEntry) => {
        if (d === readme) return -1;
        const i = order.indexOf(d.path.split(/[\\/]/).pop()!.toLowerCase());
        return i < 0 ? 1000 : i;
      };
      docs.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
      if (alive) {
        setAppDocs(docs);
        setLoaded(true);
      }
    })().catch((e) => {
      if (alive) {
        setError(String(e));
        setLoaded(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    if (!projectDir) {
      setProjDocs([]);
      return;
    }
    (async () => {
      const sep = projectDir.includes('\\') ? '\\' : '/';
      const docs = await loadDocs(`${projectDir}${sep}docs`, 'project', true);
      const readmePath = `${projectDir}${sep}README.md`;
      if (await native.fs.exists(readmePath)) {
        const text = await native.fs.readText(readmePath).catch(() => '');
        docs.unshift({ path: readmePath, text, title: `${docTitle(text, readmePath)} (README)`, group: 'project' });
      }
      if (alive) setProjDocs(docs);
    })().catch(() => alive && setProjDocs([]));
    return () => {
      alive = false;
    };
  }, [projectDir]);

  // ---- open a doc
  const open = useCallback(
    async (path: string, hash?: string, pushHistory = true) => {
      try {
        const text = await native.fs.readText(path);
        setCurrent((cur) => {
          if (pushHistory && cur && !sameFile(cur.path, path)) setHistory((h) => [...h.slice(-30), cur.path]);
          return { path, text, hash };
        });
        setError(null);
        try {
          localStorage.setItem(LAST_DOC_KEY, path);
        } catch {
          /* ignore */
        }
      } catch (e) {
        setError(`Cannot open ${path}: ${e instanceof Error ? e.message : e}`);
      }
    },
    [],
  );

  // Navigation params win; else the last doc; else the README.
  useEffect(() => {
    const p = typeof params.path === 'string' ? params.path : null;
    if (p) {
      void open(p, typeof params.hash === 'string' ? params.hash : undefined);
      return;
    }
    if (current || !loaded) return;
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_DOC_KEY);
    } catch {
      /* ignore */
    }
    const all = [...appDocs, ...projDocs];
    const target = (last && all.find((d) => sameFile(d.path, last!))) || appDocs[0] || projDocs[0];
    if (target) void open(target.path, undefined, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, loaded, projDocs.length]);

  const rendered = useMemo(() => (current ? renderMarkdown(current.text, current.path) : null), [current]);

  // Scroll to the hash (or the top) after rendering.
  useEffect(() => {
    if (!rendered) return;
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    requestAnimationFrame(() => {
      const el = current?.hash ? document.getElementById(current.hash) : null;
      if (el) el.scrollIntoView({ behavior, block: 'start' });
      else article.current?.closest('.page')?.scrollTo({ top: 0 });
    });
  }, [rendered, current?.hash]);

  const onArticleClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    const ext = a.getAttribute('data-ext');
    const anchor = a.getAttribute('data-anchor');
    const doc = a.getAttribute('data-doc');
    if (ext) {
      e.preventDefault();
      void native.shell.openExternal(ext).catch((err) => notify(String(err), 'err'));
    } else if (anchor != null) {
      e.preventDefault();
      document.getElementById(anchor)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    } else if (doc) {
      e.preventDefault();
      const hash = a.getAttribute('data-hash') ?? undefined;
      if (/\.(md|markdown)$/i.test(doc)) void open(doc, hash);
      else
        void native.shell.openPath(doc).then((err) => {
          if (err) notify(`Cannot open ${doc}: ${err}`, 'err');
        });
    }
  };

  const back = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    void open(prev, undefined, false);
  };

  const q = query.trim();
  const filter = (list: DocEntry[]) =>
    q ? list.filter((d) => d.title.toLowerCase().includes(q.toLowerCase()) || d.text.toLowerCase().includes(q.toLowerCase())) : list;
  const shownApp = filter(appDocs);
  const shownProj = filter(projDocs);
  const currentEntry = current ? [...appDocs, ...projDocs].find((d) => sameFile(d.path, current.path)) : undefined;

  const navList = (list: DocEntry[], label: string) => (
    <ul className="docs-nav-list" aria-label={label}>
      {list.map((d) => {
        const active = !!current && sameFile(current.path, d.path);
        const snip = q && !d.title.toLowerCase().includes(q.toLowerCase()) ? snippet(d.text, q, 36) : null;
        return (
          <li key={d.path}>
            <button className={`docs-nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => void open(d.path)} title={d.path}>
              <span>{d.title}</span>
              {snip && <span className="docs-snippet">{snip}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="fade-in">
      <header className="page-header">
        <h1>Help</h1>
        <span className="page-sub">How to use {PRODUCT}, and your project’s own docs.</span>
      </header>
      <div className="docs-layout">
        <nav className="panel docs-nav" aria-label="Help pages">
          <input
            className="input"
            type="search"
            placeholder="Search the docs…"
            aria-label="Search the docs by title or text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="cd-section-label">{PRODUCT} guides</div>
          {!loaded ? (
            <span className="hint">
              <span className="spinner" aria-hidden /> Loading…
            </span>
          ) : shownApp.length ? (
            navList(shownApp, `${PRODUCT} guides`)
          ) : (
            <span className="hint">{q ? 'No match.' : 'No guides found.'}</span>
          )}
          <div className="cd-section-label">Project docs</div>
          {!projectDir ? (
            <span className="hint">Choose a project on the Code &amp; Deploy page to see its docs here.</span>
          ) : shownProj.length ? (
            navList(shownProj, 'Project docs')
          ) : (
            <span className="hint">{q ? 'No match.' : 'This project has no docs folder or README.'}</span>
          )}
        </nav>
        <main className="panel docs-main">
          {error && (
            <div className="cd-callout err" role="alert" style={{ marginBottom: 12 }}>
              <span className="cd-callout-icon" aria-hidden>
                ✕
              </span>
              <div className="cd-callout-body">{error}</div>
            </div>
          )}
          {current && rendered ? (
            <>
              <div className="doc-crumb">
                <button className="btn ghost small" onClick={back} disabled={!history.length} aria-label="Back to the previous page">
                  ← Back
                </button>
                <span className="badge off">{currentEntry?.group === 'project' ? 'Project' : currentEntry?.group === 'app' ? PRODUCT : 'File'}</span>
                <span className="truncate mono" title={current.path} style={{ flex: '1 1 200px', minWidth: 0 }}>
                  {current.path}
                </span>
                <button className="btn ghost small" onClick={() => void native.shell.openPath(current.path)} aria-label="Open this file in its default editor">
                  ✎ Open file
                </button>
              </div>
              <article
                ref={article}
                key={current.path}
                className="doc-article"
                onClick={onArticleClick}
                dangerouslySetInnerHTML={{ __html: rendered.html }}
              />
            </>
          ) : (
            loaded && !error && <div className="empty">Choose a page on the left.</div>
          )}
        </main>
      </div>
    </div>
  );
}
