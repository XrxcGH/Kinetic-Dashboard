// The one question "Send to robot" asks when it would change more on the robot than the files the user is sending.
import { askChoice, askConfirm } from '../components/Modal';
import { plural } from '../lib/text';
import { capped, type SendReview } from './sendCheck';

const MAX_LINES = 5;

function Lines({ items, more }: { items: string[]; more: string }) {
  const shown = items.length > MAX_LINES + 1 ? items.slice(0, MAX_LINES) : items;
  return (
    <ul className="ab-sendcheck-list">
      {shown.map((t) => (
        <li key={t}>{t}</li>
      ))}
      {shown.length < items.length && <li>and {plural(items.length - shown.length, `more ${more}`)}</li>}
    </ul>
  );
}

function SendCheckMessage({ review: r }: { review: SendReview }) {
  const others = r.every ? 'Every auto on the robot that you are not sending' : r.affected.length === 1 ? 'One auto that you are not sending' : 'Some autos that you are not sending';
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
          <strong>In the robot’s project file:</strong>
          <Lines items={r.projectChanges} more="change" />
        </div>
      )}
      {r.unseen.length > 0 && <div>The robot has a different copy of the {capped(r.unseen)}. Sending replaces it.</div>}
      {r.canKeepProject && r.affectedByPaths.length > 0 && (
        <div>
          If you keep the robot’s project file, {capped(r.affectedByPaths.map((n) => `“${n}”`))} still {r.affectedByPaths.length === 1 ? 'changes' : 'change'}, because of a path you are sending.
        </div>
      )}
      {r.keepBlocked && <div>{r.keepBlocked}</div>}
    </div>
  );
}

/** 'keep' = send without the project file, 'send' = send everything, null = Cancel. */
export async function askSend(review: SendReview): Promise<'keep' | 'send' | null> {
  const title = review.affected.length ? 'Change other autos on the robot?' : 'Replace the robot’s copy?';
  const message = <SendCheckMessage review={review} />;
  if (!review.canKeepProject) return (await askConfirm({ title, message, okLabel: 'Send anyway', danger: true, focusCancel: true })) ? 'send' : null;
  return askChoice({
    title,
    message,
    choices: [
      { id: 'keep', label: 'Keep the robot’s project file' },
      { id: 'send', label: 'Send anyway', danger: true },
    ],
  });
}
