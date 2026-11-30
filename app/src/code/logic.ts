// Pure helpers for the Code & Deploy page (no React, no IPC): log line classes, build result, robot vs local code.
import type { BuildInfo } from '@shared/protocol';

export type LineKind = 'error' | 'warn' | 'ok' | 'fail' | 'task' | 'info' | 'plain';

/** Classifies one console line for coloring (Gradle, javac, adb, git output). */
export function classifyLine(text: string, stream?: 'stdout' | 'stderr' | 'info'): LineKind {
  if (/BUILD SUCCESSFUL|^Success\s*$|^Cloned into|^APK: /.test(text)) return 'ok';
  if (/BUILD FAILED|^Failure \[|FAILURE: Build failed/.test(text)) return 'fail';
  if (/^e: |\berror:|^\s*error\b|What went wrong|Exception\b|^ERROR\b|^fatal:|^adb: error|INSTALL_FAILED/i.test(text)) return 'error';
  if (/^w: |\bwarning:|^WARNING\b|\bdeprecat/i.test(text)) return 'warn';
  if (/^> Task /.test(text)) return 'task';
  if (stream === 'info') return 'info';
  return 'plain';
}

/** "BUILD SUCCESSFUL in 1m 2s" -> "1m 2s". */
export function gradleDuration(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 50; i--) {
    const m = /BUILD (?:SUCCESSFUL|FAILED) in (.+)$/.exec(lines[i]);
    if (m) return m[1];
  }
  return null;
}

/** First compiler errors (file:line: error: message) for a short summary under the console. */
export function firstErrors(lines: string[], max = 3): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const m = /([^\\/]+\.(?:java|kt|gradle)):(\d+): error: (.+)$/.exec(l);
    if (m) out.push(`${m[1]}:${m[2]}: ${m[3]}`);
    if (out.length >= max) break;
  }
  return out;
}

export interface CodeComparison {
  kind: 'same' | 'same-dirty' | 'different' | 'unknown' | 'no-build';
  text: string;
}

/** Compares the robot's BuildInfo with the local HEAD. */
export function compareRobotCode(build: BuildInfo | null | undefined, localHead: string | null | undefined, localDirty?: boolean): CodeComparison {
  if (!build) return { kind: 'no-build', text: 'The robot did not send build info (its code was built without the robot library).' };
  if (!build.commit) return { kind: 'unknown', text: 'The robot did not send a commit (the code was built outside a git folder).' };
  const short = build.commit.slice(0, 7);
  const when = build.time ? formatWhen(build.time) : 'at an unknown time';
  const who = build.user ? ` by ${build.user}${build.host ? ` on ${build.host}` : ''}` : '';
  const changes = `uncommitted changes: ${build.dirty ? 'yes' : 'no'}`;
  if (localHead && sameCommit(build.commit, localHead)) {
    if (build.dirty) return { kind: 'same-dirty', text: `The robot runs your current commit ${short}, plus uncommitted changes (built ${when}${who}).` };
    return { kind: 'same', text: `The robot runs your current commit ${short}${localDirty ? '; you have uncommitted changes that are not on the robot' : ''}.` };
  }
  return { kind: 'different', text: `The robot runs ${short} on ${build.branch ?? 'an unknown branch'}, built ${when}${who}; ${changes}.` };
}

export function sameCommit(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (!x || !y) return false;
  return x.length >= 7 && y.length >= 7 && (x.startsWith(y) || y.startsWith(x));
}

export function formatWhen(iso: string | number | Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const diff = Date.now() - d.getTime();
  const min = Math.round(diff / 60000);
  const abs = d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (diff >= 0 && min < 1) return `just now (${abs})`;
  if (diff >= 0 && min < 60) return `${min} min ago (${abs})`;
  if (diff >= 0 && min < 60 * 24) return `${Math.round(min / 60)} h ago (${abs})`;
  return abs;
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export function formatSize(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Folder name git clone creates for a URL. */
export function repoFolderName(url: string): string {
  const base = url.trim().replace(/[\\/]+$/, '').split(/[\\/:]/).pop() || 'repo';
  return base.replace(/\.git$/i, '') || 'repo';
}

/** https://github.com/owner/repo for an https or ssh remote URL (null for other hosts). */
export function githubPage(remote: string | null | undefined): string | null {
  if (!remote) return null;
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(remote.trim());
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

/** Joins a folder and a relative path with the folder's separator style. */
export function joinPath(dir: string, rel: string): string {
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.replace(/[\\/]+$/, '') + sep + rel.split(/[\\/]+/).join(sep);
}

export function dirName(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i > 0 ? p.slice(0, i) : p;
}

export function baseName(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return p.slice(i + 1);
}
