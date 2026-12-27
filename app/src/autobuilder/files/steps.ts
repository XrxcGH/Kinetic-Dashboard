// What every file step of the Auto Builder uses: the store's state now, an error's text, and the busy text with its toast.
import { notify } from '../../components/toast';
import { ipcErrorText } from '../../lib/ipc';
import { useAutoBuilder } from '../store';

export const st = () => useAutoBuilder.getState();

export const errText = ipcErrorText;

/** Runs an IO step with the busy text set, turning errors into a toast.  Returns null on failure. */
export async function withBusy<T>(text: string, fail: string, run: () => Promise<T>): Promise<T | null> {
  st().setBusy(text);
  try {
    return await run();
  } catch (e) {
    notify(`${fail}: ${errText(e)}`, 'err');
    return null;
  } finally {
    st().setBusy(null);
  }
}
