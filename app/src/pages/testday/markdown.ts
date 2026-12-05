// Markdown text and links of a Test Day checklist: inline markdown, and relative links that open on the Help page.
// A checklist comes from the project (a cloned repo is untrusted), so its HTML goes through the Help page's sanitizer.
import { marked } from 'marked';
import { isElectron, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';
import { isNetworkPath, sanitizeHtml } from '../docs/markdown';

export function joinPath(dir: string, ...parts: string[]) {
  const sep = dir.includes('\\') ? '\\' : '/';
  return [dir.replace(/[\\/]+$/, ''), ...parts].join(sep);
}
export function dirOf(file: string) {
  return file.replace(/[\\/][^\\/]*$/, '');
}
const escapeText = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function inlineHtml(md: string): string {
  try {
    return sanitizeHtml(marked.parseInline(md, { async: false }) as string);
  } catch {
    return escapeText(md);
  }
}

/** A block of checklist Markdown as safe HTML. */
export function blockHtml(md: string): string {
  try {
    return sanitizeHtml(marked.parse(md, { async: false }) as string);
  } catch {
    return escapeText(md);
  }
}

/** Relative .md links open on the Help page; web links open in the browser. */
export function handleLink(e: React.MouseEvent, baseDir: string) {
  const a = (e.target as HTMLElement).closest('a');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  e.preventDefault();
  e.stopPropagation();
  if (/^https?:/.test(href)) {
    if (isElectron) void native.shell.openExternal(href);
    else window.open(href, '_blank');
  } else if (href && baseDir && !isNetworkPath(href)) {
    const [p, hash] = href.split('#');
    navigate('docs', { path: joinPath(baseDir, ...p.split('/')), hash });
  }
}
