// The Dashboard page's items in the title bar menus: File (the layout), Edit, View, and
// Help.  The page registers them with useTitleBarContribution; each menu builds its items when it opens, from the
// page's state on its latest render.  The title bar puts them first, under their heading, above the app-wide items.
import type { DashboardTab } from './types';
import { GRID_SIZES, GRID_SIZE_LABELS, copyWidgets, redo, saveNow, setAutoSwitch, setSelection, undo, type GridSize } from './layoutStore';
import { exportLayoutFile, openLayoutFile, promptNewLayout, saveLayoutToRobot } from './layoutFiles';
import { offerCardsForRobot } from './widgetFactory';
import { DashIcon } from './icons';
import type { MenuDef } from '../shell/MenuBar';
import type { MenuId, PageContribution } from '../shell/titlebar/titlebarStore';
import type { SidePanelTab } from './SidePanel';
import { promptNewTab } from './TabBar';
import { openDoc } from '../lib/nav';
import { redoKeys } from '../lib/platform';

/** What the menus show and call (the page's state and actions). */
export interface DashMenuContext {
  layoutName: string;
  /** Unsaved changes are being written (the File heading says "Saving…"). */
  dirty: boolean;
  saveFailed: boolean;
  /** The tab on screen. */
  tab: DashboardTab | undefined;
  /** Widgets in the whole layout (Clear layout… is disabled at 0). */
  layoutWidgets: number;
  selection: string[];
  canUndo: boolean;
  canRedo: boolean;
  hasClipboard: boolean;
  locked: boolean;
  panelShown: boolean;
  panelTab: SidePanelTab;
  showGrid: boolean;
  gridSize: GridSize;
  /** The Fit to window app setting (layoutSettings FIT_TO_WINDOW_KEY). */
  fitToWindow: boolean;
  autoSwitch: boolean;
  togglePanelTab(t: SidePanelTab): void;
  setShowGrid(on: boolean): void;
  setGridSize(px: number): void;
  setFitToWindow(on: boolean): void;
  paste(): void;
  toggleLock(): void;
  importTabs(): Promise<void>;
  resetDefault(): Promise<void>;
  /** Stores the default tabs as a new named layout and opens it (the current layout is not changed). */
  openDefaultsAsNew(): Promise<void>;
  clearCurrentTab(): Promise<void>;
  clearWholeLayout(): Promise<void>;
  openLoadRobot(): void;
  openShortcuts(): void;
  showGettingStartedTip(): void;
}

/** The Dashboard's menus, by title bar menu id.  Manage layouts… is the app-wide File item, so it is not repeated. */
export function buildDashMenus(c: DashMenuContext): (MenuDef & { id: MenuId })[] {
  const { tab, selection } = c;
  return [
    {
      id: 'file',
      label: 'File',
      items: () => [
        { label: 'New layout…', icon: <DashIcon name="plus" />, shortcut: 'Ctrl+N', desc: 'One empty tab; this layout stays saved', onSelect: () => void promptNewLayout() },
        { label: 'Open from a file…', icon: <DashIcon name="folder" />, shortcut: 'Ctrl+O', desc: 'A layout JSON file on this laptop', onSelect: () => void openLayoutFile() },
        { label: 'Save now', icon: <DashIcon name="save" />, shortcut: 'Ctrl+S', desc: 'Layouts also save by themselves', onSelect: () => void saveNow(false) },
        { label: 'Save a copy as a file…', icon: <DashIcon name="export" />, shortcut: 'Ctrl+Shift+S', onSelect: () => void exportLayoutFile() },
        { kind: 'sep' },
        {
          label: 'Download from robot…',
          icon: <DashIcon name="fromRobot" />,
          shortcut: 'Ctrl+D',
          desc: 'Overwrite matching tabs, merge, or full reload',
          onSelect: c.openLoadRobot,
        },
        { label: 'Upload to robot', icon: <DashIcon name="toRobot" />, desc: 'Other laptops can then download it', onSelect: () => void saveLayoutToRobot() },
        { kind: 'sep' },
        { label: 'Import tabs from a file…', icon: <DashIcon name="import" />, onSelect: () => void c.importTabs() },
        { kind: 'sep' },
        {
          label: 'Open the default tabs as a new layout',
          icon: <DashIcon name="layout" />,
          desc: 'Your tabs stay; switch back in Settings > Layouts',
          onSelect: () => void c.openDefaultsAsNew(),
        },
        { label: 'Reset to the default layout…', icon: <DashIcon name="reset" />, danger: true, onSelect: () => void c.resetDefault() },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: () => [
        { label: 'Undo', icon: <DashIcon name="undo" />, shortcut: 'Ctrl+Z', disabled: !c.canUndo, onSelect: undo },
        { label: 'Redo', icon: <DashIcon name="redo" />, shortcut: redoKeys(), disabled: !c.canRedo, onSelect: redo },
        { kind: 'sep' },
        {
          label: 'Copy selected cards',
          icon: <DashIcon name="copy" />,
          shortcut: 'Ctrl+C',
          disabled: !selection.length,
          onSelect: () => tab && copyWidgets(tab.id, selection),
        },
        // While locked (run mode) the entries that change the arrangement are disabled, like the locked tab strip and cards.
        { label: 'Paste cards', icon: <DashIcon name="duplicate" />, shortcut: 'Ctrl+V', disabled: c.locked || !c.hasClipboard, onSelect: c.paste },
        {
          label: 'Select all cards',
          icon: <DashIcon name="selectAll" />,
          shortcut: 'Ctrl+A',
          disabled: c.locked || !tab?.widgets.length,
          onSelect: () => tab && setSelection(tab.widgets.map((w) => w.id)),
        },
        { kind: 'sep' },
        {
          // The padlock's shape (closed or open) and the check mark both show the state.
          label: 'Lock layout',
          text: 'Lock layout',
          icon: <DashIcon name={c.locked ? 'lock' : 'unlock'} />,
          checked: c.locked,
          shortcut: 'L',
          desc: c.locked ? 'Locked: no moving or resizing; cards keep working' : 'No moving or resizing; cards keep working',
          onSelect: c.toggleLock,
        },
        { kind: 'sep' },
        // The "Cards for this robot" note on demand (it stays away from a layout from the robot or a file until it is edited).
        { label: 'Cards for this robot…', icon: <DashIcon name="fromRobot" />, desc: 'Add cards for data your tabs do not show yet', disabled: c.locked, onSelect: offerCardsForRobot },
        { label: 'New tab…', icon: <DashIcon name="plus" />, disabled: c.locked, onSelect: () => void promptNewTab() },
        { label: 'Clear this tab…', icon: <DashIcon name="trash" />, danger: true, disabled: c.locked || !tab?.widgets.length, onSelect: () => void c.clearCurrentTab() },
        { label: 'Clear layout…', icon: <DashIcon name="trash" />, danger: true, disabled: c.locked || c.layoutWidgets === 0, onSelect: () => void c.clearWholeLayout() },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: () => [
        { kind: 'title', label: 'Side panel' },
        { label: 'Topics', text: 'Topics', shortcut: 'T', checked: c.panelShown && c.panelTab === 'topics', onSelect: () => c.togglePanelTab('topics') },
        { label: 'Cards', text: 'Cards', shortcut: 'A', checked: c.panelShown && c.panelTab === 'widgets', onSelect: () => c.togglePanelTab('widgets') },
        { kind: 'sep' },
        { label: 'Show grid', text: 'Show grid', checked: c.showGrid, onSelect: () => c.setShowGrid(!c.showGrid) },
        {
          label: 'Fit to window',
          text: 'Fit to window',
          desc: 'Scales to the window, up to 1.35 times; a small window scrolls',
          checked: c.fitToWindow,
          onSelect: () => c.setFitToWindow(!c.fitToWindow),
        },
        { kind: 'title', label: 'Grid size' },
        ...GRID_SIZES.map((px) => ({
          label: `${GRID_SIZE_LABELS[px]} · ${px} px`,
          text: GRID_SIZE_LABELS[px],
          checked: c.gridSize === px,
          onSelect: () => c.setGridSize(px),
        })),
        { kind: 'sep' },
        {
          label: 'Auto tabs',
          text: 'Auto tabs',
          desc: 'Tabs follow the robot: Setup, Autonomous, TeleOp, or Testing opens with the OpMode',
          checked: c.autoSwitch,
          onSelect: () => setAutoSwitch(!c.autoSwitch),
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      // About Kinetic is the app-wide Help item (it opens Settings > About), so the Dashboard has none of its own.
      items: () => [
        { label: 'Dashboard shortcuts', icon: <DashIcon name="keyboard" />, shortcut: '?', onSelect: c.openShortcuts },
        { label: 'Dashboard guide', icon: <DashIcon name="book" />, desc: 'Tabs, cards, layouts, and the robot', onSelect: () => void openDoc('dashboard.md') },
        { label: 'Card reference', icon: <DashIcon name="widgets" />, desc: 'What every card shows and needs', onSelect: () => void openDoc('widgets.md') },
        { label: 'Show the getting-started tip', icon: <DashIcon name="help" />, desc: 'Move, resize, and bind a card', onSelect: c.showGettingStartedTip },
      ],
    },
  ];
}

/** The save state in the tab strip, the File menu, and the screen reader line. */
export const saveStateText = (dirty: boolean, failed: boolean) => (!dirty ? 'Saved' : failed ? 'Not saved' : 'Saving…');

/** The tooltip of the save state.  `gone`: another window renamed or deleted the layout. */
export function saveStateTip(s: { dirty: boolean; saveFailed: boolean; notKept: boolean; changedElsewhere: boolean; gone: boolean }): string {
  if (!s.dirty) return 'Every change is saved on this laptop';
  if (!s.saveFailed) return 'Saving your changes';
  if (s.changedElsewhere)
    return `Another window ${s.gone ? 'renamed or deleted' : 'changed'} this layout, so your changes here are not saved. To keep them, save them under another name in Settings > Layouts. Reloading the page ${s.gone ? 'loses them' : 'shows the other version and loses yours'}.`;
  return `Kinetic could not save your changes. ${s.notKept ? 'It tries again, but closing it before that works loses them.' : 'It keeps them on this laptop and tries again.'}`;
}

/** The title line above the Dashboard's items in each menu: the layout and its save state in File, else "Dashboard". */
export function dashMenuHeadings(layoutName: string, dirty: boolean, failed: boolean): Partial<Record<MenuId, string>> {
  return {
    file: `Layout "${layoutName}" · ${saveStateText(dirty, failed)}`,
    edit: 'Dashboard',
    view: 'Dashboard',
    help: 'Dashboard',
  };
}

/** The menus part of the page's title bar contribution. */
export function dashMenuContribution(c: DashMenuContext): Pick<PageContribution, 'menus' | 'heading'> {
  const menus: NonNullable<PageContribution['menus']> = {};
  for (const m of buildDashMenus(c)) menus[m.id] = m.items;
  return { menus, heading: dashMenuHeadings(c.layoutName, c.dirty, c.saveFailed) };
}
