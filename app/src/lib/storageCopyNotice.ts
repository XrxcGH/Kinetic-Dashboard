// Says once per start what happened to the content of Kinetic's storage (electron/lib/pageStorage.ts).
import { notify } from '../components/toast';
import { storageNotice } from './storageCopyText';
import { storageStart } from './storageCopyStart';

export function sayStorageCopy(): void {
  const said = storageStart && storageNotice(storageStart);
  if (said) notify(said.text, 'warn', { title: said.title, timeoutMs: 0, once: true });
}
