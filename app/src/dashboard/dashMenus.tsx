// The Dashboard page's menu bar menus: Layout, Edit, View, and Help.  Built on every render of the page from its
// current state (each menu builds its items when it opens).
import type { DashboardTab } from './types';
import { GRID_SIZES, GRID_SIZE_LABELS, copyWidgets, redo, saveNow, setAutoSwitch, setSelection, undo, type GridSize } from './layoutStore';
import { exportLayoutFile, openLayoutFile, saveLayoutToRobot } from './layoutFiles';
import { DashIcon } from './icons';
import type { MenuDef } from './MenuBar';
import type { SidePanelTab } from './SidePanel';
import { promptNewTab } from './TabBar';
import { navigate, openDoc } from '../lib/nav';

/** What the menus show and call (the page's state and actions). */
export interface DashMenuContext {
  layoutName: string;
  /** The tab on screen. */
  tab: DashboardTab | undefined;
  selection: string[];
  canUndo: boolean;
  canRedo: boolean;
  hasClipboard: boolean;
  locked: boolean;
  panelShown: boolean;
  panelTab: SidePanelTab;
  showGrid: boolean;
  gridSize: GridSize;
  autoSwitch: boolean;
  togglePanelTab(t: SidePanelTab): void;
  setShowGrid(on: boolean): void;
  setGridSize(px: number): void;
  paste(): void;
  toggleLock(): void;
  importTabs(): Promise<void>;
  resetDefault(): Promise<void>;
  clearCurrentTab(): Promise<void>;
  openLoadRobot(): void;
  openShortcuts(): void;
  openAbout(): void;
  showGettingStartedTip(): void;
}

export function buildDashMenus(c: DashMenuContext): MenuDef[] {
  const { tab, selection } = c;
  return [
    {
      id: 'layout',
      label: 'Layout',
      items: () => [
        { kind: 'title', label: `Layout "${c.layoutName}"` },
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
        { label: 'Manage layouts…', icon: <DashIcon name="list" />, desc: 'Named layouts, in Settings', onSelect: () => navigate('settings', { section: 'layouts', tab: 'layouts' }) },
        { kind: 'sep' },
        { label: 'Reset to the default layout…', icon: <DashIcon name="reset" />, danger: true, onSelect: () => void c.resetDefault() },
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: () => [
        { label: 'Undo', icon: <DashIcon name="undo" />, shortcut: 'Ctrl+Z', disabled: !c.canUndo, onSelect: undo },
        { label: 'Redo', icon: <DashIcon name="redo" />, shortcut: 'Ctrl+Y', disabled: !c.canRedo, onSelect: redo },
        { kind: 'sep' },
        {
          label: 'Copy selected widgets',
          icon: <DashIcon name="copy" />,
          shortcut: 'Ctrl+C',
          disabled: !selection.length,
          onSelect: () => tab && copyWidgets(tab.id, selection),
        },
        { label: 'Paste widgets', icon: <DashIcon name="duplicate" />, shortcut: 'Ctrl+V', disabled: !c.hasClipboard, onSelect: c.paste },
        {
          label: 'Select all widgets',
          icon: <DashIcon name="selectAll" />,
          shortcut: 'Ctrl+A',
          disabled: c.locked || !tab?.widgets.length,
          onSelect: () => tab && setSelection(tab.widgets.map((w) => w.id)),
        },
        { kind: 'sep' },
        { label: 'Lock layout', text: 'Lock layout', shortcut: 'L', desc: 'No moving or resizing; widgets keep working', checked: c.locked, onSelect: c.toggleLock },
        { kind: 'sep' },
        { label: 'New tab…', icon: <DashIcon name="plus" />, onSelect: () => void promptNewTab() },
        { label: 'Clear this tab…', icon: <DashIcon name="trash" />, danger: true, disabled: !tab?.widgets.length, onSelect: () => void c.clearCurrentTab() },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: () => [
        { kind: 'title', label: 'Side panel' },
        { label: 'Topics', text: 'Topics', shortcut: 'T', checked: c.panelShown && c.panelTab === 'topics', onSelect: () => c.togglePanelTab('topics') },
        { label: 'Widgets', text: 'Widgets', shortcut: 'A', checked: c.panelShown && c.panelTab === 'widgets', onSelect: () => c.togglePanelTab('widgets') },
        { kind: 'sep' },
        { label: 'Show grid', text: 'Show grid', checked: c.showGrid, onSelect: () => c.setShowGrid(!c.showGrid) },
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
      items: () => [
        { label: 'Keyboard shortcuts', icon: <DashIcon name="keyboard" />, shortcut: '?', onSelect: c.openShortcuts },
        { label: 'Dashboard guide', icon: <DashIcon name="book" />, desc: 'Tabs, cards, layouts, and the robot', onSelect: () => void openDoc('dashboard.md') },
        { label: 'Widget reference', icon: <DashIcon name="widgets" />, desc: 'What every widget shows and needs', onSelect: () => void openDoc('widgets.md') },
        { label: 'Show the getting-started tip', icon: <DashIcon name="help" />, desc: 'Move, resize, and bind a widget', onSelect: c.showGettingStartedTip },
        { kind: 'sep' },
        { label: 'About Kinetic', icon: <DashIcon name="info" />, onSelect: c.openAbout },
      ],
    },
  ];
}
