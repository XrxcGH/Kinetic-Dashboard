// Code & Deploy, Project card, History tab: switch branches, test an older commit (and come back), undo a commit with a
// new commit, start a branch, and put uncommitted changes aside (git stash) so switching never loses work.  Nothing here
// rewrites history: "Test this version" checks a commit out on its own, and "Undo" adds a commit that reverses one.
import { useCallback, useEffect, useState } from 'react';
import type { CommandResult, GitBranch, GitCommit, GitStash } from '@shared/ipc';
import { native } from '../../lib/ipc';
import { useAppSetting } from '../../lib/appSettings';
import { askChoice, askConfirm, askText } from '../../components/Modal';
import { notify } from '../../components/toast';
import { Icon } from '../../components/icons';
import { Callout, EmptyState } from '../../components/pageKit';
import { useCode } from './codeStore';
import { formatWhen } from './logic';
import { AsyncButton, type Ctx } from './shared';
import { saveEditorBefore } from '../editor/editorSaveGuard';

/** git.branch while a commit is checked out on its own (project.info says "(detached at abc1234)"). */
export const DETACHED = /^\(detached/;

// "@" alone means HEAD to git and "@{" starts a reflog shorthand, so neither can name a branch (git.createBranch
// refuses them too).
const BRANCH_NAME_RULE = (v: string) =>
  !v.trim() ? 'Type a name' : /\s/.test(v) ? 'No spaces: use - instead' : v.trim() === '@' || v.includes('@{') ? 'Not "@" alone, and no "@{"' : null;

/**
 * Asks for a name and starts a branch at the current commit (switched to; uncommitted changes come along), so commits
 * made while testing an older version belong to a branch.  The branch's name when it was made, else null.
 */
export async function startBranchHere(dir: string, title = 'Start a branch here'): Promise<string | null> {
  const name = await askText({
    title,
    label: 'Branch name (it starts at the version you are testing)',
    placeholder: 'fix-from-older-version',
    okLabel: 'Create and switch',
    validate: BRANCH_NAME_RULE,
  });
  if (!name) return null;
  const r = await native.git.createBranch(dir, name.trim());
  if (r.ok) notify(`Created ${name.trim()} and switched to it.`, 'ok');
  else notify((r.stderr || r.stdout).trim(), 'err', { title: 'Could not create the branch' });
  return r.ok ? name.trim() : null;
}

/**
 * Git's stderr lines worth showing after a command that succeeded, without the line-ending notices Git for Windows
 * prints for every LF file under core.autocrlf ("LF will be replaced by CRLF"), which the student can do nothing
 * about, and without "you are leaving N commits behind": the student just confirmed that (Leave them behind), and git
 * wraps it over several lines, so only its first half would show.  Empty when there is nothing to show.
 */
export function gitWarnings(stderr: string): string {
  return stderr
    .split(/\r?\n/)
    .filter((l) => /^warning:/i.test(l) && !/\b(LF|CRLF) will be replaced by (CRLF|LF)\b/.test(l) && !/you are leaving \d+ commits? behind/i.test(l))
    .join('\n')
    .trim();
}

export function HistoryTab({ ctx }: { ctx: Ctx }) {
  const { dir, info } = ctx;
  const git = info?.git;
  const version = useCode((s) => s.version);
  const [returnTo, setReturnTo] = useAppSetting<Record<string, string>>('gitReturnBranch', {});
  const [branches, setBranches] = useState<GitBranch[]>([]);
  const [commits, setCommits] = useState<GitCommit[] | null>(null);
  const [stashes, setStashes] = useState<GitStash[]>([]);
  const [target, setTarget] = useState('');
  const [count, setCount] = useState(30);
  const [shown, setShown] = useState<{ hash: string; text: string } | null>(null);
  const [head, setHead] = useState<string | null>(null);

  const detached = !!git && DETACHED.test(git.branch);
  const local = branches.filter((b) => !b.remote);
  // origin/feature/auto is hidden only when the local feature/auto exists (the name after the remote, as checkout maps it).
  const remote = branches.filter((b) => b.remote && !local.some((l) => b.name.slice(b.name.indexOf('/') + 1) === l.name));
  // The branch a test started from, while it still exists (it may have been deleted or renamed in another git tool).
  const saved = returnTo[dir] && local.some((b) => b.name === returnTo[dir]) ? returnTo[dir] : undefined;

  const load = useCallback(async () => {
    if (!dir || !git) return;
    const [b, s, h] = await Promise.all([native.git.branches(dir).catch(() => []), native.git.stashList(dir).catch(() => []), native.git.log(dir, 1).catch(() => [])]);
    setBranches(b);
    setStashes(s);
    setHead(h[0]?.hash ?? null);
    // While testing an older commit, list the branch it came from, so the next or previous version is one click away
    // (HEAD's own history when that branch is gone).
    const from = returnTo[dir];
    const ref = DETACHED.test(git.branch) && from && b.some((x) => !x.remote && x.name === from) ? from : undefined;
    setCommits(await native.git.log(dir, count, ref).catch(() => []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir, git?.branch, git?.lastCommit?.hash, count, returnTo[dir]]);
  useEffect(() => {
    void load();
  }, [load, version]);
  useEffect(() => setTarget(detached ? (saved ?? '') : (git?.branch ?? '')), [git?.branch, detached, saved, dir]);
  // On a branch (switched here, or in another git tool), the saved way back is stale: forget it.  `git` is always this
  // folder's (CodePage passes no info while the new folder's is still loading), so a project switch never forgets the
  // way back of the project it switches to.
  useEffect(() => {
    if (git && !detached && returnTo[dir]) {
      const next = { ...returnTo };
      delete next[dir];
      setReturnTo(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detached, git?.branch, dir]);

  const after = (r: CommandResult, okText: string, failTitle: string) => {
    if (r.ok) {
      notify(okText, 'ok');
      // Git exits 0 for some things worth reading: show its warnings too (see gitWarnings for what is left out).
      const warn = gitWarnings(r.stderr);
      if (warn) notify(warn, 'warn', { title: 'Git warning' });
    } else notify((r.stderr || r.stdout).trim(), 'err', { title: failTitle });
    setShown(null);
    ctx.reload();
    useCode.setState((s) => ({ version: s.version + 1 }));
    return r.ok;
  };

  /**
   * Before leaving a tested version: commits made there belong to no branch, and a checkout would leave them where
   * only git's reflog reaches.  Keep them on a new branch, or leave them behind on purpose.  ok false = cancelled;
   * keptOn = the branch they were kept on (now checked out, and the way back from the next test).
   */
  const guardDetached = async (): Promise<{ ok: boolean; keptOn?: string }> => {
    if (!detached) return { ok: true };
    const n = await native.git.unreachable(dir).catch(() => 0);
    if (n === 0) return { ok: true };
    const them = n === 1 ? 'it' : 'them';
    // One question with three answers: Cancel and Escape always cancel, never lead on to the destructive choice.
    const pick = await askChoice({
      title: `${n} commit${n === 1 ? '' : 's'} made while testing belong${n === 1 ? 's' : ''} to no branch`,
      message: `Switching away would leave ${them} behind, where Kinetic cannot bring ${them} back. Keep ${them} on a new branch first, or press Cancel to stay on this version.`,
      choices: [
        { id: 'keep', label: `Keep ${them} on a new branch` },
        { id: 'leave', label: `Leave ${them} behind`, danger: true },
      ],
    });
    if (pick == null) return { ok: false };
    if (pick === 'keep') {
      const keptOn = await startBranchHere(dir, `Keep ${n === 1 ? 'the commit' : `the ${n} commits`} on a new branch`);
      // The folder is on the new branch now, even if the caller stops next (Cancel on "put aside first?"): refresh, so
      // nothing still shows the tested version (Back to..., or Commit's "Start a branch here first").
      if (keptOn) {
        ctx.reload();
        useCode.setState((s) => ({ version: s.version + 1 }));
      }
      return keptOn ? { ok: true, keptOn } : { ok: false };
    }
    // The focus starts on Cancel: this is the second step after "Leave them behind", so an Enter held a moment too
    // long (or pressed twice) must not confirm it at once.
    const sure = await askConfirm({
      title: `Leave ${n === 1 ? 'the commit' : `the ${n} commits`} behind?`,
      message: `${n === 1 ? 'It will not be' : 'They will not be'} on any branch, and Kinetic cannot bring ${them} back. Press Cancel to stay on this version.`,
      okLabel: `Leave ${them} behind`,
      danger: true,
      focusCancel: true,
    });
    return { ok: sure };
  };

  /** Before a switch: offer to put uncommitted changes aside.  False = cancelled. */
  const clearWorkTree = async (what: string): Promise<boolean> => {
    // Read now, not from the page's last project info: Code Editor files may have just been saved (saveEditorBefore).
    const st = await native.git.status(dir).catch(() => null);
    const changed = st?.repo ? st.files.length : (git?.changedFiles.length ?? 0);
    if (!changed) return true;
    const ok = await askConfirm({
      title: `Put ${changed} uncommitted file${changed === 1 ? '' : 's'} aside first?`,
      message: `Switching to ${what} needs a clean folder. Your changes are put aside (git stash), not lost: bring them back from this tab whenever you want.`,
      okLabel: 'Put aside and switch',
    });
    if (!ok) return false;
    const r = await native.git.stash(dir, `Before switching to ${what}`);
    if (!r.ok) {
      notify((r.stderr || r.stdout).trim(), 'err', { title: 'Could not put the changes aside' });
      return false;
    }
    return true;
  };

  // Every action below changes the files on disk (or reads them, for a stash): unsaved Code Editor text would be left
  // out, and could later be saved over the other version.  saveEditorBefore asks first (Save all / Don't save / Cancel).
  const switchBranch = async (name: string) => {
    if (!name || name === git?.branch) return;
    if (!(await saveEditorBefore('switching branches'))) return;
    if (!(await guardDetached()).ok || !(await clearWorkTree(name))) return;
    after(await native.git.checkout(dir, name), `Switched to ${name}.`, 'Could not switch branch');
  };
  const testCommit = async (c: GitCommit) => {
    if (!(await saveEditorBefore('testing another version'))) return;
    const guard = await guardDetached();
    if (!guard.ok || !(await clearWorkTree(`commit ${c.hash.slice(0, 7)}`))) return;
    // The way back: the branch the commits were just kept on, else the branch this test starts from.
    const startedOn = guard.keptOn ?? (!detached && git?.branch ? git.branch : null);
    if (startedOn) setReturnTo({ ...returnTo, [dir]: startedOn });
    const ok = after(await native.git.checkoutCommit(dir, c.hash), `Now testing ${c.hash.slice(0, 7)}: build and deploy to try it on the robot.`, 'Could not check out that commit');
    if (!ok && startedOn) {
      const next = { ...returnTo };
      delete next[dir];
      setReturnTo(next);
    }
  };
  const backHome = async () => {
    // The branch chosen in the list (it starts at the one the test began from).
    const b = target || saved;
    if (!b) return notify('Choose the branch to go back to.', 'warn');
    // Commits kept on a new branch stay there; the student still goes back to the branch they chose.
    if (!(await saveEditorBefore('switching branches'))) return;
    if (!(await guardDetached()).ok || !(await clearWorkTree(b))) return;
    if (after(await native.git.checkout(dir, b), `Back on ${b}.`, 'Could not switch back')) {
      const next = { ...returnTo };
      delete next[dir];
      setReturnTo(next);
    }
  };
  const undo = async (c: GitCommit) => {
    if (!(await saveEditorBefore('undoing a commit'))) return;
    if (git?.dirty) return notify('Commit or put aside your uncommitted changes first.', 'warn');
    const ok = await askConfirm({
      title: `Undo “${c.subject}”?`,
      message: `This adds a new commit on ${git?.branch} that reverses ${c.hash.slice(0, 7)}. The original commit stays in the history, so you can undo the undo later.`,
      okLabel: 'Undo with a new commit',
    });
    if (!ok) return;
    after(await native.git.revert(dir, c.hash), `Undid ${c.hash.slice(0, 7)} with a new commit.`, 'Could not undo the commit');
  };
  const newBranch = async (from?: GitCommit) => {
    const name = await askText({
      title: from ? `New branch from ${from.hash.slice(0, 7)}` : 'New branch',
      label: from ? 'Branch name (it starts at this commit)' : `Branch name (it starts at the current commit${git?.dirty ? '; your uncommitted changes come along' : ''})`,
      placeholder: 'try-new-auto',
      okLabel: 'Create and switch',
      validate: BRANCH_NAME_RULE,
    });
    if (!name) return;
    if (from && (!(await saveEditorBefore('switching branches')) || !(await guardDetached()).ok || !(await clearWorkTree(name)))) return;
    if (after(await native.git.createBranch(dir, name.trim(), from?.hash), `Created ${name.trim()} and switched to it.`, 'Could not create the branch') && detached) {
      const next = { ...returnTo };
      delete next[dir];
      setReturnTo(next);
    }
  };
  const bringBack = async (s: GitStash) => {
    if (!(await saveEditorBefore('bringing changes back'))) return;
    if (git?.dirty) {
      const ok = await askConfirm({
        title: 'Bring the changes back on top of your current changes?',
        message: 'Git combines them. If they touch the same files or lines as your changes or this version, nothing is brought back and they stay in the list.',
        okLabel: 'Bring back',
      });
      if (!ok) return;
    }
    after(await native.git.stashPop(dir, s.ref, s.hash), 'Changes brought back.', 'Could not bring the changes back');
  };
  const showChanges = async (c: GitCommit) => {
    if (shown?.hash === c.hash) return setShown(null);
    setShown({ hash: c.hash, text: await native.git.show(dir, c.hash) });
  };

  if (!dir) return <EmptyState compact icon="branch" title="No project yet">Choose a project folder first (Project card, Folder tab).</EmptyState>;
  // The folder's info is still being read (just opened, or switched to): not yet "not a repository".
  if (!info && !ctx.infoError)
    return (
      <span className="hint">
        <span className="spinner" aria-hidden /> Reading the project…
      </span>
    );
  if (!git)
    return (
      <EmptyState compact icon="branch" title="Not a Git repository">
        Branches and history need git. Clone the project from GitHub (GitHub tab) to get its history.
      </EmptyState>
    );

  const backTo = target || saved;
  return (
    <>
      {detached ? (
        <Callout kind="warn" icon="clock">
          <strong>Testing an older version ({git.branch.replace(/^\(detached at |\)$/g, '')}).</strong> Build and deploy to try it on the robot. Commits made now
          belong to no branch, so go back before you change code (or start a branch here).
          <div className="cd-actions" style={{ marginTop: 10 }}>
            <AsyncButton className="btn primary small cd-btn-fit" onClick={backHome} disabled={!backTo} title={backTo ? `Back to ${backTo}` : undefined}>
              <Icon name="undo" size={14} /> Back to <span className="truncate">{backTo || 'a branch'}</span>
            </AsyncButton>
            <AsyncButton className="btn small" onClick={() => newBranch()}>
              <Icon name="branch" size={14} /> Start a branch here…
            </AsyncButton>
          </div>
        </Callout>
      ) : null}

      <div className="cd-field">
        <label htmlFor="hist-branch">{detached ? 'Go back to branch' : 'Branch'}</label>
        <div className="cd-inline">
          <select id="hist-branch" className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
            {detached && !target && <option value="">Choose a branch…</option>}
            <optgroup label="On this computer">
              {local.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                  {b.current ? ' (current)' : ''}
                </option>
              ))}
            </optgroup>
            {remote.length > 0 && (
              <optgroup label="On GitHub (from the last fetch)">
                {remote.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <AsyncButton className="btn primary" onClick={() => switchBranch(target)} disabled={!target || target === git.branch} title="Check out the chosen branch">
            <Icon name="branch" /> Switch
          </AsyncButton>
          <AsyncButton className="btn" onClick={() => newBranch()} title="Start a new branch from the current commit, to try changes without touching this one">
            <Icon name="plus" /> New branch…
          </AsyncButton>
        </div>
      </div>

      <div className="cd-field">
        <span className="cd-field-label">Uncommitted changes</span>
        {git.dirty ? (
          <div className="cd-inline">
            <span className="badge warn">● {git.changedFiles.length} file{git.changedFiles.length === 1 ? '' : 's'}</span>
            <span className="hint" style={{ flex: '1 1 200px' }}>
              Put them aside to test another version; bring them back any time.
            </span>
            <AsyncButton
              className="btn small"
              onClick={async () => {
                if (!(await saveEditorBefore('putting changes aside'))) return;
                after(await native.git.stash(dir), 'Changes put aside: the folder now matches the last commit.', 'Could not put the changes aside');
              }}
            >
              <Icon name="download" size={14} /> Put changes aside
            </AsyncButton>
          </div>
        ) : (
          <span className="hint">None: the folder matches the last commit.</span>
        )}
        {stashes.length > 0 && (
          <ul className="cd-file-list" aria-label="Changes put aside">
            {stashes.map((s) => (
              <li key={s.hash || s.ref}>
                <Icon name="clipboard" size={15} />
                <span className="cd-stash-text">
                  {s.message}
                  <span className="hint"> · {formatWhen(s.date)}</span>
                </span>
                {/* Not while testing an older version: changes put aside on a branch belong back on that branch. */}
                <AsyncButton
                  className="btn small"
                  onClick={() => bringBack(s)}
                  disabled={detached}
                  ariaLabel={`Bring back: ${s.message}`}
                  title={detached ? 'Go back to a branch first: changes are brought back on the branch they were put aside on' : undefined}
                >
                  Bring back
                </AsyncButton>
              </li>
            ))}
          </ul>
        )}
        {/* Said in text too: the disabled buttons' tooltip cannot be focused, read by a screen reader, or seen on touch. */}
        {stashes.length > 0 && detached && <span className="hint">Go back to a branch to bring these back: changes return to the branch they were put aside on.</span>}
      </div>

      <div className="cd-field">
        <span className="cd-field-label">
          Commits{detached && saved ? ` on ${saved}` : git.branch && !detached ? ` on ${git.branch}` : ''}
        </span>
        {commits == null ? (
          <span className="hint">
            <span className="spinner" aria-hidden /> Reading the history…
          </span>
        ) : commits.length === 0 ? (
          <span className="hint">No commits yet.</span>
        ) : (
          <ol className="cd-commits" aria-label="Commits, newest first">
            {commits.map((c) => {
              const isHead = c.hash === head;
              return (
                <li key={c.hash} className={`cd-commit ${isHead ? 'current' : ''}`}>
                  <div className="cd-commit-main">
                    <span className="cd-commit-dot" aria-hidden />
                    <div className="cd-commit-text">
                      <span className="cd-commit-subject">
                        {c.subject}
                        {isHead && <span className="badge ok cd-commit-badge">{detached ? 'Testing' : 'Current'}</span>}
                      </span>
                      <span className="hint">
                        <code className="chip">{c.hash.slice(0, 7)}</code> {c.author}, {formatWhen(c.date)}
                      </span>
                    </div>
                  </div>
                  <div className="cd-commit-actions">
                    <AsyncButton
                      className="btn small"
                      onClick={() => testCommit(c)}
                      disabled={isHead}
                      title="Check out this version to build and deploy it; go back to the branch when you are done"
                    >
                      <Icon name="play" size={12} /> Test this version
                    </AsyncButton>
                    <AsyncButton className="btn small ghost" onClick={() => showChanges(c)} ariaLabel={`${shown?.hash === c.hash ? 'Hide changes' : 'Changes'} of ${c.hash.slice(0, 7)}`}>
                      {shown?.hash === c.hash ? 'Hide changes' : 'Changes'}
                    </AsyncButton>
                    {/* Merge commits have no Undo: reversing one needs a choice of side that Undo does not guess. */}
                    {!detached && !c.merge && (
                      <AsyncButton className="btn small ghost" onClick={() => undo(c)} title="Add a new commit that reverses this one (the history is kept)">
                        <Icon name="undo" size={12} /> Undo…
                      </AsyncButton>
                    )}
                    <AsyncButton className="btn small ghost" onClick={() => newBranch(c)} ariaLabel={`New branch from ${c.hash.slice(0, 7)}`} title="Start a new branch at this commit">
                      <Icon name="branch" size={12} />
                    </AsyncButton>
                  </div>
                  {shown?.hash === c.hash && (
                    <pre className="code cd-diff fade-in" aria-label={`Changes in ${c.hash.slice(0, 7)}`} tabIndex={0}>
                      {shown.text.split('\n').map((l, i) => (
                        <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'diff-after' : l.startsWith('-') && !l.startsWith('---') ? 'diff-before' : undefined}>
                          {l || ' '}
                        </div>
                      ))}
                    </pre>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {commits && commits.length >= count && (
          <button className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setCount(count + 30)}>
            Show older commits
          </button>
        )}
      </div>
    </>
  );
}
