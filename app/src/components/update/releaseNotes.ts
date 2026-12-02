// Release notes -> safe HTML for the update prompt and the "what's new" dialog.
//
// The notes come from the update feed: GitHub's releases feed carries the release body already rendered as HTML, a
// generic feed (latest.yml) carries markdown.  Both go through the same allowlist: markdown is rendered with marked
// (raw HTML in it is escaped, not kept), then every element that is not plain text formatting is unwrapped or removed,
// every attribute except a link's http(s) href is dropped, and links are marked data-ext so the click handler opens
// them in the system browser.  No images, scripts, styles, forms, or event handlers survive.
import { Marked } from 'marked';

const md = new Marked({
  gfm: true,
  breaks: false,
  async: false,
  renderer: {
    // Raw HTML inside markdown is shown as text.
    html(token: { text?: string; raw?: string } | string) {
      const text = typeof token === 'string' ? token : token.text ?? token.raw ?? '';
      return escapeHtml(text);
    },
  },
});

/** Elements kept as they are (their attributes are still stripped). */
const KEEP = new Set([
  'P', 'BR', 'HR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'DEL', 'S', 'CODE', 'PRE',
  'BLOCKQUOTE', 'A', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'SPAN', 'DIV', 'DETAILS', 'SUMMARY', 'KBD', 'SUB', 'SUP',
]);
/** Elements removed with everything inside them. */
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'BASE', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'SOURCE', 'FRAME', 'FRAMESET']);

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** True when the text is already HTML (GitHub's feed), not markdown. */
export function looksLikeHtml(text: string): boolean {
  return /^\s*<(p|h[1-6]|ul|ol|div|blockquote|pre|table|details)\b/i.test(text);
}

/** Notes (markdown or HTML) -> sanitized HTML; '' for empty notes. */
export function renderReleaseNotes(notes: string): string {
  const text = (notes ?? '').trim();
  if (!text) return '';
  const raw = looksLikeHtml(text) ? text : (md.parse(text) as string);
  const doc = new DOMParser().parseFromString(`<div id="root">${raw}</div>`, 'text/html');
  const root = doc.getElementById('root');
  if (!root) return '';
  clean(root);
  // Headings inside the notes sit below the dialog title.
  root.querySelectorAll('h1,h2').forEach((h) => {
    const h3 = doc.createElement('h3');
    h3.append(...Array.from(h.childNodes));
    h.replaceWith(h3);
  });
  return root.innerHTML;
}

function clean(el: Element) {
  for (const child of Array.from(el.children)) {
    const tag = child.tagName.toUpperCase();
    if (DROP.has(tag)) {
      child.remove();
      continue;
    }
    clean(child);
    if (!KEEP.has(tag)) {
      child.replaceWith(...Array.from(child.childNodes)); // unknown element: keep its text
      continue;
    }
    const href = tag === 'A' ? (child.getAttribute('href') ?? '').trim() : '';
    for (const attr of Array.from(child.attributes)) child.removeAttribute(attr.name);
    if (tag === 'A') {
      if (/^https?:\/\//i.test(href)) {
        child.setAttribute('href', href);
        child.setAttribute('data-ext', href);
        child.setAttribute('title', href);
        child.setAttribute('rel', 'noreferrer');
      } else {
        child.replaceWith(...Array.from(child.childNodes)); // relative or script link: keep the text only
      }
    }
  }
}
