// The git channels behind the History tab of Code & Deploy (electron/ipc/git.ts), against real temporary repositories:
// Undo (revert) refuses merge commits, never rolls back another tool's operation (a stopped or part-way revert or
// cherry-pick), and leaves nothing staged when it fails (no git identity, already undone); Bring back (stash pop) puts
// back what a conflicting pop changed (unrelated staged changes, files with uncommitted edits, files at paths the stash
// deleted, edits git applied to a renamed file, files git could not place, case-only renames, and a pop git stopped
// part-way because a file was open are all handled) and refuses a stash list that changed, staged changes to the same
// files, and new files that already exist anywhere in the repository, wording each of git's refusals on its own;
// branch names "@" and "@{" are refused; and commits made on a tested older version are counted.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp;
let G;
let hasGit = true;
try {
  execFileSync('git', ['--version'], { stdio: 'ignore' });
} catch {
  hasGit = false;
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-git-history-'));
  const bundle = path.join(tmp, 'bundle.cjs');
  await build({
    stdin: { contents: `export { gitHandlers } from ${JSON.stringify(path.join(APP, 'electron/ipc/git.ts').replace(/\\/g, '/'))};`, resolveDir: APP, loader: 'ts' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: bundle,
    logLevel: 'silent',
    plugins: [
      {
        // Electron stand-in: every export is an empty object.
        name: 'electron-stub',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'electron-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'electron-stub' }, () => ({
            contents: `module.exports = new Proxy({}, { get: (t, k) => (k === '__esModule' ? false : { getAllWindows: () => [], getPath: () => ${JSON.stringify(tmp)} }) });`,
            loader: 'js',
          }));
        },
      },
    ],
  });
  G = createRequire(import.meta.url)(bundle).gitHandlers;
});

after(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

let n = 0;
/** A new repository with one commit of a.txt ("1\n2\n3\n") on main. */
function repo() {
  const dir = path.join(tmp, `r${n++}`);
  fs.mkdirSync(dir);
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Test');
  g('config', 'user.email', 'test@example.com');
  g('config', 'core.autocrlf', 'false');
  g('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'a.txt'), '1\n2\n3\n');
  g('add', '.');
  g('commit', '-q', '-m', 'first');
  const commit = (file, text, msg) => {
    fs.writeFileSync(path.join(dir, file), text);
    g('add', '.');
    g('commit', '-q', '-m', msg);
    return g('rev-parse', 'HEAD');
  };
  const has = (ref) => {
    try {
      g('rev-parse', '-q', '--verify', ref);
      return true;
    } catch {
      return false;
    }
  };
  return { dir, g, commit, has, read: (f) => fs.readFileSync(path.join(dir, f), 'utf8') };
}

test('Undo refuses a merge commit with the real reason, and log marks merges', { skip: !hasGit }, async () => {
  const r = repo();
  r.g('checkout', '-q', '-b', 'feature');
  r.commit('b.txt', 'b\n', 'feature work');
  r.g('checkout', '-q', 'main');
  r.commit('c.txt', 'c\n', 'main work');
  r.g('merge', '-q', '--no-ff', '-m', 'Merge branch feature', 'feature');
  const merge = r.g('rev-parse', 'HEAD');
  const res = await G['git.revert'](r.dir, merge);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /merge commit/);
  assert.doesNotMatch(res.stderr, /same lines/);
  assert.equal(r.has('REVERT_HEAD'), false);
  assert.equal(r.g('rev-parse', 'HEAD'), merge, 'nothing was committed');
  const log = await G['git.log'](r.dir, 5);
  assert.equal(log[0].merge, true);
  assert.equal(log[1].merge, undefined);
});

test('Undo on a conflict changes nothing and says why; other failures keep git\'s words', { skip: !hasGit }, async () => {
  const r = repo();
  const first = r.commit('a.txt', '1\nTWO\n3\n', 'change two');
  r.commit('a.txt', '1\nZWEI\n3\n', 'change two again');
  const head = r.g('rev-parse', 'HEAD');
  const res = await G['git.revert'](r.dir, first);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /later commits touch the same lines/);
  assert.equal(r.has('REVERT_HEAD'), false, 'the revert this call started was aborted');
  assert.equal(r.g('rev-parse', 'HEAD'), head);
  assert.equal(r.g('status', '--porcelain'), '');
  // A dirty folder is refused up front (the UI checks too).
  fs.writeFileSync(path.join(r.dir, 'a.txt'), 'dirty\n');
  const dirty = await G['git.revert'](r.dir, first);
  assert.equal(dirty.ok, false);
  assert.match(dirty.stderr, /uncommitted changes/);
});

test('Undo of a commit that is already undone says so and leaves no MERGE_MSG', { skip: !hasGit }, async () => {
  const r = repo();
  const c = r.commit('b.txt', 'b\n', 'add b');
  assert.equal((await G['git.revert'](r.dir, c)).ok, true);
  const head = r.g('rev-parse', 'HEAD');
  const again = await G['git.revert'](r.dir, c);
  assert.equal(again.ok, false);
  assert.match(again.stderr, /already undone/);
  assert.equal(r.g('rev-parse', 'HEAD'), head);
  assert.equal(fs.existsSync(path.join(r.dir, '.git', 'MERGE_MSG')), false);
  assert.equal(r.g('status', '--porcelain'), '');
});

test('Undo with no git name and email changes nothing and says how to fix it', { skip: !hasGit }, async () => {
  const r = repo();
  const c = r.commit('b.txt', 'b\n', 'add b');
  const head = r.g('rev-parse', 'HEAD');
  // An empty name in the repository's config overrides the test machine's own identity, and git refuses to commit
  // with it, like a fresh laptop with no identity at all.  (git.ts reads the environment once, so GIT_CONFIG_GLOBAL
  // cannot be swapped here.)
  r.g('config', 'user.name', '');
  const res = await G['git.revert'](r.dir, c);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /name and email/);
  assert.equal(r.g('rev-parse', 'HEAD'), head);
  assert.equal(r.g('status', '--porcelain'), '', 'nothing staged or deleted');
  assert.equal(fs.existsSync(path.join(r.dir, '.git', 'MERGE_MSG')), false);
});

test('createBranch refuses "@" and "@{" names', { skip: !hasGit }, async () => {
  const r = repo();
  for (const name of ['@', '@{-1}', 'a@{b']) {
    const res = await G['git.createBranch'](r.dir, name);
    assert.equal(res.ok, false, name);
    assert.match(res.stderr, /not a valid branch name/);
  }
  assert.equal(r.g('branch', '--show-current'), 'main');
});

test('Undo never rolls back a cherry-pick another tool left stopped', { skip: !hasGit }, async () => {
  const r = repo();
  r.g('checkout', '-q', '-b', 'other');
  const pick = r.commit('a.txt', '1\nOTHER\n3\n', 'other change');
  r.g('checkout', '-q', 'main');
  const own = r.commit('a.txt', '1\nMAIN\n3\n', 'main change');
  assert.throws(() => r.g('cherry-pick', pick));
  assert.equal(r.has('CHERRY_PICK_HEAD'), true);
  const res = await G['git.revert'](r.dir, own);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /in progress/);
  assert.equal(r.has('CHERRY_PICK_HEAD'), true, 'the other cherry-pick is still there');
});

test('Bring back on a conflict leaves no conflict markers and keeps the stash', { skip: !hasGit }, async () => {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nMINE\n3\n');
  fs.writeFileSync(path.join(r.dir, 'new.txt'), 'new\n');
  assert.equal((await G['git.stash'](r.dir, 'Before switching')).ok, true);
  r.commit('a.txt', '1\nTHEIRS\n3\n', 'moved on');
  const [s] = await G['git.stashList'](r.dir);
  assert.match(s.hash, /^[0-9a-f]{40}$/);
  assert.equal(s.message, 'Before switching');
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /nothing was brought back/);
  assert.equal(r.read('a.txt'), '1\nTHEIRS\n3\n', 'the half-applied merge was undone');
  assert.equal(r.g('diff', '--name-only', '--diff-filter=U'), '', 'no unmerged index entries');
  assert.equal((await G['git.stashList'](r.dir)).length, 1, 'the stash is kept');
  // Git may already have restored the stash's new file: then the message names it.
  if (fs.existsSync(path.join(r.dir, 'new.txt'))) assert.match(res.stderr, /new\.txt/);
});

test('Bring back keeps unrelated staged changes through a conflict, and refuses staged changes to the same file', { skip: !hasGit }, async () => {
  const r = repo();
  r.commit('Auto.java', 'class Auto {}\n', 'auto');
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nMINE\n3\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  r.commit('a.txt', '1\nTHEIRS\n3\n', 'moved on');
  // A commit that failed after `git add` (or Android Studio's "Add file to Git?") left an edit and a new file staged.
  fs.writeFileSync(path.join(r.dir, 'Auto.java'), 'class Auto { int hourOfWork; }\n');
  fs.writeFileSync(path.join(r.dir, 'staged-new.txt'), 'new and staged\n');
  r.g('add', 'Auto.java', 'staged-new.txt');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /nothing was brought back/);
  // Put aside on main, and main moved on since: going "back" to main would repeat the conflict.
  assert.match(res.stderr, /since they were put aside/);
  assert.equal(r.read('Auto.java'), 'class Auto { int hourOfWork; }\n', 'the staged edit is still on disk');
  assert.equal(r.read('staged-new.txt'), 'new and staged\n', 'the staged new file is still on disk');
  assert.deepEqual(r.g('diff', '--cached', '--name-only').split('\n').sort(), ['Auto.java', 'staged-new.txt'], 'and still staged');
  assert.equal(r.read('a.txt'), '1\nTHEIRS\n3\n', 'the conflicting file is as it was');
  assert.equal(r.g('diff', '--name-only', '--diff-filter=U'), '', 'no unmerged index entries');
  assert.equal((await G['git.stashList'](r.dir)).length, 1, 'the stash is kept');
  // A staged change to a file the stash also changes is refused before anything is applied.
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nSTAGED\n3\n');
  r.g('add', 'a.txt');
  const [s2] = await G['git.stashList'](r.dir);
  const res2 = await G['git.stashPop'](r.dir, s2.ref, s2.hash);
  assert.equal(res2.ok, false);
  assert.match(res2.stderr, /a\.txt has staged changes/);
  assert.equal(r.read('a.txt'), '1\nSTAGED\n3\n');
});

test('Bring back applies cleanly with an unrelated staged file, and names files the student also changed', { skip: !hasGit }, async () => {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nMINE\n3\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  fs.writeFileSync(path.join(r.dir, 'n.txt'), 'staged\n');
  // Marked to be added with no content (git add -N): git itself refuses the pop, and the message says why.
  r.g('add', '-N', 'n.txt');
  let [s] = await G['git.stashList'](r.dir);
  const ita = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(ita.ok, false);
  assert.match(ita.stderr, /n\.txt is marked to be added/);
  // Staged with its content, as Android Studio's "Add file to Git?" does: the pop goes ahead and n.txt stays staged.
  r.g('add', 'n.txt');
  [s] = await G['git.stashList'](r.dir);
  const ok = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(ok.ok, true, ok.stderr);
  assert.equal(r.read('a.txt'), '1\nMINE\n3\n');
  assert.equal(r.g('diff', '--cached', '--name-only'), 'n.txt');
  // An uncommitted edit to a file the stash changes: git refuses, and the message names the file in plain words.
  r.g('checkout', '--', 'a.txt');
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nPUT ASIDE\n3\n');
  assert.equal((await G['git.stash'](r.dir, 'again')).ok, true);
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nDIRTY\n3\n');
  [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /uncommitted changes to a\.txt/);
  assert.doesNotMatch(res.stderr, /Please commit/);
});

test('Bring back checks new files across the whole repository when the project is a subfolder', { skip: !hasGit }, async () => {
  const r = repo();
  fs.mkdirSync(path.join(r.dir, 'proj'));
  r.commit('proj/p.txt', 'p\n', 'project');
  const proj = path.join(r.dir, 'proj');
  fs.writeFileSync(path.join(proj, 'p.txt'), 'edited\n');
  fs.writeFileSync(path.join(r.dir, 'out-new.txt'), 'outside the project\n');
  assert.equal((await G['git.stash'](proj, 'aside')).ok, true);
  fs.writeFileSync(path.join(r.dir, 'out-new.txt'), 'made again\n');
  const [s] = await G['git.stashList'](proj);
  const res = await G['git.stashPop'](proj, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /out-new\.txt/);
  assert.match(res.stderr, /already exists/);
  assert.equal(fs.readFileSync(path.join(proj, 'p.txt'), 'utf8'), 'p\n', 'the tracked edit was not applied');
});

test('Bring back refuses up front when a put-aside new file already exists (nothing half-applied)', { skip: !hasGit }, async () => {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nEDITED\n3\n');
  fs.writeFileSync(path.join(r.dir, 'n.txt'), 'put aside\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  fs.writeFileSync(path.join(r.dir, 'n.txt'), 'made again\n');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /n\.txt/);
  assert.match(res.stderr, /already exists/);
  assert.equal(r.read('a.txt'), '1\n2\n3\n', 'the tracked edit was not applied');
  assert.equal((await G['git.stashList'](r.dir)).length, 1, 'the stash is kept');
});

test('Bring back refuses when the stash list changed since it was shown', { skip: !hasGit }, async () => {
  const r = repo();
  fs.writeFileSync(path.join(r.dir, 'a.txt'), 'first aside\n');
  await G['git.stash'](r.dir, 'first');
  const [shown] = await G['git.stashList'](r.dir);
  fs.writeFileSync(path.join(r.dir, 'a.txt'), 'second aside\n');
  await G['git.stash'](r.dir, 'second'); // another tool: stash@{0} is now a different stash
  const res = await G['git.stashPop'](r.dir, shown.ref, shown.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /changed/);
  assert.equal((await G['git.stashList'](r.dir)).length, 2, 'nothing was popped');
  const now = await G['git.stashList'](r.dir);
  const ok = await G['git.stashPop'](r.dir, now[1].ref, now[1].hash);
  assert.equal(ok.ok, true);
  assert.equal(r.read('a.txt'), 'first aside\n');
});

test('commits made while testing an older version are counted until they are on a branch', { skip: !hasGit }, async () => {
  const r = repo();
  const old = r.g('rev-parse', 'HEAD');
  r.commit('a.txt', 'later\n', 'later');
  assert.equal(await G['git.unreachable'](r.dir), 0, 'on a branch');
  assert.equal((await G['git.checkoutCommit'](r.dir, old)).ok, true);
  assert.equal(await G['git.unreachable'](r.dir), 0, 'testing, nothing new yet');
  r.commit('a.txt', 'fix while testing\n', 'fix');
  assert.equal(await G['git.unreachable'](r.dir), 1);
  assert.equal((await G['git.createBranch'](r.dir, 'keep-fix')).ok, true);
  assert.equal(await G['git.unreachable'](r.dir), 0, 'kept on a branch');
});

test('Undo refuses while another tool\'s multi-commit cherry-pick is part-way, even with its stopped step committed', { skip: !hasGit }, async () => {
  const r = repo();
  r.g('checkout', '-q', '-b', 'other');
  const p1 = r.commit('a.txt', '1\nOTHER\n3\n', 'other one');
  const p2 = r.commit('b.txt', 'b\n', 'other two');
  r.g('checkout', '-q', 'main');
  r.commit('a.txt', '1\nMAIN\n3\n', 'main change');
  assert.throws(() => r.g('cherry-pick', p1, p2));
  // Resolved by hand and committed with `git commit`: no CHERRY_PICK_HEAD, but .git/sequencer still holds p2.
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nBOTH\n3\n');
  r.g('add', 'a.txt');
  r.g('commit', '-q', '--no-edit');
  assert.equal(r.has('CHERRY_PICK_HEAD'), false);
  const own = r.commit('c.txt', 'c\n', 'own work');
  const head = r.g('rev-parse', 'HEAD');
  const res = await G['git.revert'](r.dir, own);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /in progress/);
  assert.equal(r.g('rev-parse', 'HEAD'), head, 'nothing was rolled back');
  assert.equal(fs.existsSync(path.join(r.dir, '.git', 'sequencer')), true, 'the rest of the cherry-pick is still there');
});

test('Bring back on a conflict never puts back a file with uncommitted edits whose put-aside change is already in this version', { skip: !hasGit }, async () => {
  const r = repo();
  r.commit('b.txt', '1\n2\n3\n', 'b');
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nSAME\n3\n');
  fs.writeFileSync(path.join(r.dir, 'b.txt'), '1\nMINE\n3\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  // The same change to a.txt came in another way (a teammate's commit), and b.txt changed differently.
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nSAME\n3\n');
  r.commit('b.txt', '1\nTHEIRS\n3\n', 'moved on');
  // The student's own uncommitted work in a.txt, in no stash and no commit.
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nSAME\n3\nSTUDENT UNCOMMITTED WORK\n');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /nothing was brought back/);
  assert.equal(r.read('a.txt'), '1\nSAME\n3\nSTUDENT UNCOMMITTED WORK\n', 'the uncommitted edit is still there');
  assert.equal(r.read('b.txt'), '1\nTHEIRS\n3\n');
  assert.equal(r.g('diff', '--name-only', '--diff-filter=U'), '');
  assert.equal((await G['git.stashList'](r.dir)).length, 1);
});

test('Bring back on a conflict never deletes a file now at a path the stash deleted', { skip: !hasGit }, async () => {
  const r = repo();
  r.commit('X.txt', 'x\n', 'x');
  fs.rmSync(path.join(r.dir, 'X.txt'));
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nMINE\n3\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  r.g('rm', '-q', 'X.txt');
  r.commit('a.txt', '1\nTHEIRS\n3\n', 'moved on');
  fs.writeFileSync(path.join(r.dir, 'X.txt'), 'new student work\n');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /nothing was brought back/);
  assert.equal(r.read('X.txt'), 'new student work\n', 'the untracked file is still there');
  assert.equal(r.read('a.txt'), '1\nTHEIRS\n3\n');
});

test('Bring back on a conflict also puts back an edit git applied to a file this version renamed', { skip: !hasGit }, async () => {
  const r = repo();
  r.commit('Auto.java', 'class Auto {\n  // 2\n  // 3\n  // 4\n  int five;\n  // 6\n}\n', 'auto');
  fs.writeFileSync(path.join(r.dir, 'Auto.java'), 'class Auto {\n  // 2\n  // 3\n  // 4\n  int FIVE;\n  // 6\n}\n');
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nMINE\n3\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  r.g('mv', 'Auto.java', 'Auto2.java');
  r.commit('a.txt', '1\nTHEIRS\n3\n', 'rename and move on');
  const renamed = r.read('Auto2.java');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /nothing was brought back/);
  assert.equal(r.read('Auto2.java'), renamed, 'the stashed edit is not left in the renamed file');
  assert.equal(r.g('status', '--porcelain', '--untracked-files=no'), '', 'nothing staged or changed');
  assert.equal((await G['git.stashList'](r.dir)).length, 1);
});

test('Bring back over an untracked copy of a staged new file says the file already exists', { skip: !hasGit }, async () => {
  const r = repo();
  // Staged, so it goes into the stash's index (not its untracked files) and the up-front check does not see it.
  fs.writeFileSync(path.join(r.dir, 'n.java'), 'class N {}\n');
  r.g('add', 'n.java');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  fs.writeFileSync(path.join(r.dir, 'n.java'), 'class N { made again }\n');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /This file already exists: n\.java/);
  assert.doesNotMatch(res.stderr, /uncommitted changes/);
  assert.equal(r.read('n.java'), 'class N { made again }\n');
});

test('Bring back refused for both uncommitted edits and an untracked file words each list on its own', { skip: !hasGit }, async () => {
  const r = repo();
  r.commit('Auto.java', 'class Auto {}\n', 'auto');
  fs.writeFileSync(path.join(r.dir, 'Auto.java'), 'class Auto { int put; }\n');
  fs.writeFileSync(path.join(r.dir, 'Helper.java'), 'class Helper {}\n');
  r.g('add', 'Helper.java'); // Android Studio's "Add file to Git?": in the stash's index, not its untracked files
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  fs.writeFileSync(path.join(r.dir, 'Auto.java'), 'class Auto { int newWork; }\n');
  fs.writeFileSync(path.join(r.dir, 'Helper.java'), 'class Helper { made again }\n');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /uncommitted changes to Auto\.java that/);
  assert.match(res.stderr, /This file already exists: Helper\.java,/);
  assert.doesNotMatch(res.stderr, /exists?: [^.]*Auto\.java/, 'the file with uncommitted work is never called a file to delete');
  assert.equal(r.read('Auto.java'), 'class Auto { int newWork; }\n');
  assert.equal((await G['git.stashList'](r.dir)).length, 1);
});

test('Bring back clears an unmerged new file in a folder this version renamed, with no claim of conflict markers', { skip: !hasGit }, async () => {
  const r = repo();
  fs.mkdirSync(path.join(r.dir, 'old'));
  fs.writeFileSync(path.join(r.dir, 'old/A.java'), 'class A {}\n');
  r.commit('old/B.java', 'class B {}\n', 'old folder');
  fs.writeFileSync(path.join(r.dir, 'old/New.java'), 'class New {}\n');
  r.g('add', 'old/New.java');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  r.g('mv', 'old', 'newdir');
  r.g('commit', '-q', '-m', 'rename folder');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.doesNotMatch(res.stderr, /conflict markers/);
  assert.equal(r.g('ls-files', '-u'), '', 'no unmerged index entries');
  assert.equal(r.g('status', '--porcelain', '--untracked-files=all'), '', 'the folder is as it was');
  assert.equal((await G['git.stashList'](r.dir)).length, 1);
});

test('Bring back clears a file both sides renamed, with no claim of conflict markers', { skip: !hasGit }, async () => {
  const r = repo();
  r.commit('A.java', 'class A {\n  // one\n  // two\n  // three\n}\n', 'a');
  r.g('mv', 'A.java', 'B.java');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  r.g('mv', 'A.java', 'C.java');
  r.g('commit', '-q', '-m', 'rename to C');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.doesNotMatch(res.stderr, /conflict markers/);
  assert.equal(r.g('ls-files', '-u'), '', 'no unmerged index entries');
  assert.equal(r.g('status', '--porcelain', '--untracked-files=all'), '', 'the folder is as it was');
  assert.equal(fs.existsSync(path.join(r.dir, 'B.java')), false);
});

// A case-insensitive file system (Windows, macOS): Auto.java and auto.java are the same file on disk.
const caseInsensitive = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-case-'));
  fs.writeFileSync(path.join(d, 'x'), '');
  const yes = fs.existsSync(path.join(d, 'X'));
  fs.rmSync(d, { recursive: true, force: true });
  return yes;
})();

test('Bring back after a conflict leaves no staged twin of a case-only rename', { skip: !hasGit || !caseInsensitive }, async () => {
  const r = repo();
  r.g('config', 'core.ignorecase', 'true');
  r.commit('auto.java', 'class Auto {}\n', 'auto');
  r.g('mv', 'auto.java', 'Auto.java');
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nMINE\n3\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  r.commit('a.txt', '1\nTHEIRS\n3\n', 'moved on');
  const [s] = await G['git.stashList'](r.dir);
  const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
  assert.equal(res.ok, false);
  assert.match(res.stderr, /nothing was brought back/);
  assert.equal(r.g('ls-files'), 'a.txt\nauto.java', 'the index holds only this version\'s names');
  assert.equal(r.g('status', '--porcelain', '--untracked-files=all'), '');
  assert.equal(fs.readFileSync(path.join(r.dir, 'auto.java'), 'utf8'), 'class Auto {}\n');
});

test('Bring back that git stops part-way (a file open in another program) is undone and says which file', { skip: !hasGit || process.platform !== 'win32' }, async () => {
  const r = repo();
  r.commit('b.txt', 'b\n', 'b');
  r.commit('c.txt', 'c\n', 'c');
  fs.writeFileSync(path.join(r.dir, 'a.txt'), '1\nSTASH\n3\n');
  fs.writeFileSync(path.join(r.dir, 'b.txt'), 'b stash\n');
  fs.writeFileSync(path.join(r.dir, 'c.txt'), 'c stash\n');
  fs.writeFileSync(path.join(r.dir, 'new.txt'), 'new\n');
  assert.equal((await G['git.stash'](r.dir, 'aside')).ok, true);
  r.commit('a.txt', '1\nHEAD\n3\n', 'moved on');
  // Hold b.txt open the way an editor or a virus scanner can: readable, but it cannot be replaced or deleted.
  const { spawn } = await import('node:child_process');
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${path.join(r.dir, 'b.txt')}','Open','Read','Read'); 'ready'; Start-Sleep 60`], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    await new Promise((resolve, reject) => {
      holder.stdout.on('data', (d) => String(d).includes('ready') && resolve());
      holder.on('exit', () => reject(new Error('the holder exited')));
    });
    const [s] = await G['git.stashList'](r.dir);
    const res = await G['git.stashPop'](r.dir, s.ref, s.hash);
    assert.equal(res.ok, false);
    assert.match(res.stderr, /b\.txt is open in another program/);
    assert.match(res.stderr, /nothing was brought back/);
    assert.equal(r.read('a.txt'), '1\nHEAD\n3\n', 'no conflict markers are left');
    assert.equal(r.read('c.txt'), 'c\n', 'the part that went in was put back');
    assert.equal(r.g('status', '--porcelain', '--untracked-files=no'), '');
    if (fs.existsSync(path.join(r.dir, 'new.txt'))) assert.match(res.stderr, /new\.txt/);
    assert.equal((await G['git.stashList'](r.dir)).length, 1, 'the stash is kept');
  } finally {
    holder.kill();
  }
});
