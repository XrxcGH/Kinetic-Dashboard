// Desktop app: a recording that is only in memory (its file could not be written) is not lost without a question when
// the window closes or reloads, or when Kinetic restarts itself.  The main process words the window's question
// (electron/lib/unloadQuestion.ts), and learns from recorder.setUnsaved what it is about.
import { askConfirm } from '../components/Modal';
import { isElectron, native } from '../lib/ipc';
import { allowUnloadOnce, registerUnsavedAsk, unloadAllowed } from '../pages/editor/unsavedGuard';
import { recordingUnsaved, useRecorder } from './recorder';

const unsaved = () => recordingUnsaved(useRecorder.getState());

/** Called once when the page starts. */
export function guardRecordings(): void {
  if (!isElectron) return; // a browser has its own question (recorder.ts)
  let told = false;
  const tell = (on: boolean) => {
    told = on;
    void native.recorder.setUnsaved(on).catch(() => undefined);
  };
  tell(unsaved()); // also false: the page before a reload may have said true
  void native.window.setUnsavedResults(false).catch(() => undefined); // the same (pages/testday/unstoredGuard.ts)
  useRecorder.subscribe((s) => {
    if (recordingUnsaved(s) !== told) tell(!told);
  });
  window.addEventListener('beforeunload', (e) => {
    if (unloadAllowed() || !unsaved()) return;
    e.preventDefault();
    e.returnValue = '';
  });
  registerUnsavedAsk(async (action) => {
    if (!unsaved()) return true;
    const ok = await askConfirm({
      title: `Lose the recording by ${action}?`,
      message: 'A recording is only in memory, not in a file. To keep it, press Cancel, stop the recording if it still runs, then open it under Recordings and choose Export to WPILOG.',
      okLabel: 'Lose the recording',
      danger: true,
      focusCancel: true,
    });
    if (ok) allowUnloadOnce();
    return ok;
  });
}
