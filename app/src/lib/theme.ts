// Light / dark theme ("ink" = dark, default; "paper" = light).  Colors are CSS variables in styles/theme.css;
// canvas-drawn widgets (graphs, field) read them with cssVar() so they follow the theme too.
import { create } from 'zustand';

export type ThemeName = 'dark' | 'light';

function initial(): ThemeName {
  try {
    const t = localStorage.getItem('kinetic.theme');
    if (t === 'light' || t === 'dark') return t;
  } catch {
    /* ignore */
  }
  return 'dark';
}

export const useTheme = create<{ theme: ThemeName; setTheme(t: ThemeName): void; toggle(): void }>((set, get) => ({
  theme: initial(),
  setTheme(t) {
    try {
      localStorage.setItem('kinetic.theme', t);
    } catch {
      /* ignore */
    }
    set({ theme: t });
  },
  toggle() {
    get().setTheme(get().theme === 'dark' ? 'light' : 'dark');
  },
}));

export function applyTheme(t: ThemeName) {
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
}
applyTheme(initial());

/** Reads a CSS variable from :root, e.g. cssVar('--accent').  Call it when drawing (themes can change). */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Series colors for graphs (theme-independent hues that read on both paper and ink). */
export const SERIES_COLORS = ['#a78bfa', '#38bdf8', '#f59e0b', '#34d399', '#f472b6', '#facc15', '#fb7185', '#2dd4bf'];
