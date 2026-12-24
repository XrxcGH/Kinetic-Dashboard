// The messages of a robot web page (alert and confirm in a <webview>).  Electron would show each in a box
// attached to the main window, which then takes no click and no key: STOP and Esc are out of reach until somebody
// answers, and a page can open the next box at once.  So the message goes to the app page instead, which shows it above
// the robot page (src/pages/integrations/PageMessage.tsx).  The robot page waits for the answer, as in a browser.
//
// Electron has no prompt(): the page's call fails before anything here hears of it.
//
// '-run-dialog' and '-cancel-dialogs' are Electron's own events (lib/browser/api/web-contents.ts), not documented ones.
// Without them (another Electron), take() returns false and Electron's box is back.
import type { EventEmitter } from 'node:events';
import type { GuestDialog } from '../../shared/ipc';

/** More of a message than this is cut: it has to fit above the page. */
const MAX_TEXT = 4000;

type Answer = (ok: boolean, input: string) => void;

interface Guest extends EventEmitter {
  id: number;
}

interface Info {
  dialogType?: string;
  messageText?: string;
}

export function guestDialogs(show: (d: GuestDialog) => void, close: (id: number) => void) {
  const open = new Map<number, { guest: Guest; answer: Answer }>();
  /** The pages whose messages the person stopped, until they load again. */
  const stopped = new WeakSet<Guest>();
  /** How many messages a page has shown since it loaded. */
  const shown = new WeakMap<Guest, number>();
  let last = 0;

  const drop = (guest: Guest) => {
    for (const [id, d] of open) {
      if (d.guest !== guest) continue;
      open.delete(id);
      close(id);
    }
  };

  return {
    /** Takes the messages of this robot page over from Electron. */
    take(guest: Guest): boolean {
      if (!guest.listenerCount('-run-dialog')) return false;
      guest.removeAllListeners('-run-dialog');
      guest.on('-run-dialog', (info: Info, answer: Answer) => {
        if (stopped.has(guest) || info.dialogType === 'prompt') return answer(false, '');
        const n = (shown.get(guest) ?? 0) + 1;
        shown.set(guest, n);
        const id = ++last;
        open.set(id, { guest, answer });
        show({ id, guest: guest.id, asks: info.dialogType === 'confirm', message: String(info.messageText ?? '').slice(0, MAX_TEXT), repeated: n > 1 });
      });
      guest.on('-cancel-dialogs', () => drop(guest)); // the page is going away: nobody waits for the answer
      guest.on('render-process-gone', () => drop(guest));
      guest.on('destroyed', () => drop(guest));
      guest.on('did-navigate', () => {
        shown.delete(guest);
        stopped.delete(guest);
      });
      return true;
    },
    /** The person's answer.  `stop`: every later message of that page is canceled at once, until it loads again. */
    answer(id: number, ok: boolean, stop: boolean) {
      const d = open.get(id);
      if (!d) return;
      open.delete(id);
      if (stop) stopped.add(d.guest);
      d.answer(ok, '');
      if (!stop) return;
      // Its other open messages (frames in the page have their own) wait for an answer too.
      const others = [...open.values()].filter((o) => o.guest === d.guest);
      drop(d.guest);
      for (const o of others) o.answer(false, '');
    },
  };
}
