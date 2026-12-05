// git.* channels and the git part of project.info.  Every call is `git -C <dir> ...` without a shell.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CommandResult, GitBranch, GitCommit, GitFileStatus, GitStash, ProcHandle, ProjectInfo } from '../../shared/ipc';
import { parseStatus } from '../lib/parse';
import { startProc } from './proc';
import { absPath, notOption, run, str, type Handler } from './util';

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', LANG: 'C' };
/** `git log --format`: hash, subject, committer date (ISO), author name, parent hashes, separated by U+001F. */
const COMMIT_FORMAT = '--format=%H%x1f%s%x1f%cI%x1f%an%x1f%P';

function parseCommit(line: string): GitCommit {
  const [hash, subject, date, author, parents] = line.split('\x1f');
  const c: GitCommit = { hash, subject, date, author };
  if ((parents ?? '').trim().split(/\s+/).filter(Boolean).length > 1) c.merge = true;
  return c;
}

const fail = (stderr: string): CommandResult => ({ ok: false, code: 1, stdout: '', stderr });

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

async function log(dirArg: unknown, n: unknown, refArg?: unknown): Promise<GitCommit[]> {
  const dir = absPath(dirArg, 'dir');
  const count = typeof n === 'number' && n > 0 ? Math.min(500, Math.floor(n)) : 20;
  const ref = typeof refArg === 'string' && refArg.trim() ? [notOption(refArg, 'ref')] : [];
  const r = await git(dir, ['log', `-${count}`, COMMIT_FORMAT, ...ref, '--']);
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

/** A commit hash (4 to 40 hex digits): the only form these channels take, so nothing is read as an option or a path. */
function commitHash(v: unknown): string {
  const h = str(v, 'commit').trim();
  if (!/^[0-9a-f]{4,40}$/i.test(h)) throw new Error(`Not a commit hash: ${h}`);
  return h;
}

/** Test an older version: check the commit out on its own (detached), leaving every branch as it is. */
async function checkoutCommit(dirArg: unknown, hashArg: unknown): Promise<CommandResult> {
  return git(absPath(dirArg, 'dir'), ['checkout', '--detach', commitHash(hashArg), '--']);
}

/**
 * Commits that only HEAD reaches: commits made while testing an older version (detached HEAD), which a checkout
 * would leave behind in the reflog.  0 on a branch, or when every commit is on a branch, a remote branch, or a tag.
 */
async function unreachable(dirArg: unknown): Promise<number> {
  const r = await git(absPath(dirArg, 'dir'), ['rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes', '--tags'], 20_000);
  return r.ok ? Number(r.stdout.trim()) || 0 : 0;
}

/** True while a revert or cherry-pick is stopped in this repository. */
async function sequencerBusy(dir: string, ref: 'REVERT_HEAD' | 'CHERRY_PICK_HEAD'): Promise<boolean> {
  return (await git(dir, ['rev-parse', '-q', '--verify', ref], 10_000)).ok;
}

/**
 * True while a multi-commit revert or cherry-pick is part-way (.git/sequencer), even after its stopped step was
 * committed by hand (no REVERT_HEAD or CHERRY_PICK_HEAD left).  revert --abort or --quit would act on that sequence.
 */
async function sequenceInProgress(dir: string): Promise<boolean> {
  const p = await git(dir, ['rev-parse', '--git-path', 'sequencer'], 10_000);
  if (!p.ok || !p.stdout.trim()) return false;
  return (await fsp.stat(path.resolve(dir, p.stdout.trim())).catch(() => null)) !== null;
}

/** Undo a commit safely: a new commit that reverses it (history is kept).  On a conflict nothing is left half-done. */
async function revert(dirArg: unknown, hashArg: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const hash = commitHash(hashArg);
  // Never start on top of a revert or cherry-pick another git tool left stopped or part-way: aborting ours would roll
  // that back (to where its sequence started), and --quit would drop the rest of it.
  if ((await sequencerBusy(dir, 'REVERT_HEAD')) || (await sequencerBusy(dir, 'CHERRY_PICK_HEAD')) || (await sequenceInProgress(dir)))
    return fail('Another revert or cherry-pick is in progress. Finish it (or abort it) in your git tool first.');
  const st = await git(dir, ['status', '--porcelain'], 20_000);
  if (st.ok && st.stdout.trim()) return fail('Commit or put aside your uncommitted changes first.');
  // A merge commit has two parents; reverting it needs a choice of side (-m), which Undo does not guess.
  const parents = await git(dir, ['rev-list', '--parents', '-n', '1', hash, '--'], 10_000);
  if (parents.ok && parents.stdout.trim().split(/\s+/).length > 2)
    return fail('This is a merge commit (it brought another branch in), so Undo cannot reverse it on its own. Undo the commits it brought in, one at a time.');
  // No name and email for git (a fresh school laptop): the commit step would fail after the reversal is applied.
  const ident = await git(dir, ['var', 'GIT_COMMITTER_IDENT'], 10_000);
  if (!ident.ok) return fail(NO_IDENTITY);
  const head = await git(dir, ['rev-parse', '-q', '--verify', 'HEAD'], 10_000);
  const r = await git(dir, ['revert', '--no-edit', hash]);
  if (r.ok) return r;
  const conflict = /^CONFLICT/m.test(r.stdout) || /could not revert/i.test(r.stderr);
  // Roll back only the revert this call started (it was checked above that none was in progress).
  if (await sequencerBusy(dir, 'REVERT_HEAD')) await git(dir, ['revert', '--abort']);
  else {
    // A failure at the commit step (identity, commit signing) or "nothing to commit" leaves no REVERT_HEAD, but can
    // leave the reversal staged and MERGE_MSG behind ("Revert ..." pre-filled in the next commit).  The folder was
    // checked clean above, so with HEAD where it was, resetting to it only removes what this call applied.
    const now = await git(dir, ['rev-parse', '-q', '--verify', 'HEAD'], 10_000);
    if (head.ok && now.ok && now.stdout.trim() === head.stdout.trim()) {
      await git(dir, ['revert', '--quit'], 10_000);
      await git(dir, ['reset', '--merge'], 20_000);
      for (const name of ['MERGE_MSG', 'AUTO_MERGE']) {
        const p = await git(dir, ['rev-parse', '--git-path', name], 10_000);
        if (p.ok && p.stdout.trim()) await fsp.rm(path.resolve(dir, p.stdout.trim()), { force: true }).catch(() => undefined);
      }
    }
  }
  if (conflict) return { ...r, stderr: 'Nothing was changed: later commits touch the same lines, so this commit cannot be undone on its own.' };
  if (/nothing to commit|nothing added to commit/i.test(r.stdout + r.stderr)) return fail("This commit's changes are already undone, so nothing was changed.");
  if (/identity unknown|tell me who you are/i.test(r.stderr)) return fail(NO_IDENTITY);
  // Anything else (commit signing failed...): git's own words.
  return r;
}

const NO_IDENTITY =
  'Nothing was changed: git does not know your name and email yet, so it cannot make the undo commit. Set user.name and user.email (ask a mentor, or run git config --global user.name "Your Name" and git config --global user.email "you@example.com"), then try again.';

/** A new branch from the current commit (or from `from`), switched to. */
async function createBranch(dirArg: unknown, nameArg: unknown, fromArg?: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const name = notOption(nameArg, 'branch name');
  // A full ref, not --branch: --branch expands shorthands, so "@" (HEAD) and "@{-1}" (the previous branch) passed.
  const ok = name !== '@' && !name.includes('@{') ? await git(dir, ['check-ref-format', `refs/heads/${name}`], 10_000) : null;
  if (!ok?.ok) return { ok: false, code: 1, stdout: '', stderr: `"${name}" is not a valid branch name (no spaces, no "@" alone or "@{", and no ~ ^ : ? * [ or \\).` };
  const from = typeof fromArg === 'string' && fromArg.trim() ? [commitHash(fromArg)] : [];
  return git(dir, ['checkout', '-b', name, ...from]);
}

/** Put uncommitted changes (new files too) aside, so the folder matches the last commit. */
async function stash(dirArg: unknown, messageArg?: unknown): Promise<CommandResult> {
  const msg = typeof messageArg === 'string' && messageArg.trim() ? messageArg.trim() : 'Put aside in Kinetic';
  return git(absPath(dirArg, 'dir'), ['stash', 'push', '--include-untracked', '-m', msg]);
}

async function stashList(dirArg: unknown): Promise<GitStash[]> {
  const r = await git(absPath(dirArg, 'dir'), ['stash', 'list', '--format=%gd%x1f%H%x1f%s%x1f%cI']);
  if (!r.ok) return [];
  return r.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [ref, hash, message, date] = l.split('\x1f');
      return { ref, hash, message: (message ?? '').replace(/^On [^:]+: /, ''), date };
    });
}

/** "a", "a and b", or "a, b, and c". */
function listNames(names: string[]): string {
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

/** NUL-separated git output as a list. */
const zList = (r: CommandResult) => (r.ok ? r.stdout.split('\0').filter(Boolean) : []);
/**
 * git's messages split into blocks: each line that is not indented starts one ("error: Your local changes ... would be
 * overwritten by merge:"), and the tab-indented file names under it belong to it.  One run can print two refusals.
 */
function messageBlocks(stderr: string): { header: string; files: string[] }[] {
  const out: { header: string; files: string[] }[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    if (/^\s+\S/.test(line)) out[out.length - 1]?.files.push(line.trim());
    else if (line.trim()) out.push({ header: line.trim(), files: [] });
  }
  return out;
}
/** The file git could not write or replace (open in another program on Windows), from its error, or null. */
function lockedFile(stderr: string): string | null {
  const m = /unable to unlink(?: old)? '([^']+)'|unable to create file ([^\r\n:]+?)(?::|$)|cannot create (?:directory|file) (?:at )?'([^']+)'/im.exec(stderr);
  return m ? (m[1] ?? m[2] ?? m[3]).trim() : null;
}
/** Paths in batches that stay well inside the Windows command line. */
function batches(paths: string[], size = 100): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < paths.length; i += size) out.push(paths.slice(i, i + size));
  return out;
}
/** Top-level pathspecs, taken literally (no wildcards). */
const topSpecs = (paths: string[]) => paths.map((p) => ':(top,literal)' + p);
/** True when something (a file, a folder, or a link) is at `p`. */
const exists = (p: string) => fsp.lstat(p).then(() => true, () => false);
/** A path as the file system compares it: Windows and macOS ignore case. */
const fsKey = process.platform === 'win32' || process.platform === 'darwin' ? (p: string) => p.toLowerCase() : (p: string) => p;

/**
 * Bring back put-aside changes (the newest, or `ref` like stash@{1}).  `hash` is the stash the list showed: stash@{n}
 * is positional, so when another git tool put changes aside (or brought some back) since, nothing happens.  When the
 * changes conflict with this version, or git stops part-way (a file open in another program), the paths the pop changed
 * are put back as they were (the stash is kept), so the folder never holds conflict markers or an unmerged index; files
 * with uncommitted changes from before the pop (which git did not write) and files that were there before it are never
 * put back or deleted.  If that fails, the message says so and names the files.  Refused before anything is applied:
 * staged changes to a file the stash also changes (the undo would destroy them), put-aside new files that already exist
 * (git would apply the rest and then fail), and a folder whose git state cannot be read (a conflict could not be undone
 * safely).  Paths are repository-relative
 * (--full-tree, :(top)), so a project in a subfolder of a larger repository is covered too.
 */
async function stashPop(dirArg: unknown, refArg?: unknown, hashArg?: unknown): Promise<CommandResult> {
  const dir = absPath(dirArg, 'dir');
  const ref = typeof refArg === 'string' && refArg ? refArg : null;
  if (ref && !/^stash@\{\d+\}$/.test(ref)) throw new Error(`Not a stash: ${ref}`);
  const hash = typeof hashArg === 'string' && hashArg ? hashArg : null;
  if (hash && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(hash)) throw new Error(`Not a commit hash: ${hash}`);
  const which = ref ?? 'stash@{0}';
  if (hash) {
    const now = await git(dir, ['rev-parse', '-q', '--verify', which], 10_000);
    if (!now.ok || now.stdout.trim() !== hash) return fail('The list of put-aside changes changed (another git tool changed it). Check the list again and try again.');
  }
  const topR = await git(dir, ['rev-parse', '--show-toplevel'], 10_000);
  const top = topR.ok && topR.stdout.trim() ? path.resolve(topR.stdout.trim()) : dir;
  // What the pop touches: the stash's edits to tracked files (index and work tree are both in <stash>^1..<stash>) and
  // its new files (the third parent).  All repository-relative, with no rename detection (a rename lists both names).
  // Also read before the pop: the files of this version (HEAD), the files of the put-aside copy, and every path with
  // uncommitted changes (staged or not), so that a conflict can be undone without touching anything else.
  // The index and the untracked files before the pop: an index entry the pop adds is told apart from one that was there
  // (by name, which a case-only rename changes), and a file the pop wrote from one the student had.
  const [tracked, untracked, stagedR, dirtyR, headR, stashTreeR, indexR, othersR] = await Promise.all([
    git(dir, ['diff', '--name-only', '-z', '--no-renames', `${which}^1`, which, '--'], 20_000),
    git(dir, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', `${which}^3`, '--'], 10_000),
    git(dir, ['diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD', '--'], 20_000),
    git(dir, ['diff', '--name-only', '-z', '--no-renames', 'HEAD', '--'], 20_000),
    git(dir, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', 'HEAD', '--'], 20_000),
    git(dir, ['ls-tree', '-r', '-z', '--full-tree', '--name-only', which, '--'], 20_000),
    git(top, ['ls-files', '-z'], 20_000),
    git(top, ['ls-files', '-z', '--others', '--exclude-standard'], 20_000),
  ]);
  // Without these, a conflict could not be undone safely (an empty HEAD list would delete files that are in it).
  if (!tracked.ok || !stagedR.ok || !dirtyR.ok || !headR.ok || !stashTreeR.ok || !indexR.ok || !othersR.ok)
    return fail('Kinetic could not read the state of this folder in git (it may be busy or very large), so nothing was brought back. Try again in a moment.');
  const newFiles = zList(untracked);
  const trackedList = zList(tracked);
  const touched = [...new Set([...trackedList, ...newFiles])];
  // Staged changes (Android Studio's "Add file to Git?", a commit that failed after `git add`) stay where they are,
  // unless the stash changes the same file: putting that file back after a conflict would destroy the staged copy.
  const touchedSet = new Set(touched);
  const stagedOverlap = zList(stagedR).filter((f) => touchedSet.has(f));
  if (stagedOverlap.length)
    return fail(
      `${listNames(stagedOverlap)} ${stagedOverlap.length === 1 ? 'has' : 'have'} staged changes (ready to commit) and ${stagedOverlap.length === 1 ? 'is' : 'are'} in the put-aside changes too, so nothing was brought back. Commit, or put aside, ${stagedOverlap.length === 1 ? 'that file' : 'those files'} first.`,
    );
  // git restores new files only after it has applied the edits to tracked files, so one that already exists makes the
  // pop fail half-done: it is refused here, before anything is applied.
  const existing: string[] = [];
  for (const f of newFiles) if (await exists(path.join(top, f))) existing.push(f);
  if (existing.length)
    return fail(
      `${existing.length === 1 ? 'This new file already exists' : 'These new files already exist'}: ${listNames(existing)}. Delete or rename ${existing.length === 1 ? 'it' : 'them'}, then bring the changes back. Nothing was brought back.`,
    );
  // Paths with uncommitted changes (staged or not).  git does not write one in a pop (it refuses when the merge would
  // change it, and leaves it alone when the merge result is this version's, for example when HEAD already has the
  // same edit), so after a conflict each is still exactly as the student left it: it is never put back.
  const dirty = new Set([...zList(dirtyR), ...zList(stagedR)]);
  const inHead = new Set(zList(headR));
  const inStash = new Set(zList(stashTreeR));
  const newSet = new Set(newFiles);
  const inIndex = new Set(zList(indexR));
  // On disk before the pop (as the file system compares names): in the index, untracked, or changed.
  const thereBefore = new Set([...inIndex, ...zList(othersR), ...dirty].map(fsKey));
  // Index entries the pop may create: in the put-aside copy, not in HEAD, not one of its untracked files, and not in the
  // index now (decided by git, which tells Auto.java from auto.java even where the file system does not).  A path the
  // stash deleted is not in its copy, so a file there now is never removed.  Each one's file is deleted only when
  // nothing was there before the pop.
  const mayCreate = trackedList.filter((f) => inStash.has(f) && !inHead.has(f) && !inIndex.has(f) && !newSet.has(f) && !dirty.has(f));
  const mayDelete: string[] = [];
  for (const f of mayCreate) if (!(await exists(path.join(top, f)))) mayDelete.push(f);
  const r = await git(dir, ['stash', 'pop', ...(ref ? [ref] : [])]);
  if (r.ok) return r;
  const one = (n: number, a: string, b: string) => (n === 1 ? a : b);

  /**
   * Put back what the pop changed: the stash's paths, anything left unmerged, anything else the pop staged (rename
   * detection can apply an edit to a file HEAD renamed), and `extra`.  Paths with uncommitted changes from before (dirty)
   * stay as they are; new files the pop restored are left (named by the caller).  Answers null when the folder is back
   * as it was, or the sentences that name what is left.
   */
  const undoPop = async (extra: string[]): Promise<string | null> => {
    let ok = true;
    const attempted = new Set<string>();
    const restore = async (paths: string[]) => {
      for (const f of paths) attempted.add(f);
      for (const batch of batches(paths)) if (!(await git(dir, ['checkout', 'HEAD', '--', ...topSpecs(batch)], 20_000)).ok) ok = false;
    };
    const unmerged = await git(dir, ['diff', '--name-only', '-z', '--diff-filter=U'], 10_000);
    if (!unmerged.ok) ok = false;
    await restore([...new Set([...trackedList, ...zList(unmerged), ...extra])].filter((f) => inHead.has(f) && !dirty.has(f)));
    // Still unmerged and in neither HEAD nor the index before the pop (a file git could not place, such as a new file
    // in a folder this version renamed, or a file both sides renamed): the pop created that entry.
    const strays = await git(dir, ['diff', '--name-only', '-z', '--diff-filter=U'], 10_000);
    if (!strays.ok) ok = false;
    const created = zList(strays).filter((f) => !inHead.has(f) && !dirty.has(f) && !inIndex.has(f) && !mayCreate.includes(f));
    for (const batch of batches([...mayCreate, ...created]))
      if (!(await git(dir, ['rm', '-q', '-f', '--cached', '--ignore-unmatch', '--', ...topSpecs(batch)], 20_000)).ok) ok = false;
    const notRemoved: string[] = [];
    for (const f of [...mayDelete, ...created.filter((c) => !thereBefore.has(fsKey(c)))])
      await fsp.rm(path.join(top, f), { force: true }).catch(() => notRemoved.push(f));
    /**
     * Paths whose index differs from HEAD now and did not before the pop, or null when git cannot say.  Only the index:
     * the pop stages what it merged, while an editor saving a file at the same moment changes only the work tree.
     */
    const stagedSince = async (): Promise<string[] | null> => {
      const c = await git(dir, ['diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD', '--'], 20_000);
      return c.ok ? zList(c).filter((f) => !dirty.has(f)) : null;
    };
    const staged0 = await stagedSince();
    if (staged0 === null) ok = false;
    else await restore(staged0.filter((f) => inHead.has(f) && !attempted.has(f)));
    // Checked again: a restore that failed (or left a path unmerged) must never be reported as "nothing was brought back".
    const [still, staged, worktree, stages] = await Promise.all([
      git(dir, ['diff', '--name-only', '-z', '--diff-filter=U'], 10_000),
      stagedSince(),
      git(dir, ['diff', '--name-only', '-z', '--no-renames', 'HEAD', '--'], 20_000),
      git(top, ['ls-files', '-u', '-z'], 10_000),
    ]);
    const left = still.ok ? zList(still) : zList(unmerged);
    const leftSet = new Set(left);
    const removedSet = new Set(notRemoved);
    // Still different from HEAD: anything staged since, and any path put back whose file still differs (locked open).
    const rest = [...new Set([...(staged ?? []), ...zList(worktree).filter((f) => attempted.has(f))])].filter((f) => !leftSet.has(f) && !removedSet.has(f));
    if (ok && still.ok && staged !== null && worktree.ok && !left.length && !rest.length && !notRemoved.length) return null;
    // Conflict markers are only in a file that has both sides (stages 2 and 3); the others are a file git could not place.
    const sides = new Map<string, Set<string>>();
    for (const e of zList(stages)) {
      const m = /^\d+ [0-9a-f]+ (\d)\t(.*)$/s.exec(e);
      if (m) sides.set(m[2], (sides.get(m[2]) ?? new Set()).add(m[1]));
    }
    const marked = left.filter((f) => !stages.ok || (sides.get(f)?.has('2') && sides.get(f)?.has('3')));
    const unplaced = left.filter((f) => !marked.includes(f));
    const parts: string[] = [];
    if (marked.length)
      parts.push(`${listNames(marked)} ${one(marked.length, 'has', 'have')} conflict markers (<<<<<<<) in ${one(marked.length, 'it', 'them')}: fix ${one(marked.length, 'that file', 'those files')} by hand, or ask a mentor.`);
    if (unplaced.length)
      parts.push(`git could not decide where ${listNames(unplaced)} ${one(unplaced.length, 'belongs', 'belong')}, so ${one(unplaced.length, 'it is', 'they are')} left half-merged: ask a mentor to sort ${one(unplaced.length, 'it', 'them')} out.`);
    if (rest.length)
      parts.push(
        `${listNames(rest)} still ${one(rest.length, 'has', 'have')} some of the put-aside edits: close any program that is using ${one(rest.length, 'it', 'them')}, then change ${one(rest.length, 'it', 'them')} back to the last commit, or ask a mentor.`,
      );
    if (notRemoved.length)
      parts.push(
        `${listNames(notRemoved)} ${one(notRemoved.length, 'was', 'were')} added by the put-aside changes and could not be deleted: close any program that is using ${one(notRemoved.length, 'it', 'them')}, then delete ${one(notRemoved.length, 'it', 'them')}.`,
      );
    if (!parts.length) parts.push('Kinetic could not check which files still have some of the put-aside edits: ask a mentor to check the folder.');
    return parts.join(' ');
  };

  /** The sentence that names the stash's new files git already put back (they are in the put-aside copy too). */
  const restoredNote = async (): Promise<string> => {
    if (!newFiles.length) return '';
    // Run from the top of the repository, so the listed names are repository-relative like the stash's.
    const specs = newFiles.map((f) => ':(top,literal)' + f);
    const st = await git(top, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...specs], 10_000);
    const present = st.ok ? st.stdout.split('\0').filter((l) => l.startsWith('?? ')).map((l) => l.slice(3)) : [];
    return present.length
      ? ` Its new file${present.length === 1 ? ' was' : 's were'} already put back (${listNames(present)}); ${present.length === 1 ? 'it is' : 'they are'} still in the put-aside copy too, so delete ${present.length === 1 ? 'it' : 'them'} before bringing the changes back.`
      : '';
  };

  const unmerged = await git(dir, ['diff', '--name-only', '-z', '--diff-filter=U'], 10_000);
  if (!unmerged.ok || !unmerged.stdout.replace(/\0/g, '').trim()) {
    // Not a conflict.  The untracked-file restore can still fail after the tracked edits went in (a file created in
    // the moment since the check above): say what happened instead of git's words.
    if (/could not restore untracked files/i.test(r.stderr))
      return {
        ...r,
        stderr: 'The edits to existing files were brought back, but the new files were not, because some of them already exist. The put-aside copy is still in the list: delete those files, then compare before bringing it back again.',
      };
    // Refused up front (nothing applied).  git can print two refusals in one run (uncommitted changes to tracked files,
    // then untracked files in the way), so each list is worded on its own: an untracked file may be deleted, a file
    // with uncommitted changes must never be.
    const blocks = messageBlocks(r.stderr);
    const localB = blocks.filter((b) => /would be overwritten by merge/i.test(b.header) && !/untracked working tree files/i.test(b.header));
    const untrackedB = blocks.filter((b) => /untracked working tree files would be overwritten/i.test(b.header));
    if (localB.length || untrackedB.length) {
      const parts: string[] = [];
      const files = localB.flatMap((b) => b.files);
      // git also refuses over a file marked to be added with no content yet (git add -N), which the stash may not
      // change at all.
      if (files.length && !files.some((f) => touchedSet.has(f)))
        parts.push(
          `${listNames(files)} ${one(files.length, 'is', 'are')} marked to be added to git without ${one(files.length, 'its', 'their')} content, and git cannot bring changes back over that. Commit ${one(files.length, 'it', 'them')}, or unstage ${one(files.length, 'it', 'them')} (git reset), first.`,
        );
      else if (localB.length)
        parts.push(`You have uncommitted changes to ${files.length ? listNames(files) : 'files'} that the put-aside changes also change. Commit or put aside your changes first.`);
      if (untrackedB.length) {
        const ex = untrackedB.flatMap((b) => b.files);
        parts.push(
          `${one(ex.length, 'This file already exists', 'These files already exist')}${ex.length ? `: ${listNames(ex)}` : ''}, and the put-aside changes add ${one(ex.length, 'it', 'them')}. Delete or rename ${one(ex.length, 'it', 'them')}, then bring the changes back.`,
        );
      }
      return fail(`${parts.join(' ')} Nothing was brought back.`);
    }
    // git stopped part-way without a conflict (a file open in another program on Windows): undo whatever went in, the
    // same way as after a conflict, so the folder never keeps half of the changes (or conflict markers) unannounced.
    const locked = lockedFile(r.stderr);
    const [wt, idx] = await Promise.all([
      git(dir, ['diff', '--name-only', '-z', '--no-renames', 'HEAD', '--'], 20_000),
      git(dir, ['diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD', '--'], 20_000),
    ]);
    const changed = [...new Set([...zList(wt), ...zList(idx)])].filter((f) => !dirty.has(f));
    const appeared: string[] = [];
    for (const f of [...newFiles, ...mayDelete]) if (await exists(path.join(top, f))) appeared.push(f);
    const because = locked ? ` because ${locked} is open in another program` : '';
    if (wt.ok && idx.ok && !changed.length && !appeared.length) {
      if (locked) return fail(`A file is open in another program (${locked}): close it, then try again. Nothing was brought back.`);
      return r;
    }
    const left = await undoPop(changed);
    if (left !== null)
      return fail(
        `Kinetic could not bring these changes back${because}, and it could not undo the part that went in. ${left} The changes are still in the list. Do this before you commit.`,
      );
    const said = r.stderr.split(/\r?\n/).find((l) => /^(error|fatal):/i.test(l.trim()))?.trim();
    return fail(
      `Kinetic could not bring these changes back${because}, so nothing was brought back. They are still in the list. ${locked ? 'Close that program, then try again.' : `Try again, or ask a mentor${said ? ` (git said: ${said})` : ''}.`}${await restoredNote()}`,
    );
  }
  const left = await undoPop([]);
  if (left !== null)
    return {
      ...r,
      ok: false,
      stderr: `These changes touch the same lines as this version, and Kinetic could not undo the half-done merge. ${left} The changes are still in the list. Do this before you commit.`,
    };
  // The advice depends on where they were put aside: on this same branch (it moved on since: a Pull or a commit), going
  // "back" to it would only repeat the conflict.
  const subject = await git(dir, ['log', '-1', '--format=%s', which, '--'], 10_000);
  const from = /^(?:WIP on|On) ([^:]+):/.exec(subject.ok ? subject.stdout.trim() : '')?.[1] ?? null;
  const current = (await git(dir, ['branch', '--show-current'], 10_000)).stdout.trim();
  let msg =
    from && from === current
      ? `These changes conflict with commits made on ${current} since they were put aside, so nothing was brought back. They are still in the list. Commit (or put aside) your other work first, then compare the put-aside changes with this version by hand, or ask a mentor.`
      : `These changes conflict with this version, so nothing was brought back. They are still in the list: go back to the branch they were put aside on${from ? ` (${from})` : ''} and bring them back there.`;
  msg += await restoredNote();
  return { ...r, ok: false, stderr: msg };
}

/** What one commit changed (its patch, at most 1 MB). */
async function show(dirArg: unknown, hashArg: unknown): Promise<string> {
  const r = await git(absPath(dirArg, 'dir'), ['show', '--stat', '--patch', '--format=%H%n%an, %cI%n%n%B', commitHash(hashArg)]);
  const text = r.ok ? r.stdout : r.stderr;
  return text.length > 1_000_000 ? text.slice(0, 1_000_000) + '\n... (truncated)' : text;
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
  'git.checkoutCommit': checkoutCommit,
  'git.unreachable': unreachable,
  'git.revert': revert,
  'git.createBranch': createBranch,
  'git.stash': stash,
  'git.stashList': stashList,
  'git.stashPop': stashPop,
  'git.show': show,
} satisfies Record<string, Handler>;
