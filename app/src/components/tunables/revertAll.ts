// "Revert all" and the one-field Revert, shared by the Tunables page and the dashboard Tunables card: the same confirm
// dialog, the same tuneRevert() call, and the same toasts in both places.
import type { TunableField } from '@shared/protocol';
import { gainStart } from '../../robot/gainStarts';
import { useRobot } from '../../robot/store';
import { askConfirm } from '../Modal';
import { notify, notifyError } from '../toast';
import { plural } from '../../lib/text';
import { tunableTitle } from './tunableMeta';

/** Fields that Revert all changes: every field whose value differs from the code or that has a value saved on the robot. */
export function revertableCount(fields: readonly Pick<TunableField, 'modified' | 'saved'>[]): number {
  let n = 0;
  for (const f of fields) if (f.modified || f.saved) n++;
  return n;
}

export interface RevertAllOptions {
  /** How many fields change (revertableCount of every field, not only the visible ones). */
  count: number;
  /**
   * Names of the live gains that differ from their start on this connection.  Read again after the dialog closes: a
   * reconnect meanwhile starts them over, and then nothing is sent for them.
   */
  gains?(): string[];
  /** true while a search or filter hides some fields: the dialog then says that hidden fields are reverted too. */
  filtered?: boolean;
  /** Called with true right before the robot is asked, and with false once it answered (a busy spinner). */
  onBusy?(busy: boolean): void;
}

/**
 * Asks "Revert every tunable?" and, on OK, reverts every field on the robot (decision D5: every changed field, never
 * only the visible ones).  Resolves true when the robot reverted them.
 */
export async function confirmRevertAll({ count, gains, filtered, onBusy }: RevertAllOptions): Promise<boolean> {
  const gainCount = gains?.().length ?? 0;
  const fieldsText =
    (count === 1 ? 'The changed field goes back to the value' : `All ${plural(count, 'changed field')} go back to the values`) +
    ' compiled into the code, and every value saved on the robot is forgotten. ';
  const gainsText =
    gainCount === 1
      ? 'One live gain goes back to the value it had when Kinetic connected. '
      : `${gainCount} live gains go back to the values they had when Kinetic connected. `;
  const ok = await askConfirm({
    title: 'Revert every tunable?',
    message:
      (count > 0 || gainCount === 0 ? fieldsText : '') +
      (gainCount > 0 ? gainsText : '') +
      (filtered ? 'This includes the fields the search or filters hide. ' : '') +
      'This cannot be undone.',
    okLabel: 'Revert all',
    danger: true,
  });
  if (!ok) return false;
  onBusy?.(true);
  try {
    if (count > 0 || gainCount === 0) {
      const r = await useRobot.getState().tuneRevert();
      if (!r.ok) {
        notify(`Could not revert: ${r.error ?? 'the robot refused.'}`, 'err');
        return false;
      }
    }
    if (gainCount > 0) {
      const results = await Promise.all((gains?.() ?? []).map(sendGainStart));
      const refused = results.find((r) => !r.ok);
      if (refused) {
        notify(`Could not revert every live gain: ${refused.error ?? 'the robot refused.'}`, 'err');
        return false;
      }
    }
    notify(
      gainCount === 0
        ? 'Every tunable is back to its compiled default.'
        : count > 0
          ? 'Every tunable is back to its compiled default, and every live gain to its starting value.'
          : 'Every live gain is back to its starting value.',
      'ok',
    );
    return true;
  } catch (e) {
    notifyError('Could not revert', e);
    return false;
  } finally {
    onBusy?.(false);
  }
}

/** Sends one live gain its start, through the same setTopic() call as a typed edit. */
async function sendGainStart(name: string): Promise<{ ok: boolean; error?: string }> {
  // Read at send time, never passed in: a start belongs to the connection it was seen on.
  const start = gainStart(name);
  if (start === undefined) return { ok: false, error: 'the robot has not sent its starting value yet.' };
  return useRobot.getState().setTopic(name, start);
}

/** Reverts one live gain to the value it had when this connection started, with a toast.  Resolves true on success. */
export async function revertGain(name: string, label: string): Promise<boolean> {
  try {
    const r = await sendGainStart(name);
    if (r.ok) notify(`${label} is back to its starting value.`, 'ok');
    else notify(`Could not revert ${label}: ${r.error ?? 'the robot refused.'}`, 'err');
    return r.ok;
  } catch (e) {
    notifyError(`Could not revert ${label}`, e);
    return false;
  }
}

/** Reverts one field to its compiled default (and forgets its saved value), with a toast.  Resolves true on success. */
export async function revertField(field: Pick<TunableField, 'id' | 'name' | 'label'>): Promise<boolean> {
  const title = tunableTitle(field);
  try {
    const r = await useRobot.getState().tuneRevert([field.id]);
    if (r.ok) notify(`${title} is back to its default.`, 'ok');
    else notify(`Could not revert ${title}: ${r.error ?? 'the robot refused.'}`, 'err');
    return r.ok;
  } catch (e) {
    notifyError(`Could not revert ${title}`, e);
    return false;
  }
}
