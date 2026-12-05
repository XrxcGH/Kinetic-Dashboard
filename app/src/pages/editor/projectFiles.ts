// The project's files for the Code Editor's quick open, find in files, and project index.  Uses fs.findFiles, which
// skips build, .git, .gradle, .idea, and node_modules.
import { native } from '../../lib/ipc';
import { joinPath } from '../../lib/paths';
import { isTextPath } from './cm/languages';
import { useEditor } from './editorStore';
import { buildProjectIndex, type ProjectIndex } from './lang/projectIndex';
export { relPath } from './editorLogic';

let cache: { root: string; at: number; files: string[] } | null = null;

/** Every file in the project (cached for 10 s; pass fresh after a change). */
export async function listProjectFiles(root: string, fresh = false): Promise<string[]> {
  if (!fresh && cache && cache.root === root && Date.now() - cache.at < 10_000) return cache.files;
  const files = await native.fs.findFiles(root, '*');
  cache = { root, at: Date.now(), files };
  return files;
}

/** Drops the cached file list (a file was created, renamed, or deleted). */
export function invalidateProjectFiles() {
  cache = null;
}

// Every tree change (New, Rename, Delete, Reload, a clone...) bumps treeVersion: Quick Open and Search then list the
// files as they are now, not a list up to 10 s old.
useEditor.subscribe((s, prev) => {
  if (s.treeVersion !== prev.treeVersion) invalidateProjectFiles();
});


export interface SearchHit {
  path: string;
  line: number;
  column: number;
  text: string;
  length: number;
}

/**
 * Find in files over the project's text files (at most 2000 hits; files over 1 MB skipped).  `openText` gives the
 * editor's text of an open file (null when it is not open), so unsaved changes are searched instead of the disk.
 */
export async function searchProject(
  root: string,
  query: string,
  opts: { caseSensitive: boolean; regex: boolean; wholeWord: boolean },
  signal: { cancelled: boolean },
  openText: (path: string) => string | null = () => null,
): Promise<{ hits: SearchHit[]; files: number; truncated: boolean; error?: string }> {
  let re: RegExp;
  try {
    const src = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(opts.wholeWord ? `\\b(?:${src})\\b` : src, opts.caseSensitive ? 'g' : 'gi');
  } catch (e) {
    return { hits: [], files: 0, truncated: false, error: e instanceof Error ? e.message : String(e) };
  }
  const files = (await listProjectFiles(root)).filter(isTextPath);
  const hits: SearchHit[] = [];
  let searched = 0;
  for (const f of files) {
    if (signal.cancelled) break;
    let text = openText(f);
    if (text == null) {
      const st = await native.fs.stat(f).catch(() => null);
      if (!st || st.size > 1024 * 1024) continue;
      text = await native.fs.readText(f).catch(() => null);
    }
    if (text == null) continue;
    searched++;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(lines[i]))) {
        hits.push({ path: f, line: i + 1, column: m.index + 1, text: lines[i], length: Math.max(m[0].length, 1) });
        if (hits.length >= 2000) return { hits, files: searched, truncated: true };
        if (!m[0].length) re.lastIndex++;
      }
    }
  }
  return { hits, files: searched, truncated: false };
}

/** Index of the project's Java code (TeamCode when it exists, else the whole folder; at most 800 files). */
export async function indexProject(root: string): Promise<ProjectIndex> {
  const teamCode = joinPath(root, 'TeamCode');
  const base = (await native.fs.exists(teamCode)) ? teamCode : root;
  const paths = (await native.fs.findFiles(base, '*.java')).slice(0, 800);
  const files: { path: string; text: string }[] = [];
  for (const p of paths) {
    const text = await native.fs.readText(p).catch(() => null);
    if (text != null && text.length < 512 * 1024) files.push({ path: p, text });
  }
  return buildProjectIndex(files);
}
