// Markdown docs for the Help page: path helpers, titles, search snippets, and safe HTML rendering with marked.
import { marked } from 'marked';
import DOMPurify, { type Config as PurifyConfig, type DOMPurify as Purifier } from 'dompurify';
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

/** Kinetic guides with a new file name.  The old file only links to the new one, for links on GitHub; Help skips it. */
const MOVED_GUIDES: Record<string, string> = { 'drive-station.md': 'opmode-control.md' };

/** The path of the guide that replaced the one at `path` (a file in Kinetic's docs folder); null when it did not move. */
export function movedGuide(path: string): string | null {
  const name = path.split(/[\\/]/).pop()!;
  const now = MOVED_GUIDES[name.toLowerCase()];
  return now ? path.slice(0, -name.length) + now : null;
}

const isWinPath = (p: string) => /^[A-Za-z]:[\\/]/.test(p) || p.includes('\\');

/** Folder of an absolute path. */
export function folderOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i >= 0 ? p.slice(0, i) : p;
}

/**
 * Resolves a relative path (with ./ and ../, URL-encoded or not) against an absolute folder.  A Windows network folder
 * (\\server\share\..., a project opened from a school share) keeps its leading \\, and .. never climbs above
 * \\server\share.
 */
export function resolvePath(baseDir: string, rel: string): string {
  let r = rel;
  try {
    r = decodeURIComponent(rel);
  } catch {
    /* keep */
  }
  const sep = isWinPath(baseDir) ? '\\' : '/';
  if (/^[A-Za-z]:[\\/]/.test(r) || r.startsWith('/') || r.startsWith('\\\\')) return r.replace(/[\\/]/g, sep);
  const unc = sep === '\\' && /^[\\/]{2}[^\\/]/.test(baseDir);
  const parts = unc ? baseDir.split(/[\\/]+/).filter(Boolean) : baseDir.split(/[\\/]+/).filter((s, i) => s || i === 0);
  // The root that .. stops at: C: or / (one part), or server and share (two).
  const keep = unc ? 2 : 1;
  for (const seg of r.split(/[\\/]+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > keep) parts.pop();
    } else parts.push(seg);
  }
  const joined = parts.join(sep);
  if (unc) return '\\\\' + joined;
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
  return i < 0 ? null : snippetAt(text, i, q.length, radius);
}

/** snippet() for a match at `i`, `length` characters long. */
export function snippetAt(text: string, i: number, length: number, radius: number): string {
  const a = Math.max(0, i - radius);
  const b = Math.min(text.length, i + length + radius);
  return (a > 0 ? '…' : '') + text.slice(a, b).replace(/[#*_`>|[\]()]|:?-{3,}:?/g, ' ').replace(/\s+/g, ' ').trim() + (b < text.length ? '…' : '');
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

/**
 * Whether a file a doc links to may be opened with its system app (shell.openPath).  An allowlist of document,
 * picture, and plain-text types: openPath RUNS programs and scripts (.bat, .exe, .js, .hta, .lnk...) with their
 * Windows handlers, and a README in a cloned repo is untrusted.  Anything else is only shown in its folder.  Not .xml:
 * with Microsoft Office installed, Windows hands an .xml file with an mso-application line to Word or Excel, and those
 * documents can carry macros.
 */
export function canOpenWithSystem(path: string): boolean {
  return /\.(pdf|txt|log|csv|json|java|kt|kts|gradle|properties|ya?ml|png|jpe?g|gif|webp|bmp|md|markdown)$/i.test(path);
}

export interface RenderedDoc {
  html: string;
  headings: { id: string; text: string; level: number }[];
}

const EXTERNAL = /^(https?:|mailto:)/i;
/** Attributes that make the page load (or open) a URL. */
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'poster', 'background', 'data', 'action', 'formaction']);

/**
 * A network path: //host/share or \\host\share (URL-encoded or not), or any file: URL.  It is never loaded or
 * resolved: on Windows, opening one connects to that host over SMB and sends the user's NTLM credentials, and a README
 * from a cloned repo is untrusted.  Markdown images and links use relative paths.
 */
export function isNetworkPath(ref: string): boolean {
  // As a browser reads a URL: tabs and newlines anywhere, and leading controls and spaces, are ignored.
  let r = ref.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+/, '');
  try {
    r = decodeURIComponent(r);
  } catch {
    /* keep */
  }
  return /^[\\/]{2}/.test(r) || /^file:/i.test(r);
}

/**
 * Whether a link target from a rendered doc may be opened, read, or shown: never a network path, unless the doc itself
 * is on that same share (a project the user opened from \\server\share, whose relative links resolve there).
 */
export function linkTargetAllowed(target: string, fromDocPath: string): boolean {
  if (!isNetworkPath(target)) return true;
  if (!isNetworkPath(fromDocPath)) return false;
  const share = (p: string) => p.replace(/\\/g, '/').split('/').filter(Boolean).slice(0, 2).join('/').toLowerCase();
  return share(target) === share(fromDocPath);
}

/** A URL attribute as the URL parser reads its scheme: C0 controls, spaces, and DEL anywhere are dropped (java&#9;script:). */
const squash = (v: string) => v.replace(/[\u0000-\u0020\u007f]/g, '');

/**
 * Whether a URL attribute may stay: a relative path, #anchor, or drive path (resolved to a local file below), or an
 * http(s), mailto, or raster data:image URL.  Every other scheme (javascript:, vbscript:, data:text/html, file:, and
 * any unknown one) and every network path is dropped.  An allowlist, so a new trick spelling of a scheme fails closed.
 */
export function isSafeUrl(value: string): boolean {
  if (isNetworkPath(value)) return false;
  const v = squash(value);
  if (/^[A-Za-z]:[\\/]/.test(v)) return true; // C:\docs\a.png (not a one-letter scheme)
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(v)) return true; // no scheme: relative, /path, or #anchor
  return /^(https?:|mailto:|data:image\/(png|jpe?g|gif|webp|bmp|avif);)/i.test(v);
}

/**
 * True when an attribute value has a CSS url(...) that is not a plain #fragment.  SVG presentation attributes
 * (filter, mask, clip-path, marker-*, fill, stroke) load their url() targets, and url(//host/share/f.svg#x) from a
 * file: page is an SMB fetch.  Inline SVG in a README only ever needs url(#id).  CSS escapes (\2f) could spell a
 * network path, so anything but a fragment is refused.
 */
export function hasUnsafeCssUrl(value: string): boolean {
  const v = squash(value).toLowerCase();
  if (!v.includes('url(')) return false;
  for (const m of v.matchAll(/url\(([^)]*)\)?/g)) {
    const target = m[1].replace(/^['"]|['"]$/g, '');
    if (!/^#[\w.:-]+$/.test(target)) return true;
  }
  return false;
}

/**
 * Elements removed with their content.  map/area: an <area href> is a link the click handlers would not see.  The SVG
 * animation elements (set, animate...) can set an href (or any attribute) at run time to a value no attribute check
 * here ever sees, for example <set attributeName="href" to="//host/share/a.png">, which is an SMB fetch on Windows.
 * noscript, noembed, noframes, template: their content parses one way where scripting is off and another way (as raw
 * text) where it is on, so a sanitized tree could serialize to HTML that re-parses into new elements (mutation XSS).
 * xmp and plaintext: raw text the serializer writes unescaped, so where a re-parse puts them in MathML their text
 * becomes markup.  mglyph and malignmark: the elements that move MathML content between namespaces on a re-parse.
 * mpath points an animation at a path; feImage loads a URL into a filter, and no README picture needs one.
 */
const REMOVED_TAGS = new Set([
  'script', 'iframe', 'object', 'embed', 'style', 'link', 'meta', 'base', 'form', 'frame', 'frameset', 'portal',
  'noscript', 'noembed', 'noframes', 'template', 'xmp', 'plaintext', 'mglyph', 'malignmark',
  'map', 'area',
  'set', 'animate', 'animatemotion', 'animatetransform', 'animatecolor', 'discard', 'mpath', 'foreignobject', 'feimage',
]);

/**
 * The first pass over untrusted HTML: DOMPurify, a maintained sanitizer that parses the HTML itself and knows the
 * namespace and parser tricks (mutation XSS, DOM clobbering, raw text elements) better than any list here.  HTML, SVG,
 * and SVG filters only (no MathML).  sanitizeTree then runs on its output with Kinetic's own URL rules, and the
 * round-trip check runs last, so a hole in either pass alone is not enough.
 *
 * Its URL rule is tested against every attribute that is not plain text (DOMPurify drops whitespace and controls
 * first), so it has to pass values with no scheme at all (width="50%", d="M0 0", url(#grad)).  It allows what isSafeUrl
 * allows: no scheme, a drive path, http(s), mailto, or a raster data:image, and never a network path (//host).
 */
export const PURIFY_URI = /^(?:(?:https?|mailto):|data:image\/(?:png|jpe?g|gif|webp|bmp|avif);|[a-z]:[\\/]|(?![\\/]{2}|[a-z][a-z0-9+.-]*:))/i;

/**
 * Removed by DOMPurify (with content for the ones in ADD_FORBID_CONTENTS): style; forms and their controls (a task
 * list's <input type="checkbox"> stays, see the hooks); frames and plugins; the SMIL animation elements and
 * foreignObject; templates and the raw text elements; image maps; and dialog (an open one floats over the app).
 */
const PURIFY_CONFIG: PurifyConfig = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: false },
  FORBID_TAGS: [
    ...REMOVED_TAGS,
    'button', 'select', 'option', 'optgroup', 'textarea', 'datalist', 'output', 'dialog',
  ],
  ADD_FORBID_CONTENTS: ['map', 'select', 'datalist', 'object'],
  FORBID_ATTR: ['style', 'srcset', 'srcdoc', 'ping', 'action', 'formaction', 'usemap'],
  ALLOW_DATA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false,
  // Off: with it on, DOMPurify drops any id or name that names a document or form property, which takes ordinary README
  // anchors with it (<a name="scripts">, <div id="hidden">).  Those ids cannot clobber anything here.  sanitizeTree
  // strips every name; the elements document exposes by id (object, and img with a name) are removed or lose that
  // name; and the parse runs in an inert template document.  DOMPurify's own node clobbering checks do not use this flag.
  SANITIZE_DOM: false,
  ALLOWED_URI_REGEXP: PURIFY_URI,
};

/** The window whose DOM parses and sanitizes (the page's own; node tests set a jsdom window with setDomWindow). */
type DomWindow = Window & typeof globalThis;
let domWindow: DomWindow | null = null;
let purifier: Purifier | null = null;

/**
 * For tests in node only: parse and sanitize with this window (a jsdom window) instead of the page's.  null goes back
 * to the page's window.
 */
export function setDomWindow(win: DomWindow | null): void {
  domWindow = win;
  purifier = null;
}

const dom = (): DomWindow => domWindow ?? window;

function getPurifier(): Purifier {
  if (purifier) return purifier;
  const p = DOMPurify(dom());
  // A task list's checkbox is the only form control that stays: disabled, with no attribute but type and checked.
  p.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'input' && (node as Element).getAttribute('type')?.toLowerCase() !== 'checkbox') node.parentNode?.removeChild(node);
  });
  p.addHook('afterSanitizeAttributes', (el) => {
    if (el.localName !== 'input') return;
    for (const a of Array.from(el.attributes)) if (a.name !== 'type' && a.name !== 'checked') el.removeAttribute(a.name);
    el.setAttribute('disabled', '');
  });
  // The parser drops a line break right after <pre> and the serializer does not write it back, so a <pre> whose text
  // starts with a blank line would lose it here (see keepLeadingBreaks).
  p.addHook('afterSanitizeElements', (node) => {
    const el = node as Element;
    if ((el.localName === 'pre' || el.localName === 'listing') && el.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const t = el.firstChild;
      if (t && t.nodeType === 3 && t.nodeValue?.startsWith('\n')) t.nodeValue = '\n' + t.nodeValue;
    }
  });
  purifier = p;
  return p;
}

/** Untrusted HTML through DOMPurify, or null when it cannot run here (no DOM): the caller then refuses the HTML. */
function purify(raw: string): string | null {
  const p = getPurifier();
  return p.isSupported ? p.sanitize(raw, PURIFY_CONFIG) : null;
}

/** The minimal element shape sanitizeTree needs (a DOM Element; tests pass a small fake). */
export interface SanitizeElement {
  readonly localName: string;
  readonly attributes: ArrayLike<{ name: string; value: string }>;
  removeAttribute(name: string): void;
  remove(): void;
}

/**
 * Strips everything under `root` that could run script, navigate the window, or load a network path: the elements in
 * REMOVED_TAGS, event handlers, style, srcdoc, srcset, ping, every URL attribute that isSafeUrl refuses, every
 * attribute with a url() that is not a #fragment, and every attribute whose value holds < or >.  A browser
 * older than Chromium M138 does not escape < and > when it serializes an attribute, so such a value could become markup
 * when the HTML is parsed again.  name goes too: <img name="body"> or name="createElement" would replace that property
 * of document (DOM clobbering) while the doc is shown, which breaks the whole app.  Every data-* attribute goes: the
 * click handlers trust data-doc, data-ext, data-anchor, and data-hash as values Kinetic wrote (renderMarkdown adds its
 * own after this), so an author's <a data-doc="\\host\share\x.pdf"> would open a network path.
 */
export function sanitizeTree(root: { querySelectorAll(sel: string): ArrayLike<SanitizeElement> }): void {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    // localName keeps the SVG camel case (animateMotion), so it is compared lowercased.
    if (REMOVED_TAGS.has(el.localName.toLowerCase())) {
      el.remove();
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name.toLowerCase();
      // srcset is never resolved to a local file here, and a candidate in it could be a network path.
      if (n.startsWith('on') || n.startsWith('data-') || n === 'style' || n === 'srcdoc' || n === 'srcset' || n === 'ping' || n === 'name')
        el.removeAttribute(attr.name);
      else if (/[<>]/.test(attr.value)) el.removeAttribute(attr.name);
      else if (URL_ATTRS.has(n) && !isSafeUrl(attr.value)) el.removeAttribute(attr.name);
      // alt, title, and aria-* are only text (never loaded), so "url(" in a caption stays.
      else if (n !== 'alt' && n !== 'title' && !n.startsWith('aria-') && hasUnsafeCssUrl(attr.value)) el.removeAttribute(attr.name);
    }
  }
}

/**
 * Markdown -> safe HTML.  Relative links get data-doc (absolute path + #hash) so the page can open them in place,
 * external links get data-ext, images point at local files, tables scroll, task lists get a class.  The HTML from marked
 * goes through DOMPurify, then sanitizeTree, and only then gets Kinetic's own data-* attributes (so none can come from
 * the author), and the result must survive the round-trip check or the whole doc is refused.
 */
export function renderMarkdown(md: string, docPath: string): RenderedDoc {
  const raw = marked.parse(md, { async: false, gfm: true, breaks: false }) as string;
  const clean = purify(raw);
  if (clean === null) return { html: UNSAFE_DOC, headings: [] };
  const root = parseHtml(clean);
  // <a name="wiring"></a> (a README's table-of-contents anchor) loses its name below; it becomes an id instead.  An id
  // on an <a> cannot clobber a document property, so a name such as "scripts" or "images" is kept as the id too.
  const named = Array.from(root.querySelectorAll('a[name]'), (a) => [a, a.getAttribute('name') ?? ''] as const);
  sanitizeTree(root);
  const dir = folderOf(docPath);
  const used = new Map<string, number>();
  const headings: RenderedDoc['headings'] = [];
  const heads = 'h1,h2,h3,h4,h5,h6';
  // Ids the author gave other elements: a heading never takes one of them.
  const taken = new Set(Array.from(root.querySelectorAll('[id]'), (e) => (e.matches(heads) ? '' : e.id)).filter(Boolean));
  // The author's own heading id stays (a link to #custom), unless another element (or an earlier heading) has it.
  const kept = new Set<Element>();
  root.querySelectorAll(heads).forEach((h) => {
    const own = h.getAttribute('id');
    if (own && !taken.has(own)) {
      kept.add(h);
      taken.add(own);
    }
  });
  // Then an explicit <a name> anchor, before the slugs, so a heading's slug never takes its name.
  for (const [a, name] of named)
    if (name && !/[<>]/.test(name) && !a.id && !taken.has(name) && root.contains(a)) {
      a.id = name;
      taken.add(name);
    }
  root.querySelectorAll(heads).forEach((h) => {
    let id = kept.has(h) ? h.id : '';
    if (!id) {
      const base = slugify(h.textContent ?? '') || 'section';
      let n = used.get(base) ?? 0;
      id = n ? `${base}-${n}` : base;
      while (taken.has(id)) id = `${base}-${++n}`;
      used.set(base, n + 1);
    }
    taken.add(id);
    h.id = id;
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
    } else if (/^data:/i.test(squash(href))) {
      a.removeAttribute('href'); // a data: image is fine as a picture, never as a link target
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
    const wrap = t.ownerDocument.createElement('div');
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
  const html = serializeChecked(root);
  return html === null ? { html: UNSAFE_DOC, headings: [] } : { html, headings };
}

/**
 * Parsed in a <template> of the live document, not a DOMParser document: the template has the same scripting flag as
 * the page that inserts the result (so noscript and friends parse the same both times), and its content is inert (no
 * image loads or handlers run while it is sanitized).
 */
function parseHtml(raw: string): HTMLElement {
  const tpl = dom().document.createElement('template');
  tpl.innerHTML = `<div>${raw}</div>`;
  return tpl.content.firstElementChild as HTMLElement;
}

/**
 * The HTML of a sanitized tree, or null when it would not parse back into exactly this tree (a serializer and parser
 * mismatch, the root of every mutation XSS): the page would then insert a tree that was never sanitized.
 */
function serializeChecked(root: HTMLElement): string | null {
  normalizeBreaks(root);
  keepLeadingBreaks(root);
  const html = root.innerHTML;
  const back = parseHtml(html);
  keepLeadingBreaks(back);
  return back.innerHTML === html ? html : null;
}

/**
 * HTML from marked (Markdown from a project, which is untrusted) made safe to insert: DOMPurify, sanitizeTree, then the
 * same round-trip check as renderMarkdown.  When DOMPurify cannot run or the check fails, the text alone, escaped.
 */
export function sanitizeHtml(raw: string): string {
  const clean = purify(raw);
  if (clean === null) return escapeHtml(parseHtml(raw).textContent ?? '');
  const root = parseHtml(clean);
  sanitizeTree(root);
  return serializeChecked(root) ?? escapeHtml(root.textContent ?? '');
}

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A carriage return (from &#13; in pasted HTML, or %0D in a link that resolvePath decoded) is written as it is, and the
 * parser turns it into a line break, so a tree with one never parses back the same and the whole doc would be refused.
 * Each becomes a line break here, and a NUL (from %00) is dropped, in text and in attribute values.
 */
function normalizeBreaks(root: HTMLElement): void {
  const fix = (v: string) => v.replace(/\r\n?/g, '\n').replace(/\0/g, '');
  const walker = root.ownerDocument.createTreeWalker(root, dom().NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) if (/[\r\0]/.test(t.nodeValue ?? '')) t.nodeValue = fix(t.nodeValue ?? '');
  root.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) if (/[\r\0]/.test(a.value)) a.value = fix(a.value);
  });
}

/**
 * The parser drops a line break right after <pre> (and <textarea>, <listing>), and Chromium does not write one back, so
 * text in one that starts with a line break (a raw <pre> with a blank first line) would lose it on every parse.  It is
 * doubled before serializing, so the page's own parse gives back exactly this text, and the same is done to the parsed
 * copy before the two are compared.  Only HTML elements: the parser keeps that break in an SVG or MathML <textarea>.
 */
function keepLeadingBreaks(root: HTMLElement): void {
  root.querySelectorAll('pre, textarea, listing').forEach((el) => {
    if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
    const t = el.firstChild;
    if (t && t.nodeType === 3 && t.nodeValue?.startsWith('\n')) t.nodeValue = '\n' + t.nodeValue;
  });
}

/** Shown instead of a document whose HTML would change when it is parsed again. */
export const UNSAFE_DOC = '<p>Kinetic cannot show this document safely. Open it in a text editor to read it.</p>';
