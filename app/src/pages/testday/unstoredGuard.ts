// Results that are only in memory, since the storage is full, are not lost without a question when the window closes or
// reloads, or when Kinetic restarts itself, as for a recording (robot/recordingGuard.ts).  TestDayPage imports this once.
import { askConfirm } from '../../components/Modal';
import { isElectron, native } from '../../lib/ipc';
import { allowUnloadOnce, registerUnsavedAsk, unloadAllowed } from '../editor/unsavedGuard';
import { anyUnstored, watchUnstored } from './session';

window.addEventListener('beforeunload', (e) => {
  if (!unloadAllowed() && anyUnstored()) e.preventDefault();
});
if (isElectron) {
  watchUnstored((any) => void native.window.setUnsavedResults(any).catch(() => undefined));
  registerUnsavedAsk(async (action) => {
    if (!anyUnstored()) return true;
    const ok = await askConfirm({
      title: `Lose Test Day results by ${action}?`,
      message: "Kinetic's storage is full, so the last results are only in memory. To keep them, press Cancel, then choose Export report in Test Day.",
      okLabel: 'Lose the results',
      danger: true,
      focusCancel: true,
    });
    if (ok) allowUnloadOnce();
    return ok;
  });
}
