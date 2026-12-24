// Whether a robot web page in a <webview> still runs: its process can end (out of memory), or the page can stop
// answering (an endless loop).  A <webview> has an event for the first only, so a small question ("0") goes to the page
// every few seconds, and two in a row without an answer count as not responding.
export type PageHealth = 'ok' | 'stopped' | 'hung';

export const ASK_MS = 5000;

/** The part of Electron's <webview> used here. */
export interface WatchedPage {
  isConnected: boolean;
  isLoading(): boolean;
  executeJavaScript(code: string): Promise<unknown>;
  addEventListener(type: string, listener: () => void): void;
}

/**
 * Calls `onChange` when the page stops, hangs, or runs again.  It ends by itself once the element is gone.
 * `asksPerson`: the page shows a message (PageMessage.tsx) and stands still until it is answered, which is no hang.
 */
export function watchPage(page: WatchedPage, onChange: (health: PageHealth) => void, asksPerson: () => boolean = () => false): void {
  let health: PageHealth = 'ok';
  let ready = false;
  /** The number of the question that waits for an answer (0: none), and how often it was found waiting. */
  let waiting = 0;
  let missed = 0;
  let asked = 0;
  const say = (next: PageHealth) => {
    if (next !== health) onChange((health = next));
  };
  const reset = () => {
    waiting = 0;
    missed = 0;
  };
  page.addEventListener('dom-ready', () => (ready = true));
  page.addEventListener('did-start-loading', () => {
    reset();
    say('ok');
  });
  page.addEventListener('render-process-gone', () => {
    ready = false;
    reset();
    say('stopped');
  });
  const timer = setInterval(() => {
    if (!page.isConnected) return clearInterval(timer);
    if (asksPerson() && health !== 'stopped') {
      missed = 0;
      return say('ok');
    }
    // While it loads, a question waits for the end of the load, which can take long on robot Wi-Fi.
    if (!ready || page.isLoading()) return;
    if (waiting) {
      if (++missed >= 2) say('hung');
      return;
    }
    const n = (waiting = ++asked);
    const answered = () => {
      if (waiting !== n) return;
      reset();
      say('ok');
    };
    page.executeJavaScript('0').then(answered, answered);
  }, ASK_MS);
}
