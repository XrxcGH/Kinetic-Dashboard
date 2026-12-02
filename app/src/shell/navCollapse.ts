// The side menu's collapsed state, shared by the nav-foot toggle (App.tsx) and View > Collapse the side menu (the title
// bar), and remembered on this computer (localStorage NAV_COLLAPSED_KEY; the default layout generator reads it too).
// Below NARROW_BELOW CSS px the menu is a rail no matter what (App.tsx keeps that logic; useNarrowWindow is here so the
// title bar can disable the View item there).
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { NAV_COLLAPSED_KEY, readLS, writeLS } from '../lib/storage';
import { useUiScale } from '../lib/uiScale';

/** Below this width (CSS px, after the UI scale) the menu becomes a rail; theme.css uses the same 1200 px. */
export const NARROW_BELOW = 1200;

const useCollapsed = create<{ collapsed: boolean }>(() => ({ collapsed: readLS(NAV_COLLAPSED_KEY) === '1' }));

export function setNavCollapsed(on: boolean): void {
  writeLS(NAV_COLLAPSED_KEY, on ? '1' : '0');
  useCollapsed.setState({ collapsed: on });
}

export function toggleNavCollapsed(): void {
  setNavCollapsed(!useCollapsed.getState().collapsed);
}

/** The collapsed preference and its setters (one value for the nav-foot toggle and the View menu). */
export function useNavCollapse(): { collapsed: boolean; setCollapsed(on: boolean): void; toggle(): void } {
  const collapsed = useCollapsed((s) => s.collapsed);
  return { collapsed, setCollapsed: setNavCollapsed, toggle: toggleNavCollapsed };
}

/**
 * True when the window is narrower than NARROW_BELOW CSS px.  In the desktop app the UI scale is page zoom, so
 * innerWidth is already in CSS px; in a plain browser it is CSS zoom on <html>, which innerWidth ignores, so it is
 * divided out here (cssZoom is 1 in the desktop app).
 */
export function useNarrowWindow(): boolean {
  const cssZoom = useUiScale((s) => s.cssZoom);
  const measure = () => window.innerWidth / (cssZoom || 1) < NARROW_BELOW;
  const [narrow, setNarrow] = useState(measure);
  useEffect(() => {
    const on = () => setNarrow(measure());
    on();
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, [cssZoom]);
  return narrow;
}
