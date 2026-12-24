// The one question a send, or a save on the robot, asks when it would change more there than the user chose to change.
import { useId, useState } from 'react';
import { askChoice, askConfirm } from '../components/Modal';
import { listText, plural } from '../lib/text';
import { type SendReview } from './sendCheck';

const MAX_LINES = 5;

function Lines({ items, more }: { items: string[]; more: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const long = items.length > MAX_LINES + 1;
  return (
    <>
      <ul className="ab-sendcheck-list" id={id}>
        {(long && !open ? items.slice(0, MAX_LINES) : items).map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      {long && (
        <button type="button" className="btn small ghost ab-sendcheck-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? 'Show fewer' : `Show ${plural(items.length - MAX_LINES, `more ${more}`)}`}
        </button>
      )}
    </>
  );
}

export function SendCheckMessage({ review: r, save }: { review: SendReview; save: boolean }) {
  const doing = save ? 'saving' : 'sending';
  const others = r.notOpen
    ? 'Autos on the robot that are not open here, or changed since you opened them,'
    : r.every
      ? `Every auto on the robot that you are not ${doing}`
      : `${r.affected.length === 1 ? 'One auto' : 'Some autos'} that you are not ${doing}`;
  return (
    <div className="ab-sendcheck">
      {r.affected.length > 0 ? (
        <div>
          <strong>{others} would change:</strong>
          <Lines items={r.affected.map((a) => (a.stops ? `“${a.name}” would stop working: ${a.stops}` : `“${a.name}”`))} more="auto" />
        </div>
      ) : (
        <div>No other auto on the robot would drive differently.</div>
      )}
      {r.projectChanges.length > 0 && (
        <div>
          <strong>{r.newProject ? 'The robot has no project file and uses the defaults. Your project file changes them:' : 'In the robot’s project file:'}</strong>
          <Lines items={r.projectChanges} more="change" />
        </div>
      )}
      {r.unseen.length > 0 && <div>The robot has a different copy of the {listText(r.unseen)}. {save ? 'Saving' : 'Sending'} replaces it.</div>}
      {r.canKeepProject && r.affectedByPaths.length > 0 && (
        <div>
          If you keep the robot’s project file, {listText(r.affectedByPaths.map((n) => `“${n}”`))} still {r.affectedByPaths.length === 1 ? 'changes' : 'change'}, because of a path you are sending.
        </div>
      )}
      {!save && r.keepBlocked && <div>{r.keepBlocked}</div>}
    </div>
  );
}

/** 'keep' = send without the project file (never offered for a save), 'send' = write everything, null = Cancel. */
export async function askSend(review: SendReview, save = false): Promise<'keep' | 'send' | null> {
  const title = review.affected.length ? 'Change other autos on the robot?' : 'Replace the robot’s copy?';
  const message = <SendCheckMessage review={review} save={save} />;
  if (save || !review.canKeepProject) return (await askConfirm({ title, message, okLabel: save ? 'Save anyway' : 'Send anyway', danger: true, focusCancel: true })) ? 'send' : null;
  return askChoice({
    title,
    message,
    choices: [
      { id: 'keep', label: 'Keep the robot’s project file' },
      { id: 'send', label: 'Send anyway', danger: true },
    ],
  });
}
