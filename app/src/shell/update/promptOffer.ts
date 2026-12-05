// Which "Kinetic X is available" offer the update prompt shows on a Mac that installs updates from the DMG.
//
// Every check (the 4-hour tick or Check for updates) moves the state available -> checking -> available, and the
// renderer sees the "checking" state on its own.  Dropping the offer then would close a dialog the user opened from the
// status-bar chip (and remount an open one, moving focus back to Download), so the last offer is kept while a check
// runs.  Any other state ends it.
import type { UpdateState } from '@shared/ipc';

export type AvailableState = Extract<UpdateState, { kind: 'available' }>;

/**
 * @param state the current update state.
 * @param manual true when this Mac app cannot install updates itself.
 * @param last the offer shown in the previous render, or null.
 */
export function promptOffer(state: UpdateState | undefined, manual: boolean, last: AvailableState | null): AvailableState | null {
  if (!manual || !state) return null;
  if (state.kind === 'available') return state;
  if (state.kind === 'checking') return last;
  return null;
}
