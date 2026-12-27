// Help: the app's markdown docs and the project's docs, rendered with marked.  Relative links open in place
// (resolved against the doc's own folder), external links open in the browser, images load from disk.
// navigate('docs', { path: '<absolute .md>', hash: 'heading-slug' }) opens any markdown file; { home: true } opens
// the index of Kinetic's own docs.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isElectron, native, openExternal } from '../lib/ipc';
import { useNav } from '../lib/nav';
import { useProjectDir } from '../lib/appSettings';
import { notify } from '../components/toast';
import { canOpenWithSystem, docTitle, folderOf, isExampleDoc, linkOrder, linkTargetAllowed, movedGuide, renderMarkdown, type DocEntry } from './docs/markdown';
import { searchDocs, type DocHit } from './docs/search';
import { PRODUCT } from '@shared/names';
import { Icon } from '../components/icons';
import { Callout, EmptyState, PathText, SearchInput } from '../components/pageKit';
import { DesktopOnly } from './code/DesktopOnly';
import { prefersReducedMotion } from '../lib/a11y';
import { joinPath, sameFile } from '../lib/paths';
import './code/code.css';
import './docs/docs.css';

const LAST_DOC_KEY = 'kinetic.help.lastDoc';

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

/** The doc Help opens on its own: the index with `home`, else the last one open, else the index. */
export function startDoc(home: boolean, last: string | null, appDocs: DocEntry[], exampleDocs: DocEntry[], projDocs: DocEntry[]): DocEntry | undefined {
  const find = (path: string | null) => (path ? [...appDocs, ...exampleDocs, ...projDocs].find((d) => sameFile(d.path, path)) : undefined);
  const again = !home && last ? (find(last) ?? find(movedGuide(last))) : undefined;
  return again ?? appDocs[0] ?? projDocs[0];
}

export default function DocsPage() {
  if (!isElectron) {
    return (
      <div className="fade-in">
        <header className="page-header">
          <h1>Help</h1>
          <span className="page-sub">How to use {PRODUCT}, and your project’s own docs.</span>
        </header>
        <DesktopOnly icon="book" title="Help opens in the desktop app" docsLink>
          The help pages are read from disk in the {PRODUCT} desktop app. In a browser, read the Markdown files in the{' '}
          <code className="chip">docs</code> folder of the {PRODUCT} repository.
        </DesktopOnly>
      </div>
    );
  }
  return <DocsDesktop />;
}

function DocsDesktop() {
  const [projectDir] = useProjectDir();
  const params = useNav((s) => s.params);
  const [appDocs, setAppDocs] = useState<DocEntry[]>([]);
  const [exampleDocs, setExampleDocs] = useState<DocEntry[]>([]);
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
      const [top, moved] = await Promise.all([loadDocs(info.docsDir, 'app', false), loadDocs(joinPath(info.docsDir, 'examples'), 'example', false)]);
      // One team's notes are examples, listed apart from the guides so they never read as setup steps.
      const docs = top.filter((d) => !isExampleDoc(d.path) && !movedGuide(d.path));
      const examples = [...top.filter((d) => isExampleDoc(d.path)).map((d) => ({ ...d, group: 'example' as const })), ...moved];
      examples.sort((a, b) => a.title.localeCompare(b.title));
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
        setExampleDocs(examples);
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
      const docs = await loadDocs(joinPath(projectDir, 'docs'), 'project', true);
      const readmePath = joinPath(projectDir, 'README.md');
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

  // Navigation params win; else the last doc; else the README.  F1 opens the README each time it is pressed, and only
  // then (homeDone: the project's docs arriving later must not take the user back to it).
  const homeDone = useRef<unknown>(null);
  useEffect(() => {
    const p = typeof params.path === 'string' ? params.path : null;
    if (p) {
      void open(p, typeof params.hash === 'string' ? params.hash : undefined);
      return;
    }
    const home = params.home === true;
    if (!loaded || (home ? homeDone.current === params : current)) return;
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_DOC_KEY);
    } catch {
      /* ignore */
    }
    const target = startDoc(home, last, appDocs, exampleDocs, projDocs);
    if (!target) return;
    if (home) homeDone.current = params;
    void open(target.path, undefined, home);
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
    // No link ever navigates the app window: an <a> (SVG's too, whose xlink:href is never rewritten) or anything else
    // with an href.  A link with none of the data-* attributes below does nothing.
    const a = (e.target as Element).closest('a, area, [href]');
    if (!a) return;
    e.preventDefault();
    const ext = a.getAttribute('data-ext');
    const anchor = a.getAttribute('data-anchor');
    const doc = a.getAttribute('data-doc');
    if (ext) {
      openExternal(ext, (err) => notify(String(err), 'err'));
    } else if (anchor != null) {
      document.getElementById(anchor)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    } else if (doc && current && linkTargetAllowed(doc, current.path)) {
      // A network path is never opened (it would send the user's NTLM credentials to that host), unless this doc is
      // on that same share.
      const hash = a.getAttribute('data-hash') ?? undefined;
      if (/\.(md|markdown)$/i.test(doc)) void open(doc, hash);
      // openPath runs programs and scripts (.bat, .js, .lnk...), so only safe types open in their app; the rest are
      // shown in their folder.
      else if (canOpenWithSystem(doc))
        void native.shell.openPath(doc).then((err) => {
          if (err) notify(`Cannot open ${doc}: ${err}`, 'err');
        });
      else void native.shell.showItemInFolder(doc);
    }
  };

  const back = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    void open(prev, undefined, false);
  };

  const q = query.trim();
  const shownApp = useMemo(() => searchDocs(appDocs, q), [appDocs, q]);
  const shownProj = useMemo(() => searchDocs(projDocs, q), [projDocs, q]);
  const shownExamples = useMemo(() => searchDocs(exampleDocs, q), [exampleDocs, q]);
  const currentEntry = current ? [...appDocs, ...exampleDocs, ...projDocs].find((d) => sameFile(d.path, current.path)) : undefined;
  // "On this page": the second- and third-level headings of the open doc (shown beside wide articles only).
  const outline = rendered ? rendered.headings.filter((h) => h.level === 2 || h.level === 3) : [];
  const jumpTo = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });

  const navList = (list: DocHit[], label: string) => (
    <ul className="docs-nav-list" aria-label={label}>
      {list.map(({ doc: d, snip, hash }) => {
        const active = !!current && sameFile(current.path, d.path);
        return (
          <li key={d.path}>
            <button className={`docs-nav-item ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => void open(d.path, hash)} title={d.path}>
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
          <SearchInput
            placeholder="Search the docs…"
            aria-label="Search the docs by title or text"
            title="Search every page by its title or its text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="cd-section-label">
            <Icon name="book" size={13} /> {PRODUCT} guides
            {loaded && <span className="docs-count">{shownApp.length}</span>}
          </div>
          {!loaded ? (
            <span className="hint">
              <span className="spinner" aria-hidden /> Loading…
            </span>
          ) : shownApp.length ? (
            navList(shownApp, `${PRODUCT} guides`)
          ) : (
            <span className="hint">{q ? `No guide has all of these words: “${q}”.` : 'No guides found.'}</span>
          )}
          {exampleDocs.length > 0 && (!q || shownExamples.length > 0) && (
            <>
              <div className="cd-section-label" title="Notes from one team's robot: how they wired Kinetic in. Your robot will differ.">
                <Icon name="file" size={13} /> Examples
                <span className="docs-count">{shownExamples.length}</span>
              </div>
              {navList(shownExamples, 'Examples from other teams')}
            </>
          )}
          <div className="cd-section-label">
            <Icon name="folder" size={13} /> Project docs
            {projectDir && <span className="docs-count">{shownProj.length}</span>}
          </div>
          {!projectDir ? (
            <span className="hint">Choose a project on the Code &amp; Deploy page to see its docs here.</span>
          ) : shownProj.length ? (
            navList(shownProj, 'Project docs')
          ) : (
            <span className="hint">{q ? `No project doc has all of these words: “${q}”.` : 'This project has no docs folder or README.'}</span>
          )}
        </nav>
        <main className="panel docs-main">
          {error && (
            <Callout kind="err" role="alert" className="docs-error">
              {error}
            </Callout>
          )}
          {current && rendered ? (
            <>
              <div className="doc-crumb">
                <button
                  className="btn ghost small"
                  onClick={back}
                  disabled={!history.length}
                  aria-label="Back to the previous page"
                  title={history.length ? 'Back to the page you read before' : 'No earlier page yet'}
                >
                  <Icon name="arrowLeft" size={14} /> Back
                </button>
                <span className="badge info">
                  {currentEntry?.group === 'project' ? 'Project' : currentEntry?.group === 'app' ? PRODUCT : currentEntry?.group === 'example' ? 'Example' : 'File'}
                </span>
                {/* A built-in guide lives in the install folder: its path and an editor tell the reader nothing. */}
                {currentEntry?.group !== 'app' && (
                  <>
                    <PathText path={current.path} />
                    <button
                      className="btn ghost small"
                      onClick={() => void native.shell.openPath(current.path)}
                      aria-label="Open this file in its default editor"
                      title="Open the Markdown file in its default editor"
                    >
                      <Icon name="pencil" size={14} /> Open file
                    </button>
                  </>
                )}
              </div>
              {currentEntry?.group === 'example' && (
                <Callout kind="info" className="docs-example-note">
                  This is an example: one team’s notes on how they added {PRODUCT} to their robot. Your robot’s names and files will differ; the{' '}
                  {PRODUCT} guides apply to every team.
                </Callout>
              )}
              <div className={`doc-body ${outline.length >= 3 ? 'has-toc' : ''}`}>
                <article
                  ref={article}
                  key={current.path}
                  className="doc-article"
                  onClick={onArticleClick}
                  dangerouslySetInnerHTML={{ __html: rendered.html }}
                />
                {outline.length >= 3 && (
                  <nav className="doc-toc" aria-label="On this page">
                    <div className="cd-section-label">On this page</div>
                    <ul>
                      {outline.map((h) => (
                        <li key={h.id}>
                          <button className={`l${h.level}`} onClick={() => jumpTo(h.id)}>
                            {h.text}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </nav>
                )}
              </div>
            </>
          ) : (
            loaded &&
            !error && (
              <EmptyState icon="book" title="Choose a page">
                Pick a guide on the left, or search for a word. Start with Getting started if this is your first time with {PRODUCT}.
              </EmptyState>
            )
          )}
        </main>
      </div>
    </div>
  );
}
