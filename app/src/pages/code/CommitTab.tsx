// Code & Deploy, Commit tab: commit tuned values and code changes on this computer.
import { useEffect, useMemo, useRef, useState } from 'react';
import { native } from '../../lib/ipc';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { DEFAULT_COMMIT_MESSAGE } from '@shared/names';
import { Icon } from '../../components/icons';
import { Callout, EmptyState, PathText } from '../../components/pageKit';
import { DETACHED, startBranchHere } from './HistoryTab';
import { useCode } from './codeStore';
import { keepCommitSelection } from './logic';
import { AsyncButton, type Ctx } from './shared';
import { saveEditorBefore } from '../editor/editorSaveGuard';

export function CommitTab({ ctx }: { ctx: Ctx }) {
  const git = ctx.info?.git;
  // Testing an older version (History tab): a commit now would belong to no branch, so a branch comes first.
  const detached = !!git && DETACHED.test(git.branch);
  const files = useMemo(() => git?.changedFiles ?? [], [git?.changedFiles]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(DEFAULT_COMMIT_MESSAGE);
  const [diff, setDiff] = useState<string | null>(null);

  // The list reloads often (a job ending, Save all before an action that is then canceled): each file keeps the box the
  // student left it with, and only a file new to the list starts checked.
  const prevFiles = useRef<string[]>([]);
  useEffect(() => {
    const previous = prevFiles.current;
    setSelected((sel) => keepCommitSelection(previous, files, sel));
    prevFiles.current = files;
  }, [files]);

  const showDiff = async () => {
    if (diff != null) return setDiff(null);
    setDiff(await native.git.diff(ctx.dir));
  };
  const commit = async () => {
    // A commit takes the files on disk: unsaved Code Editor text is saved first, or left out on the student's say.  A
    // file saved now may not be in this list yet; Save all reloads the list (even when this commit is then canceled),
    // keeping every box as the student left it, and a newly saved file joins the list checked for the next commit.
    if (!(await saveEditorBefore('committing'))) return;
    const list = files.filter((f) => selected.has(f));
    const ok = await askConfirm({
      title: `Commit ${list.length} file${list.length === 1 ? '' : 's'}?`,
      message: (
        <div className="col" style={{ gap: 6 }}>
          <span>
            Message: <strong>{message}</strong>
          </span>
          <span className="hint">This makes a commit on {git?.branch} on this computer. Push it from GitHub Desktop, VS Code, or Android Studio.</span>
        </div>
      ),
      okLabel: 'Commit',
    });
    if (!ok) return;
    const r = await native.git.commit(ctx.dir, message, list);
    if (r.ok) notify(r.stdout.trim().split('\n')[0] || 'Committed.', 'ok', { title: 'Committed' });
    else notify((r.stderr || r.stdout).trim(), 'err', { title: 'Commit failed' });
    setDiff(null);
    ctx.reload();
  };

  return (
    <>
      {!git ? (
        <EmptyState compact icon="commit" title={ctx.dir ? 'Not a git repository' : 'No project yet'}>
          {ctx.dir ? 'This folder has no git history, so there is nothing to commit.' : 'Choose a project folder first (Project card, Folder tab).'}
        </EmptyState>
      ) : !git.dirty ? (
        <EmptyState compact icon="check" title="Nothing to commit">
          Code you edit and values you write back from the Tunables page show up here, ready to commit.
        </EmptyState>
      ) : (
        <>
          {detached && (
            <Callout kind="warn" icon="clock">
              You are testing an older version, so a commit now would belong to no branch. Start a branch here first, or go back to a branch on the
              History tab of the Project card.
            </Callout>
          )}
          <div className="cd-list-head">
            <span>
              <strong>{selected.size}</strong> of {files.length} file{files.length === 1 ? '' : 's'} selected
            </span>
            <span className="spacer" />
            <button
              className="btn ghost small"
              onClick={() => setSelected(selected.size === files.length ? new Set() : new Set(files))}
              title="Select every changed file, or none"
            >
              {selected.size === files.length ? 'Select none' : 'Select all'}
            </button>
          </div>
          <ul className="cd-file-list" aria-label="Changed files">
            {files.map((f) => (
              <li key={f}>
                <label className="checkbox" style={{ flex: 1, minWidth: 0 }}>
                  <input
                    type="checkbox"
                    checked={selected.has(f)}
                    onChange={(e) => {
                      const s = new Set(selected);
                      if (e.target.checked) s.add(f);
                      else s.delete(f);
                      setSelected(s);
                    }}
                  />
                  {/* The file name stays in view; the folders in front of it are cut first (the tooltip has all). */}
                  <PathText path={f} />
                </label>
              </li>
            ))}
          </ul>
          <div className="cd-field">
            <label htmlFor="commit-msg">Message</label>
            <textarea id="commit-msg" className="textarea" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <div className="cd-actions">
            {detached ? (
              <AsyncButton
                className="btn primary"
                onClick={async () => {
                  if (await startBranchHere(ctx.dir, 'Start a branch for your commit')) {
                    ctx.reload();
                    useCode.setState((s) => ({ version: s.version + 1 }));
                  }
                }}
                title="Start a branch at the version you are testing, so your commit belongs to it"
              >
                <Icon name="branch" /> Start a branch here first…
              </AsyncButton>
            ) : (
              <AsyncButton className="btn primary" onClick={commit} disabled={!selected.size || !message.trim()} title="Commit on this computer (push it later from your git tool)">
                <Icon name="check" /> Commit {selected.size} file{selected.size === 1 ? '' : 's'}…
              </AsyncButton>
            )}
            <AsyncButton className="btn ghost" onClick={showDiff}>
              {diff != null ? 'Hide changes' : 'Show changes'}
            </AsyncButton>
          </div>
          {diff != null && (
            <pre className="code cd-diff fade-in" aria-label="Changes (git diff)" tabIndex={0}>
              {diff.split('\n').map((l, i) => (
                <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'diff-after' : l.startsWith('-') && !l.startsWith('---') ? 'diff-before' : undefined}>
                  {l || ' '}
                </div>
              ))}
            </pre>
          )}
        </>
      )}
    </>
  );
}
