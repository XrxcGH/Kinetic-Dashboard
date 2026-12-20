// Which page is shown.  navigate('tunables', {focus: 'RobotConstants.Shooter.SHOT_TABLE'}) lets one page open another,
// and openDoc('robot-setup.md', 'recommended-make-your-constants-tunable') opens one of the app's guides on the Help page.
import { create } from 'zustand';
import { isElectron, native } from './ipc';
import { PAGE_KEY, readLS, writeLS } from './storage';

interface NavState {
  page: string;
  params: Record<string, unknown>;
}

export const useNav = create<NavState>(() => ({
  page: readLS(PAGE_KEY) || 'dashboard',
  params: {},
}));

export function navigate(page: string, params: Record<string, unknown> = {}) {
  writeLS(PAGE_KEY, page);
  useNav.setState({ page, params });
}

/** What a page's leave guard asks: whether a navigation needs a yes, how to ask, and what to do before going on. */
export interface LeaveGuard {
  /** True when leaving `from` for `to` needs a yes first. */
  needsConfirm: (from: string, to: string) => boolean;
  /** Asks; true goes on. */
  confirm: () => Promise<boolean>;
  /** Runs after a yes, before the navigation goes on. */
  beforeLeave?: () => void;
}

/**
 * Asks before leaving a page, for every way of leaving (the side menu, the title bar menus, shortcuts, and links on
 * other cards all go through navigate()).  The navigation is put back at once, before React renders the next page,
 * then the confirmation decides.  Returns the unsubscribe.
 */
export function guardLeave(guard: LeaveGuard): () => void {
  let reverting = false;
  let leaving = false;
  return useNav.subscribe((s, prev) => {
    if (reverting) return;
    if (leaving) {
      leaving = false;
      return;
    }
    if (!guard.needsConfirm(prev.page, s.page)) return;
    const target = { page: s.page, params: s.params };
    reverting = true;
    try {
      navigate(prev.page, prev.params);
    } finally {
      reverting = false;
    }
    void guard.confirm().then((ok) => {
      if (!ok) return;
      guard.beforeLeave?.();
      leaving = true;
      navigate(target.page, target.params);
    });
  });
}

/**
 * Calls fn when the person has left the page.  The check waits a microtask, so a page's own leave guard (guardLeave)
 * decides first; it fires only if the page really changed.
 */
export function onPageLeft(fn: () => void): () => void {
  const page = useNav.getState().page;
  let alive = true;
  const unsub = useNav.subscribe((s, prev) => {
    if (s.page === prev.page) return;
    queueMicrotask(() => {
      if (alive && useNav.getState().page !== page) fn();
    });
  });
  return () => {
    alive = false;
    unsub();
  };
}

/** The guide that explains how to add the robot library. */
export const SETUP_DOC = 'robot-setup.md';

/** Opens one of the guides shipped with the app (docs/<file>) on the Help page, at a heading when `hash` is given. */
export async function openDoc(file: string, hash?: string) {
  if (isElectron) {
    try {
      const info = await native.app.info();
      const sep = info.docsDir.includes('\\') ? '\\' : '/';
      navigate('docs', { path: `${info.docsDir}${sep}${file}`, ...(hash ? { hash } : {}) });
      return;
    } catch {
      /* fall through to the Help page */
    }
  }
  navigate('docs');
}
