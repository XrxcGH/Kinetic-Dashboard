// Says once per start that Kinetic's storage was empty and what happened to its content.
import { notify } from '../components/toast';
import { storageStart } from './storageCopyStart';

export function sayStorageCopy(): void {
  if (!storageStart) return;
  const { restored, savedAt, lost } = storageStart;
  if (restored)
    notify(
      `Kinetic's storage could not be read at this start. Your layouts, Test Day results, measured tags, and other saved data are back, as saved on ${new Date(savedAt).toLocaleString()}.`,
      'warn',
      { title: 'Saved data restored', timeoutMs: 0, once: true },
    );
  else if (lost)
    notify(
      "Kinetic's storage was empty at this start, and its copy is damaged. Layouts, Test Day results, and measured tags may be missing. The damaged copy is kept as page-storage.damaged in the app data folder: Settings > Developer opens it.",
      'warn',
      { title: 'Saved data is missing', timeoutMs: 0, once: true },
    );
}
