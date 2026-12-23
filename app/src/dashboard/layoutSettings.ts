// Dashboard settings outside the layout itself: the grid size (cell pitch), the faint grid, Fit to window, the layout
// lock key, and the side panel (open state, tab, width).  layoutStore re-exports everything here.
import { peekAppSetting, setAppSetting, useAppSetting } from '../lib/appSettings';
import { readLS, TOPIC_TREE_OPEN_KEY, UI_SCALE_KEY, writeLS } from '../lib/storage';

// ------------------------------------------------------------------------------------------------ app settings
// Keys shared with the Settings page (read and written with useAppSetting / setAppSetting from lib/appSettings).

/** number: grid pitch in px, one of GRID_SIZES (default 64). */
export const GRID_SIZE_KEY = 'gridSize';
/**
 * boolean: the user's own View > Show grid choice for the faint grid on the canvas, kept for good once made.  Unset
 * (everyone who never chose; the old default true was never written, so a stored value is always a choice) is
 * automatic: the grid shows only while a layout is set up from blank (layoutRev.gridShown, user 2026-12-18).
 * Settings > Appearance > Automatic removes it again.
 */
export const SHOW_GRID_KEY = 'showGrid';
/**
 * boolean: every layout (the default tabs, and layouts from the robot or a file) is drawn at one scale, text included,
 * that fills the dashboard area, centered (user 2026-12-18), and scrolls down where that would make text too small
 * (layoutGeometry.cardScale).  Off: the grid at its own size, which scrolls.  Only the view changes: the saved layout
 * keeps its cells.
 */
export const FIT_TO_WINDOW_KEY = 'fitToWindow';
/** boolean: lock the layout, so widgets cannot be moved or resized (default false). */
export const LAYOUT_LOCKED_KEY = 'layoutLocked';

/** Allowed grid pitches in px (app setting 'gridSize'). */
export const GRID_SIZES = [48, 56, 64, 80, 96, 128] as const;
export type GridSize = (typeof GRID_SIZES)[number];
export const DEFAULT_GRID_SIZE: GridSize = 64;
export const GRID_SIZE_LABELS: Record<GridSize, string> = {
  48: 'Compact',
  56: 'Cozy',
  64: 'Standard',
  80: 'Large',
  96: 'Extra large',
  128: 'Giant',
};

export function normalizeGridSize(v: unknown): GridSize {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return (GRID_SIZES as readonly number[]).includes(n as number) ? (n as GridSize) : DEFAULT_GRID_SIZE;
}

/** Last grid size seen (for code outside React, such as the default layout generator). */
let gridSizeCache: GridSize = normalizeGridSize(peekAppSetting(GRID_SIZE_KEY));
export function getGridSize(): GridSize {
  return gridSizeCache;
}

/** Saves the grid size with the app settings (a value outside GRID_SIZES becomes the default). */
export function setGridSize(px: number) {
  gridSizeCache = normalizeGridSize(px);
  void setAppSetting(GRID_SIZE_KEY, gridSizeCache);
}

/** React hook: the grid pitch in px (cell + gap), one of GRID_SIZES. */
export function useGridSize(): GridSize {
  const [raw] = useAppSetting<number>(GRID_SIZE_KEY, DEFAULT_GRID_SIZE);
  const px = normalizeGridSize(raw);
  gridSizeCache = px;
  return px;
}

/** React hook: [gridSize, setGridSize] for a settings control. */
export function useGridSizeSetting(): [GridSize, (px: number) => void] {
  return [useGridSize(), setGridSize];
}

/**
 * React hook: [choice, setShowGrid] for the faint grid: the user's own choice (true or false), or undefined while there
 * is none (automatic).  Setting undefined removes the stored choice (Settings > Appearance > Automatic).  What is
 * shown: layoutStore.useShowGrid.
 */
export function useShowGridChoice(): [boolean | undefined, (on: boolean | undefined) => void] {
  const [raw, setRaw] = useAppSetting<boolean | undefined>(SHOW_GRID_KEY, undefined);
  return [raw === true || raw === false ? raw : undefined, setRaw];
}

/** React hook: [fitToWindow, setFitToWindow] (see FIT_TO_WINDOW_KEY). */
export function useFitToWindow(): [boolean, (on: boolean) => void] {
  const [raw, setRaw] = useAppSetting<boolean>(FIT_TO_WINDOW_KEY, true);
  return [raw !== false, setRaw];
}

// ------------------------------------------------------------------------------------------------ side panel

/** Id of the tab the dashboard showed last. */
export const ACTIVE_TAB_KEY = 'kinetic.activeTab';
/** '0' when the side panel (Topics and Widgets) is hidden.  The key predates the Widgets tab, hence its name. */
export const SIDE_PANEL_VISIBLE_KEY = 'kinetic.topicTreeVisible';
/** 'topics' or 'widgets': the tab the side panel shows. */
export const SIDE_PANEL_TAB_KEY = 'kinetic.sidePanelTab';
/** Width of the side panel in px (SIDE_PANEL_MIN to SIDE_PANEL_MAX). */
export const SIDE_PANEL_WIDTH_KEY = 'kinetic.sidePanelWidth';
export const SIDE_PANEL_MIN = 260;
export const SIDE_PANEL_MAX = 480;
export const SIDE_PANEL_DEFAULT = 304;

/** A side panel width in whole px between SIDE_PANEL_MIN and SIDE_PANEL_MAX (the default when it is not a number). */
export function clampPanelWidth(w: number): number {
  return Math.round(Math.min(SIDE_PANEL_MAX, Math.max(SIDE_PANEL_MIN, Number.isFinite(w) ? w : SIDE_PANEL_DEFAULT)));
}

/** With Fit to window off, the side panel opens on the first start only in a window at least this wide (CSS px). */
const PANEL_FIRST_RUN_MIN_WIDTH = 1600;

/**
 * Whether the side panel is open when the Dashboard opens.  The user's own choice is kept.  With no choice yet, it
 * starts closed while Fit to window is on, because the panel then lies over the right-hand cards.  With Fit to window
 * off the panel sits beside the grid: it opens in a wide window, and for someone who used an earlier version (who
 * never toggled the panel).  The first answer is saved, so later starts agree.
 */
export function sidePanelStartsOpen(): boolean {
  const stored = readLS(SIDE_PANEL_VISIBLE_KEY);
  if (stored === '0') return false;
  if (stored != null) return true;
  if (peekAppSetting(FIT_TO_WINDOW_KEY) !== false) {
    writeLS(SIDE_PANEL_VISIBLE_KEY, '0');
    return false;
  }
  if (readLS(ACTIVE_TAB_KEY) != null || readLS(TOPIC_TREE_OPEN_KEY) != null) return true;
  let open = true;
  try {
    const zoom = parseFloat(localStorage.getItem(UI_SCALE_KEY) ?? '') || 1;
    open = window.innerWidth / zoom >= PANEL_FIRST_RUN_MIN_WIDTH;
  } catch {
    /* keep it open */
  }
  writeLS(SIDE_PANEL_VISIBLE_KEY, open ? '1' : '0');
  return open;
}

const closeListeners = new Set<() => void>();

/**
 * Closes the side panel because a layout came from the robot or a file (its cards get the whole width).  Saved at
 * once, so a Dashboard that is not open starts with it closed; an open one closes it with its usual slide.  Once, at
 * that moment: the user's own toggle works as before afterwards.
 */
export function closeSidePanelForLoadedLayout() {
  writeLS(SIDE_PANEL_VISIBLE_KEY, '0');
  for (const fn of Array.from(closeListeners)) fn();
}

/** The open Dashboard's side panel listens here (useSidePanelState).  Returns the unsubscribe. */
export function onSidePanelCloseRequest(fn: () => void): () => void {
  closeListeners.add(fn);
  return () => {
    closeListeners.delete(fn);
  };
}

const changeListeners = new Set<() => void>();

/** The side panel opened, started to close, or changed width (useSidePanelState, after the page is drawn). */
export function notifySidePanelChange() {
  for (const fn of Array.from(changeListeners)) fn();
}

/** The Grid listens here to measure how much of it the panel covers while it lies over the grid.  Returns the unsubscribe. */
export function onSidePanelChange(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => {
    changeListeners.delete(fn);
  };
}
