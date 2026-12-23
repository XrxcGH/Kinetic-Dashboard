// Asks before leaving the Mechanisms page while gains applied on the robot are not saved.
import { askConfirm } from '../../components/Modal';
import { navigate, useNav } from '../../lib/nav';
import { leaveUnsavedMessage, leaveUnsavedNeedsConfirm, LEAVE_UNSAVED_OK, LEAVE_UNSAVED_TITLE } from '../../mechanisms/ownership';
import type { GainKey } from '../../mechanisms/types';

let removeGuard: (() => void) | null = null;

/**
 * Covers every way of leaving (all go through lib/nav.ts navigate()): the navigation is put back at once, then the
 * confirmation decides. Installed once by the page; a second install replaces the first.
 */
export function installUnsavedLeaveGuard(getUnsaved: () => { name: string; gains: GainKey[] }[]): () => void {
  removeGuard?.();
  let reverting = false;
  let leaving = false;
  const unsub = useNav.subscribe((s, prev) => {
    if (reverting) return;
    if (leaving) {
      leaving = false;
      return;
    }
    const unsaved = getUnsaved();
    if (!leaveUnsavedNeedsConfirm(prev.page, s.page, unsaved.length)) return;
    const target = { page: s.page, params: s.params };
    reverting = true;
    try {
      navigate(prev.page, prev.params);
    } finally {
      reverting = false;
    }
    void askConfirm({ title: LEAVE_UNSAVED_TITLE, message: leaveUnsavedMessage(unsaved), okLabel: LEAVE_UNSAVED_OK, danger: true }).then((ok) => {
      if (!ok) return;
      leaving = true;
      navigate(target.page, target.params);
    });
  });
  removeGuard = unsub;
  return unsub;
}
