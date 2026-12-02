// Markdown text and links of a Test Day checklist: inline markdown, and relative links that open on the Help page.
import { marked } from 'marked';
import { isElectron, native } from '../../lib/ipc';
import { navigate } from '../../lib/nav';

export function joinPath(dir: string, ...parts: string[]) {
  const sep = dir.includes('\\') ? '\\' : '/';
  return [dir.replace(/[\\/]+$/, ''), ...parts].join(sep);
}
export function dirOf(file: string) {
  return file.replace(/[\\/][^\\/]*$/, '');
}
export function inlineHtml(md: string): string {
  try {
    return marked.parseInline(md, { async: false }) as string;
  } catch {
    return md;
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
  } else if (href && baseDir) {
    const [p, hash] = href.split('#');
    navigate('docs', { path: joinPath(baseDir, ...p.split('/')), hash });
  }
}
