// Dashboard layout state: tabs of widgets, the layout lock, selection, clipboard, undo, and autosave.  Each part has its
// own file; this file re-exports them, so importers use layoutStore.
export * from './layoutGeometry';
export * from './layoutSettings';
export * from './layoutPersistence';
export { CELL, GAP, getVisibleCols, getVisibleSize, LIST_LAYOUT_TYPE, setVisibleSize, useLayout, type LayoutState } from './layoutState';
export { commit, loadOtherVersion, redo, saveNow, switchLayout, undo } from './layoutSaving';
export { newLayout, readNamedLayout, renameFailedText, renameLayout, saveLayoutAs, takenLayoutNames } from './namedLayouts';
export { ensureLayoutLoaded } from './layoutLoading';
export { activeTab, cloneTab, cloneWidget, findWidget, withNewIds } from './layoutParts';
export { ensureUnlocked, setLocked, syncLocked, toggleLocked, useLayoutLocked, useShowGrid } from './layoutLock';
export { addTab, deleteTab, duplicateTab, moveTab, renameTab, replaceLayout, selectTab, setAutoSwitch, setTabMode } from './layoutTabs';
export {
  addWidget, addWidgetAuto, addWidgetsAuto, clearLayout, clearTab, copyWidgets, duplicateWidgets, pasteWidgets, removeWidgets, removeWidgetsAnimated,
  setSelection, setWidgetConfig, toggleSelected, updateWidget,
} from './layoutWidgets';
export {
  applyPositions, moveIntoContainer, moveOutOfContainer, moveWidgetsToTab, nudgeWidget, resizeWidget, type NudgeRefusal, type NudgeResult, type NudgeView,
} from './layoutMoves';
export { exportLayoutJson, exportTabJson, importTabsJson, mergeLayout, type MergeMode } from './layoutTransfer';
