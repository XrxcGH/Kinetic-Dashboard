// The Dashboard layout's state (tabs, selection, clipboard, undo, and saving) and the size of the visible grid.
import { create } from 'zustand';
import type { DashboardLayout, WidgetInstance } from './types';
import { peekAppSetting } from '../lib/appSettings';
import { readLS } from '../lib/storage';
import { ACTIVE_TAB_KEY, LAYOUT_LOCKED_KEY } from './layoutSettings';
import { DEFAULT_LAYOUT_NAME } from './layoutRev';

/** Default grid pitch in px (cell + gap).  The live value is a setting: see useGridSize(). */
export const CELL = 64;
/** Gap between widgets in px. */
export const GAP = 10;
export const LIST_LAYOUT_TYPE = 'list-layout';

export const LS_CURRENT = 'kinetic.layoutName';
export const LS_AUTOSWITCH = 'kinetic.autoSwitch';
export const UNDO_LIMIT = 60;

/** Columns and rows currently visible in the grid (set by the Grid; used to place new widgets). */
let visibleCols = 14;
let visibleRows = 9;
let visibleMeasured = false;
export function getVisibleCols() {
  return visibleCols;
}
/** Called by the Grid whenever its viewport changes. */
export function setVisibleSize(cols: number, rows: number) {
  visibleCols = Math.max(4, cols);
  visibleRows = Math.max(2, rows);
  visibleMeasured = true;
}
/** The grid viewport in cells; `measured` is false until a Grid has been on screen. */
export function getVisibleSize(): { cols: number; rows: number; measured: boolean } {
  return { cols: visibleCols, rows: visibleRows, measured: visibleMeasured };
}

export interface LayoutState {
  layout: DashboardLayout;
  /** Name of the layout file being edited (DEFAULT_LAYOUT_NAME unless the user loaded another one). */
  name: string;
  loaded: boolean;
  activeTabId: string;
  /** true = widgets cannot be moved, resized, selected, or removed with Delete (they stay interactive).  Persisted. */
  locked: boolean;
  /** Selected widget ids (click a title bar; Shift+click adds). */
  selection: string[];
  clipboard: WidgetInstance[] | null;
  undoStack: DashboardLayout[];
  redoStack: DashboardLayout[];
  dirty: boolean;
  /** The last save failed: the layout stays dirty until a later one works. */
  saveFailed: boolean;
  /** With saveFailed: Kinetic could not keep a copy of the changes either, so closing it loses them. */
  notKept: boolean;
  /** With saveFailed, in a browser: another window changed the layout, so saving this one would undo its changes. */
  changedElsewhere: boolean;
  lastSavedAt: number | null;
  autoSwitch: boolean;
  /** Set when the user picks a tab by hand while an OpMode runs: auto-switching waits for the next OpMode change. */
  autoSwitchPausedKey: string | null;
  /** Ids of widgets added in the last second (pop-in animation). */
  fresh: string[];
  /** Ids of widgets that are fading out before removeWidgets() takes them away. */
  removing: string[];
}

// The layout is unlocked unless the user locked it (app setting 'layoutLocked').  The old "edit mode" was never saved
// (it was off after every start), so there is no earlier choice to carry over: everyone starts unlocked.
const initialLocked = peekAppSetting(LAYOUT_LOCKED_KEY) === true;

export const useLayout = create<LayoutState>(() => ({
  layout: { version: 1, tabs: [] },
  name: readLS(LS_CURRENT) || DEFAULT_LAYOUT_NAME,
  loaded: false,
  activeTabId: readLS(ACTIVE_TAB_KEY) || '',
  locked: initialLocked,
  selection: [],
  clipboard: null,
  undoStack: [],
  redoStack: [],
  dirty: false,
  saveFailed: false,
  notKept: false,
  changedElsewhere: false,
  lastSavedAt: null,
  autoSwitch: readLS(LS_AUTOSWITCH) !== '0',
  autoSwitchPausedKey: null,
  fresh: [],
  removing: [],
}));

export const get = useLayout.getState;
export const set = useLayout.setState;
