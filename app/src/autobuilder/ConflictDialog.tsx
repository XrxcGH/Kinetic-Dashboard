// Conflict view: the robot's copy of a file next to the saved copy here, as a line diff of the canonical texts (so
// formatting does not count), with "Use robot copy" and "Send this copy".
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { Modal } from '../components/Modal';
import { AbIcon } from './icons';
import { relOf, textOf } from './files/fileText';
import { robotCanonical, takeRobotCopy } from './files/robotSync';
import { sendThisCopy } from './files/sendToRobot';
import { plural } from '../lib/text';
import { collapseDiff, lineDiff, type DiffRow } from './ioCore';
import { useAutoBuilder, type HistoryKey } from './store';

const useConflict = create<{ key: HistoryKey | null }>(() => ({ key: null }));

export function openConflict(key: HistoryKey): void {
  useConflict.setState({ key });
}

function closeConflict(): void {
  useConflict.setState({ key: null });
}

export function ConflictHost() {
  const key = useConflict((s) => s.key);
  if (!key) return null;
  return <ConflictDialog key={key} fileKey={key} />;
}

function ConflictDialog({ fileKey }: { fileKey: HistoryKey }) {
  const entrySaved = useAutoBuilder((s) => (fileKey === 'project' ? s.projectEntry.savedJson : s.files[fileKey]?.savedJson ?? null));
  const dirty = useAutoBuilder((s) => (fileKey === 'project' ? s.projectEntry.dirty : !!s.files[fileKey]?.dirty));
  const busy = useAutoBuilder((s) => s.busy);
  const [robot, setRobot] = useState<{ canonical: string; error: string | null } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const rel = relOf(fileKey);

  useEffect(() => {
    let live = true;
    robotCanonical(fileKey).then(
      (r) => live && setRobot(r),
      (e) => live && setLoadError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [fileKey]);

  const local = entrySaved ?? textOf(fileKey) ?? '';
  const rows: DiffRow[] | null = useMemo(() => {
    if (!robot) return null;
    const ops = lineDiff(local, robot.canonical);
    return ops ? collapseDiff(ops) : null;
  }, [robot, local]);
  const stats = useMemo(() => {
    if (!rows) return null;
    let add = 0;
    let del = 0;
    for (const r of rows) if (r.type === 'add') add++;
    else if (r.type === 'del') del++;
    return { add, del };
  }, [rows]);

  const act = async (f: () => Promise<boolean>) => {
    if (await f()) closeConflict();
  };

  return (
    <Modal
      title={`Compare ${rel} with the robot`}
      onClose={closeConflict}
      width={920}
      actions={
        <>
          <button type="button" className="btn" onClick={closeConflict}>
            Close
          </button>
          <button type="button" className="btn" disabled={!!busy || !robot || !!robot.error} onClick={() => void act(() => takeRobotCopy(fileKey))}>
            <AbIcon name="download" />
            Use robot copy
          </button>
          {/* Not `disabled` while busy: the question it can ask gives the focus back to it. */}
          <button type="button" className={`btn primary${busy ? ' busy' : ''}`} aria-disabled={!!busy || undefined} onClick={() => !busy && void act(() => sendThisCopy(fileKey))}>
            <AbIcon name="send" />
            Send this copy
          </button>
        </>
      }
    >
      <div className="ab-conflict">
        <p className="ab-conflict-lead">
          Lines starting with <span className="ab-diff-sign ab-diff-del">−</span> are only in your {dirty ? 'saved ' : ''}copy here; lines starting
          with <span className="ab-diff-sign ab-diff-add">+</span> are only on the robot.
          {dirty && ' Your unsaved changes are not part of this comparison.'}
        </p>
        {loadError && (
          <div className="ab-sh-msg ab-sh-msg-err" role="alert">
            <AbIcon name="warn" />
            Could not read the robot copy: {loadError}
          </div>
        )}
        {robot?.error && (
          <div className="ab-sh-msg ab-sh-msg-warn" role="status">
            <AbIcon name="warn" />
            The robot copy cannot be opened in the editor ({robot.error}). It is shown as stored.
          </div>
        )}
        {!robot && !loadError && (
          <div className="ab-conflict-loading" role="status">
            Reading the robot copy…
          </div>
        )}
        {robot && !rows && <div className="ab-sh-msg ab-sh-msg-warn">These files are too long to compare line by line.</div>}
        {rows && stats && (
          <>
            <div className="ab-conflict-stats" role="status">
              {stats.add === 0 && stats.del === 0 ? (
                <>
                  <AbIcon name="check" />
                  The contents are the same; only the formatting differs.
                </>
              ) : (
                <>
                  <span>
                    <span className="ab-diff-sign ab-diff-del">−</span> {plural(stats.del, 'line')} here
                  </span>
                  <span>
                    <span className="ab-diff-sign ab-diff-add">+</span> {plural(stats.add, 'line')} on the robot
                  </span>
                </>
              )}
            </div>
            <div className="ab-diff" role="table" aria-label="Differences">
              {rows.map((r, i) =>
                r.type === 'skip' ? (
                  <div key={i} className="ab-diff-row ab-diff-skip" role="row">
                    <span role="cell">
                      {plural(r.count, 'unchanged line')}
                    </span>
                  </div>
                ) : (
                  <div key={i} className={`ab-diff-row ab-diff-${r.type}`} role="row">
                    <span className="ab-diff-ln" role="cell" aria-label={r.a ? `Line ${r.a} here` : undefined}>
                      {r.a ?? ''}
                    </span>
                    <span className="ab-diff-ln" role="cell" aria-label={r.b ? `Line ${r.b} on the robot` : undefined}>
                      {r.b ?? ''}
                    </span>
                    <span className="ab-diff-sign" role="cell" aria-label={r.type === 'add' ? 'Only on the robot' : r.type === 'del' ? 'Only here' : undefined}>
                      {r.type === 'add' ? '+' : r.type === 'del' ? '−' : ''}
                    </span>
                    <span className="ab-diff-text" role="cell">
                      {r.text || ' '}
                    </span>
                  </div>
                ),
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
