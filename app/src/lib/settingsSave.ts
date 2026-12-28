// One message that stays while the desktop app cannot write settings.json (electron/ipc/settings.ts tries again by
// itself).  Closed, it comes back with the next change that is not saved.  It goes away once a save works.  It covers
// every setting, also those with their own path to the file: the light or dark mode, the zoom, and the update options.
import { create } from 'zustand';
import { dismissToast, notify } from '../components/toast';
import { isElectron, native, onNative } from './ipc';

/** Why the settings are not on the disk, or null.  Settings and the competition mode banner show it, also after the message was closed. */
export const useSettingsSaveProblem = create<{ problem: string | null }>(() => ({ problem: null }));

let shown: number | null = null;

function show(problem: string | null) {
  useSettingsSaveProblem.setState({ problem });
  const next = problem ? notify(problem, 'warn', { title: 'Settings are not saved', keep: true }) : null;
  if (shown != null && shown !== next) dismissToast(shown);
  shown = next;
}

/** Says once that the settings file was damaged, also when main could only see that later (the file was locked, too). */
export function saySettingsProblem(): void {
  native.app.settingsProblem().then(
    (problem) => problem && notify(problem, 'warn', { title: 'Settings', timeoutMs: 0, once: true }),
    () => undefined,
  );
}

export function watchSettingsSave(): () => void {
  if (!isElectron) return () => {};
  let heard = false;
  const stop = onNative('app.settingsSaveProblem', (problem) => {
    heard = true;
    show(problem);
    if (!problem) saySettingsProblem();
  });
  // A save that failed before this page listened.
  native.app.settingsSaveProblem().then(
    (problem) => {
      if (!heard && problem) show(problem);
    },
    () => undefined,
  );
  return stop;
}
