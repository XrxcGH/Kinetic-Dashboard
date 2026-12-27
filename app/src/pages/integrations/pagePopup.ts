// Says that a robot web page wanted a new window which Kinetic did not open (electron/lib/webPermissions.ts newWindows),
// with a button to open it, or the page itself, in the web browser.
import type { PagePopup } from '@shared/ipc';
import { dismissToast, notify } from '../../components/toast';
import { openExternal } from '../../lib/ipc';

/** The longest address shown in full. */
const MAX_CHARS = 90;
let shown: number | null = null;

function hostOf(url: string): string {
  try {
    return new URL(url).host || 'A robot page';
  } catch {
    return 'A robot page';
  }
}

export function tellPagePopup({ why, url, page }: PagePopup): void {
  const from = hostOf(page);
  const open = (address: string) => openExternal(address, (e) => notify(String(e), 'err'));
  // One at a time: a page that asks again takes the place of its last message.
  if (shown != null) dismissToast(shown);
  if ((why === 'noClick' || why === 'another') && url) {
    const short = url.length > MAX_CHARS ? `${url.slice(0, MAX_CHARS)}…` : url;
    const text =
      why === 'another'
        ? `${from} wants to open another window: ${short}. Kinetic opens only one for each click.`
        : `${from} wants to open ${short}. Nobody clicked, so Kinetic did not open it.`;
    shown = notify(text, 'info', { action: { label: 'Open', onClick: () => open(url) } });
    return;
  }
  const text =
    why === 'form'
      ? `${from} sent a form to a new window, which Kinetic cannot open. Use the page in your web browser for this.`
      : why === 'blank'
        ? `${from} opened an empty window, which Kinetic cannot show. Use the page in your web browser for this.`
        : `${from} wanted to open an address that is not a web page. Kinetic opens only web pages.`;
  shown = notify(text, 'info', { action: { label: 'Open the page in the browser', onClick: () => open(page) } });
}
