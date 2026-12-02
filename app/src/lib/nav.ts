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
