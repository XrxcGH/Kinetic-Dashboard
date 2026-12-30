// Says once per start what happened to the content of Kinetic's storage (electron/lib/pageStorage.ts), and while it runs
// when changes cannot be saved.
import { dismissToast, notify } from '../components/toast';
import { isElectron, native, onNative } from './ipc';
import { storageNotice } from './storageCopyText';
import { storageStart } from './storageCopyStart';

export function sayStorageCopy(): void {
  const said = storageStart && storageNotice(storageStart);
  if (said) notify(said.text, 'warn', { title: said.title, timeoutMs: 0, once: true });
}

/** One message for each outage; it goes away once a write works again. */
export function watchStorageSave(): () => void {
  if (!isElectron) return () => {};
  let shown: number | null = null;
  let heard = false;
  const show = (failing: boolean) => {
    if (failing && shown === null) {
      shown = notify(
        'Kinetic cannot write to its data folder. If you close Kinetic before this is fixed, what you changed since then, such as layouts and Test Day results, can be lost. Export what you want to keep, such as the Test Day report. Then free some disk space, or close the program that uses the folder. Settings > Developer opens the folder.',
        'warn',
        { title: 'Your changes may not be saved', keep: true },
      );
    } else if (!failing && shown !== null) {
      dismissToast(shown);
      shown = null;
    }
  };
  const stop = onNative('pageStorage.saveProblem', (failing) => {
    heard = true;
    show(failing);
  });
  // It failed before this page listened.
  native.pageStorage.saveProblem().then(
    (failing) => {
      if (!heard) show(failing);
    },
    () => undefined,
  );
  return stop;
}
