// Dashboard settings outside the layout itself: the grid size (cell pitch), the faint grid, the layout lock key, and
// the side panel (open state, tab, width).  layoutStore re-exports everything here.
import { peekAppSetting, setAppSetting, useAppSetting } from '../lib/appSettings';
import { readLS, TOPIC_TREE_OPEN_KEY, UI_SCALE_KEY, writeLS } from '../lib/storage';

// ------------------------------------------------------------------------------------------------ app settings
// Keys shared with the Settings page (read and written with useAppSetting / setAppSetting from lib/appSettings).

/** number: grid pitch in px, one of GRID_SIZES (default 64). */
export const GRID_SIZE_KEY = 'gridSize';
/** boolean: draw the faint grid on the canvas (default true). */
export const SHOW_GRID_KEY = 'showGrid';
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

/** React hook: [showGrid, setShowGrid] (the faint grid on the dashboard canvas). */
export function useShowGrid(): [boolean, (on: boolean) => void] {
  const [raw, setRaw] = useAppSetting<boolean>(SHOW_GRID_KEY, true);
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

/** On the first start the side panel opens only in a window at least this wide (CSS px), so the grid has room. */
const PANEL_FIRST_RUN_MIN_WIDTH = 1600;

/**
 * Whether the side panel is open when the Dashboard opens.  The user's own choice is kept.  On the very first start
 * the panel opens only in a wide window, so the default layout (which is drawn for the grid beside the panel) fits
 * without sideways scrolling; the answer is saved, so the page and the default layout generator agree.  Someone who
 * used an earlier version (who never toggled the panel) keeps the old default: open.
 */
export function sidePanelStartsOpen(): boolean {
  const stored = readLS(SIDE_PANEL_VISIBLE_KEY);
  if (stored === '0') return false;
  if (stored != null) return true;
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
