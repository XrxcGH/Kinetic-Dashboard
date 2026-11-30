// Which page is shown.  navigate('tunables', {focus: 'BioBuzzConstants.Shooter.SHOT_TABLE'}) lets one page open another.
import { create } from 'zustand';

interface NavState {
  page: string;
  params: Record<string, unknown>;
}

export const useNav = create<NavState>(() => ({
  page: (() => {
    try {
      return localStorage.getItem('kinetic.page') || 'dashboard';
    } catch {
      return 'dashboard';
    }
  })(),
  params: {},
}));

export function navigate(page: string, params: Record<string, unknown> = {}) {
  try {
    localStorage.setItem('kinetic.page', page);
  } catch {
    /* ignore */
  }
  useNav.setState({ page, params });
}
