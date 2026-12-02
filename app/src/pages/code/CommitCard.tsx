// Code & Deploy, Commit card: commit and push the tuned values.
import { useEffect, useMemo, useState } from 'react';
import { native } from '../../lib/ipc';
import { askConfirm } from '../../components/Modal';
import { notify } from '../../components/toast';
import { DEFAULT_COMMIT_MESSAGE } from '@shared/names';
import { Icon } from '../../components/icons';
import { CardHead, EmptyState } from '../../components/pageKit';
import { AsyncButton, type Ctx } from './shared';

export function CommitCard({ ctx }: { ctx: Ctx }) {
  const git = ctx.info?.git;
  const files = useMemo(() => git?.changedFiles ?? [], [git?.changedFiles]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(DEFAULT_COMMIT_MESSAGE);
  const [diff, setDiff] = useState<string | null>(null);

  useEffect(() => setSelected(new Set(files)), [files]);

  const showDiff = async () => {
    if (diff != null) return setDiff(null);
    setDiff(await native.git.diff(ctx.dir));
  };
  const commit = async () => {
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
    <section className="panel pg-card cd-card" aria-labelledby="commit-title">
      <CardHead icon="commit" title="Commit" id="commit-title" sub="Save tuned values and code changes in the git history">
        {git && (git.dirty ? <span className="badge warn">● {files.length} changed</span> : <span className="badge ok">✓ Clean</span>)}
      </CardHead>
      {!git ? (
        <EmptyState compact icon="commit" title={ctx.dir ? 'Not a git repository' : 'No project yet'}>
          {ctx.dir ? 'This folder has no git history, so there is nothing to commit.' : 'Choose a project folder first (Project card).'}
        </EmptyState>
      ) : !git.dirty ? (
        <EmptyState compact icon="check" title="Nothing to commit">
          Values you write back from the Tunables page show up here, ready to commit.
        </EmptyState>
      ) : (
        <>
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
                  <span className="truncate" title={f}>
                    {f}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="cd-field">
            <label htmlFor="commit-msg">Message</label>
            <textarea id="commit-msg" className="textarea" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <div className="cd-actions">
            <AsyncButton className="btn primary" onClick={commit} disabled={!selected.size || !message.trim()} title="Commit on this computer (push it later from your git tool)">
              <Icon name="check" /> Commit {selected.size} file{selected.size === 1 ? '' : 's'}…
            </AsyncButton>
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
    </section>
  );
}
