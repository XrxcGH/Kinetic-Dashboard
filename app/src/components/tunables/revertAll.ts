// "Revert all" and the one-field Revert, shared by the Tunables page and the dashboard Tunables card: the same confirm
// dialog, the same tuneRevert() call, and the same toasts in both places.
import type { TunableField } from '@shared/protocol';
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
  /** true while a search or filter hides some fields: the dialog then says that hidden fields are reverted too. */
  filtered?: boolean;
  /** Called with true right before the robot is asked, and with false once it answered (a busy spinner). */
  onBusy?(busy: boolean): void;
}

/**
 * Asks "Revert every tunable?" and, on OK, reverts every field on the robot (decision D5: every changed field, never
 * only the visible ones).  Resolves true when the robot reverted them.
 */
export async function confirmRevertAll({ count, filtered, onBusy }: RevertAllOptions): Promise<boolean> {
  const ok = await askConfirm({
    title: 'Revert every tunable?',
    message:
      (count === 1 ? 'The changed field goes back to the value' : `All ${plural(count, 'changed field')} go back to the values`) +
      ' compiled into the code, and every value saved on the robot is forgotten. ' +
      (filtered ? 'This includes the fields the search or filters hide. ' : '') +
      'This cannot be undone.',
    okLabel: 'Revert all',
    danger: true,
  });
  if (!ok) return false;
  onBusy?.(true);
  try {
    const r = await useRobot.getState().tuneRevert();
    if (r.ok) notify('Every tunable is back to its compiled default.', 'ok');
    else notify(`Could not revert: ${r.error ?? 'the robot refused.'}`, 'err');
    return r.ok;
  } catch (e) {
    notifyError('Could not revert', e);
    return false;
  } finally {
    onBusy?.(false);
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
