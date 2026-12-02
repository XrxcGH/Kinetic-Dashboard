// Markdown docs for the Help page: path helpers, titles, search snippets, and safe HTML rendering with marked.
import { marked } from 'marked';
import { LOCAL_FILE_SCHEME } from '@shared/names';

export interface DocEntry {
  path: string; // absolute
  title: string;
  /** 'example' = shipped with the app, but one team's notes (docs/team-*.md or docs/examples/*.md), not a guide. */
  group: 'app' | 'example' | 'project' | 'other';
  text: string;
}

/** true for an app doc that is an example from one team (docs/team-<n>.md, or anything under docs/examples/). */
export function isExampleDoc(path: string): boolean {
  return /(^|[\\/])team-[^\\/]*\.md$/i.test(path) || /[\\/]examples[\\/][^\\/]+\.md$/i.test(path);
}

const isWinPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.includes('\\');

/** Folder of an absolute path. */
export function folderOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i >= 0 ? p.slice(0, i) : p;
}

/** Resolves a relative path (with ./ and ../, URL-encoded or not) against an absolute folder. */
export function resolvePath(baseDir: string, rel: string): string {
  let r = rel;
  try {
    r = decodeURIComponent(rel);
  } catch {
    /* keep */
  }
  const sep = isWinPath(baseDir) ? '\\' : '/';
  if (/^[A-Za-z]:[\\/]/.test(r) || r.startsWith('/') || r.startsWith('\\\\')) return r.replace(/[\\/]/g, sep);
  const parts = baseDir.split(/[\\/]+/).filter((s, i) => s || i === 0);
  for (const seg of r.split(/[\\/]+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 1) parts.pop();
    } else parts.push(seg);
  }
  const joined = parts.join(sep);
  return baseDir.startsWith('/') && !joined.startsWith('/') ? '/' + joined : joined;
}

/** kinetic-file://local/C:/docs/img.png: the main process serves local images under this scheme. */
export function localFileUrl(absPath: string): string {
  const p = absPath.replace(/\\/g, '/');
  return `${LOCAL_FILE_SCHEME}://local/${encodeURI(p.startsWith('/') ? p.slice(1) : p).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

/** GitHub-style heading anchor. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

export function docTitle(text: string, path: string): string {
  const m = /^#\s+(.+?)\s*#*\s*$/m.exec(text);
  if (m) return m[1].replace(/[*_`]/g, '');
  const name = path.split(/[\\/]/).pop() ?? path;
  return name.replace(/\.md$/i, '').replace(/[-_]/g, ' ');
}

/** A short text around the first match of `q` (plain text, for the search list). */
export function snippet(text: string, q: string, radius = 50): string | null {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const a = Math.max(0, i - radius);
  const b = Math.min(text.length, i + q.length + radius);
  return (a > 0 ? '…' : '') + text.slice(a, b).replace(/[#*_`>|[\]()]/g, ' ').replace(/\s+/g, ' ').trim() + (b < text.length ? '…' : '');
}

/** Order of the links in a README (so the nav follows the README's order). */
export function linkOrder(readme: string): string[] {
  const out: string[] = [];
  for (const m of readme.matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/gi)) {
    const name = m[1].split('/').pop()!.toLowerCase();
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

export interface RenderedDoc {
  html: string;
  headings: { id: string; text: string; level: number }[];
}

const EXTERNAL = /^(https?:|mailto:)/i;

/**
 * Markdown -> safe HTML.  Relative links get data-doc (absolute path + #hash) so the page can open them in place,
 * external links get data-ext, images point at local files, tables scroll, task lists get a class.
 */
export function renderMarkdown(md: string, docPath: string): RenderedDoc {
  const raw = marked.parse(md, { async: false, gfm: true, breaks: false }) as string;
  const dom = new DOMParser().parseFromString(`<div id="root">${raw}</div>`, 'text/html');
  const root = dom.getElementById('root')!;
  root.querySelectorAll('script,iframe,object,embed,style,link,meta,base,form,frame,frameset').forEach((e) => e.remove());
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) {
      const n = attr.name.toLowerCase();
      if (n.startsWith('on') || n === 'style' || n === 'srcdoc') el.removeAttribute(attr.name);
      else if ((n === 'href' || n === 'src' || n === 'xlink:href') && /^\s*(javascript|vbscript|data:text)/i.test(attr.value)) el.removeAttribute(attr.name);
    }
  });
  const dir = folderOf(docPath);
  const used = new Map<string, number>();
  const headings: RenderedDoc['headings'] = [];
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
    const base = slugify(h.textContent ?? '') || 'section';
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    h.id = n ? `${base}-${n}` : base;
    headings.push({ id: h.id, text: h.textContent ?? '', level: Number(h.tagName[1]) });
  });
  root.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    if (EXTERNAL.test(href)) {
      a.setAttribute('data-ext', href);
      a.setAttribute('title', href);
      a.setAttribute('rel', 'noreferrer');
    } else if (href.startsWith('#')) {
      a.setAttribute('data-anchor', href.slice(1));
    } else {
      const [file, hash] = href.split('#');
      a.setAttribute('data-doc', resolvePath(dir, file));
      if (hash) a.setAttribute('data-hash', hash);
    }
  });
  root.querySelectorAll('img[src]').forEach((img) => {
    const src = img.getAttribute('src') ?? '';
    if (!/^(https?:|data:image\/)/i.test(src)) img.setAttribute('src', localFileUrl(resolvePath(dir, src)));
    img.setAttribute('loading', 'lazy');
    if (!img.hasAttribute('alt')) img.setAttribute('alt', '');
  });
  root.querySelectorAll('table').forEach((t) => {
    const wrap = dom.createElement('div');
    wrap.className = 'table-wrap';
    t.replaceWith(wrap);
    wrap.appendChild(t);
  });
  root.querySelectorAll('li > input[type="checkbox"]').forEach((cb) => {
    const li = cb.parentElement!;
    li.classList.add('task');
    cb.setAttribute('aria-label', cb.hasAttribute('checked') ? 'Done' : 'Not done');
    cb.setAttribute('tabindex', '-1');
  });
  return { html: root.innerHTML, headings };
}
