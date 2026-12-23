// Closing or reloading while something is not saved.  The unload is canceled at once and the page asks (src/shell/
// UnloadQuestion.tsx), because a question that blocks the main process stops the page, the robot link, and STOP with it.
// "Leave without saving" then starts the same thing again.

/** What the question holds up.  A later one counts when it goes further: a quit during the question about a reload. */
const STEPS = ['reload', 'close', 'quit'] as const;
export type Leaving = (typeof STEPS)[number];

/** How long the page has to show its question before the system's dialog asks instead. */
export const SHOW_MS = 2000;

export interface UnloadAskOptions {
  /** Asks in the page, which answers with shown() and then answer(). */
  askPage(): void;
  /** Asks without the page (it is broken or hangs), and without blocking.  Resolves to true to leave. */
  askSystem(gone: AbortSignal): Promise<boolean>;
  leave(what: Leaving): void;
  /** Nothing is left: the person canceled, or the page with the question is gone. */
  canceled(): void;
  showMs?: number;
}

export function unloadAsk(o: UnloadAskOptions) {
  let started: Leaving = 'reload'; // a reload has no event of its own
  let asking: Leaving | null = null;
  let leaving = false;
  let timer: NodeJS.Timeout | undefined;
  let system: AbortController | null = null;
  const further = (a: Leaving, b: Leaving | null) => (b && STEPS.indexOf(b) > STEPS.indexOf(a) ? b : a);

  const stopAsking = () => {
    clearTimeout(timer);
    timer = undefined;
    system?.abort();
    system = null;
    asking = null;
  };
  const answer = (leave: boolean) => {
    if (!asking) return;
    const what = asking;
    stopAsking();
    leaving = leave;
    if (leave) o.leave(what);
    else o.canceled();
  };
  const askSystem = () => {
    timer = undefined;
    const mine = new AbortController();
    system = mine;
    const done = (leave: boolean) => {
      if (system === mine) answer(leave);
    };
    o.askSystem(mine.signal).then(done, () => done(false));
  };

  return {
    /** The window's 'close' and the app's 'before-quit', which both come before the page may block the unload. */
    starts(what: 'close' | 'quit') {
      started = further(started, what);
    },
    /** 'will-prevent-unload': the page blocks the unload. */
    prevented(e: { preventDefault(): void }) {
      const what = started;
      started = 'reload';
      if (leaving) {
        leaving = false;
        e.preventDefault(); // here it lets the unload go on
        return;
      }
      asking = further(what, asking);
      if (system) return;
      o.askPage();
      timer ??= setTimeout(askSystem, o.showMs ?? SHOW_MS);
    },
    /** The page shows its question. */
    shown() {
      clearTimeout(timer);
      timer = undefined;
      system?.abort();
      system = null;
    },
    answer,
    /** Another page is loaded, or its process ended: its question is gone. */
    pageGone() {
      started = 'reload';
      leaving = false;
      if (!asking) return;
      stopAsking();
      o.canceled();
    },
  };
}
