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

/** A message this soon after the last one was closed counts as repeated, also when the page reloaded itself in between. */
const AGAIN_MS = 30_000;

/** The page of a URL: a page that reloads itself may put a new number in the query. */
const pageOf = (url: unknown) => String(url).replace(/[?#].*$/, '');

export function guestDialogs(show: (d: GuestDialog) => void, close: (id: number) => void, now: () => number = Date.now) {
  const open = new Map<number, { guest: Guest; answer: Answer }>();
  const guests = new Map<number, Guest>();
  /** The guests whose messages the person stopped, until that person reloads the page or it goes to another one. */
  const stopped = new WeakSet<Guest>();
  /** The guests the person reloads: they start afresh once the new page is there. */
  const reloading = new WeakSet<Guest>();
  /** How many messages a page has shown since it loaded. */
  const shown = new WeakMap<Guest, number>();
  /** When a guest's last message was closed. */
  const closedAt = new WeakMap<Guest, number>();
  const at = new WeakMap<Guest, string>();
  let last = 0;

  const drop = (guest: Guest) => {
    for (const [id, d] of open) {
      if (d.guest !== guest) continue;
      open.delete(id);
      closedAt.set(guest, now());
      close(id);
    }
  };

  return {
    /** Takes the messages of this robot page over from Electron. */
    take(guest: Guest): boolean {
      if (!guest.listenerCount('-run-dialog')) return false;
      guest.removeAllListeners('-run-dialog');
      guests.set(guest.id, guest);
      guest.on('-run-dialog', (info: Info, answer: Answer) => {
        if (stopped.has(guest) || info.dialogType === 'prompt') return answer(false, '');
        const n = (shown.get(guest) ?? 0) + 1;
        shown.set(guest, n);
        const id = ++last;
        open.set(id, { guest, answer });
        show({ id, guest: guest.id, asks: info.dialogType === 'confirm', message: String(info.messageText ?? '').slice(0, MAX_TEXT), repeated: n > 1 || now() - (closedAt.get(guest) ?? -Infinity) < AGAIN_MS });
      });
      guest.on('-cancel-dialogs', () => drop(guest)); // the page is going away: nobody waits for the answer
      guest.on('render-process-gone', () => drop(guest));
      guest.on('destroyed', () => {
        drop(guest);
        guests.delete(guest.id);
      });
      guest.on('did-navigate', (_e: unknown, url: string) => {
        shown.delete(guest);
        const other = at.has(guest) && at.get(guest) !== pageOf(url);
        at.set(guest, pageOf(url));
        if (!other && !reloading.has(guest)) return; // a page that reloads itself stays stopped
        reloading.delete(guest);
        stopped.delete(guest);
        closedAt.delete(guest);
      });
      return true;
    },
    /** The person reloads this robot page: its messages show again once it has loaded. */
    again(guestId: number) {
      const guest = guests.get(guestId);
      if (guest) reloading.add(guest);
    },
    /** The person's answer.  `stop`: every later message of that page is canceled at once, until the person reloads it. */
    answer(id: number, ok: boolean, stop: boolean) {
      const d = open.get(id);
      if (!d) return;
      open.delete(id);
      closedAt.set(d.guest, now());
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
