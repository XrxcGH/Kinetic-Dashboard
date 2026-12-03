// git.* channels and the git part of project.info.  Every call is `git -C <dir> ...` without a shell.
import path from 'node:path';
import type { CommandResult, GitBranch, GitCommit, GitFileStatus, ProcHandle, ProjectInfo } from '../../shared/ipc';
import { parseStatus } from '../lib/parse';
import { startProc } from './proc';
import { absPath, notOption, run, str, type Handler } from './util';

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', LANG: 'C' };
/** `git log --format`: hash, subject, committer date (ISO), author name, separated by U+001F. */
const COMMIT_FORMAT = '--format=%H%x1f%s%x1f%cI%x1f%an';

function parseCommit(line: string): GitCommit {
  const [hash, subject, date, author] = line.split('\x1f');
  return { hash, subject, date, author };
}

export function git(dir: string, args: string[], timeoutMs = 60_000): Promise<CommandResult> {
  return run('git', ['-C', dir, ...args], { env: GIT_ENV, timeoutMs });
}

export async function gitInfo(dir: string): Promise<ProjectInfo['git']> {
  const st = await git(dir, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all'], 20_000);
  if (!st.ok) return null;
  const s = parseStatus(st.stdout);
  const [remote, last] = await Promise.all([
    git(dir, ['remote', 'get-url', 'origin'], 10_000),
    git(dir, ['log', '-1', COMMIT_FORMAT], 10_000),
  ]);
  const lastCommit = last.ok && last.stdout.trim() ? parseCommit(last.stdout.trim()) : null;
  let branch = s.branch;
  if (branch === '(detached)' && lastCommit) branch = `(detached at ${lastCommit.hash.slice(0, 7)})`;
  return {
    branch,
    dirty: s.files.length > 0,
    changedFiles: s.files,
    remote: remote.ok ? remote.stdout.trim() || null : null,
    ahead: s.ahead,
    behind: s.behind,
    lastCommit,
  };
}

async function branches(dirArg: unknown): Promise<GitBranch[]> {
  const dir = absPath(dirArg, 'dir');
  const r = await git(dir, ['for-each-ref', '--format=%(refname)%1f%(committerdate:iso-strict)%1f%(HEAD)', 'refs/heads', 'refs/remotes']);
  if (!r.ok) throw new Error(r.stderr.trim() || 'git for-each-ref failed');
  const out: GitBranch[] = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [ref, date, head] = line.split('\x1f');
    if (ref.startsWith('refs/heads/')) out.push({ name: ref.slice(11), current: head === '*', remote: false, lastCommitDate: date });
    else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) out.push({ name: ref.slice(13), current: false, remote: true, lastCommitDate: date });
  }
  return out;
}

async function checkout(dirArg: unknown, branchArg: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const branch = notOption(branchArg, 'branch');
  const list = await branches(dir);
  const remote = list.find((b) => b.remote && b.name === branch);
  if (remote) {
    // origin/foo: switch to the local foo (creating it to track origin/foo when missing).
    const local = branch.slice(branch.indexOf('/') + 1);
    if (list.some((b) => !b.remote && b.name === local)) return git(dir, ['checkout', local, '--']);
    return git(dir, ['checkout', '--track', branch, '--']);
  }
  return git(dir, ['checkout', branch, '--']);
}

function repoName(url: string): string {
  const base = url.replace(/[\\/]+$/, '').split(/[\\/:]/).pop() || 'repo';
  return base.replace(/\.git$/i, '') || 'repo';
}

function clone(urlArg: unknown, parentArg: unknown, branchArg: unknown): ProcHandle {
  const url = notOption(urlArg, 'url');
  const parent = absPath(parentArg, 'parentDir');
  const target = path.join(parent, repoName(url));
  const args = ['clone', '--progress'];
  if (typeof branchArg === 'string' && branchArg.trim()) args.push('--branch', notOption(branchArg, 'branch'));
  args.push('--', url, target);
  return startProc('git', args, {
    cwd: parent,
    env: GIT_ENV,
    banner: `> git clone ${url} "${target}"`,
    label: 'git clone',
  });
}

async function log(dirArg: unknown, n: unknown): Promise<GitCommit[]> {
  const dir = absPath(dirArg, 'dir');
  const count = typeof n === 'number' && n > 0 ? Math.min(500, Math.floor(n)) : 20;
  const r = await git(dir, ['log', `-${count}`, COMMIT_FORMAT]);
  if (!r.ok) return [];
  return r.stdout.split(/\r?\n/).filter(Boolean).map(parseCommit);
}

async function diff(dirArg: unknown): Promise<string> {
  const dir = absPath(dirArg, 'dir');
  const r = await git(dir, ['diff', 'HEAD']);
  const text = r.ok ? r.stdout : (await git(dir, ['diff'])).stdout;
  return text.length > 1_000_000 ? text.slice(0, 1_000_000) + '\n... (diff truncated)' : text;
}

async function commit(dirArg: unknown, messageArg: unknown, filesArg: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const message = str(messageArg, 'message').trim();
  if (!message) return { ok: false, code: -1, stdout: '', stderr: 'The commit message is empty.' };
  if (Array.isArray(filesArg) && filesArg.length) {
    const files = filesArg.map((f, i) => str(f, `files[${i}]`));
    const add = await git(dir, ['add', '--', ...files]);
    if (!add.ok) return add;
    return git(dir, ['commit', '-m', message, '--', ...files]);
  }
  return git(dir, ['commit', '-a', '-m', message]);
}

/**
 * git.status(dir, file?): uncommitted changes of the work tree or of one file (porcelain v1 -z through parseStatus, as
 * gitInfo reads it), so a writer can warn before it edits a file with the student's own changes (MECHANISM-TOOLS-SPEC
 * §4.2.5 rule 7).  A folder outside git (or no git installed) answers repo false; it never throws for that.
 */
export async function gitStatus(dirArg: unknown, fileArg?: unknown): Promise<GitFileStatus> {
  const dir = absPath(dirArg, 'dir');
  const file = fileArg === undefined || fileArg === null || fileArg === '' ? null : str(fileArg, 'file');
  if (file !== null && file.includes('\0')) throw new Error('file is invalid');
  const none: GitFileStatus = { repo: false, tracked: false, dirty: false, files: [] };
  const inside = await git(dir, ['rev-parse', '--is-inside-work-tree'], 10_000);
  if (!inside.ok || inside.stdout.trim() !== 'true') return none;
  // :(literal) so a file name with *, ?, or [ in it is never read as a pattern.
  const spec = file === null ? [] : ['--', ':(literal)' + (path.isAbsolute(file) ? path.relative(dir, file) || '.' : file).replace(/\\/g, '/')];
  const st = await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', ...spec], 20_000);
  if (!st.ok) return { ...none, repo: true, tracked: file === null };
  const files = parseStatus(st.stdout).files.map((f) => f.replace(/\\/g, '/'));
  let tracked = true;
  if (file !== null) tracked = (await git(dir, ['ls-files', '--error-unmatch', ...spec], 10_000)).ok;
  return { repo: true, tracked, dirty: files.length > 0, files };
}

export const gitHandlers = {
  'git.status': gitStatus,
  'git.branches': branches,
  'git.checkout': checkout,
  'git.fetch': (dir) => git(absPath(dir, 'dir'), ['fetch', '--prune'], 120_000),
  'git.pull': (dir) => git(absPath(dir, 'dir'), ['pull', '--ff-only'], 180_000),
  'git.clone': clone,
  'git.log': log,
  'git.diff': diff,
  'git.commit': commit,
} satisfies Record<string, Handler>;
