// Excerpt of app/src/dashboard/dashMenus.tsx on main eb87cf9 (lines 1-12 and 50-80, closed so it parses).
// The Dashboard page's items in the title bar menus (TITLEBAR-SPEC section 4.3): File (the layout), Edit, View, and
// Help.  The page registers them with useTitleBarContribution; each menu builds its items when it opens, from the
// page's state on its latest render.  The title bar puts them first, under their heading, above the app-wide items.
import type { DashboardTab } from './types';
import { GRID_SIZES, GRID_SIZE_LABELS, copyWidgets, redo, saveNow, setAutoSwitch, setSelection, undo, type GridSize } from './layoutStore';
import { exportLayoutFile, openLayoutFile, saveLayoutToRobot } from './layoutFiles';
import { DashIcon } from './icons';
import type { MenuDef } from '../shell/MenuBar';
import type { MenuId, PageContribution } from '../shell/titlebar/titlebarStore';
import type { SidePanelTab } from './SidePanel';
import { promptNewTab } from './TabBar';
import { openDoc } from '../lib/nav';
export function buildDashMenus(c: DashMenuContext): (MenuDef & { id: MenuId })[] {
  const { tab, selection } = c;
  return [
    {
      id: 'file',
      label: 'File',
      items: () => [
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
          desc: 'Your tabs stay; switch back in Settings → Layouts',
          onSelect: () => void c.openDefaultsAsNew(),
        },
        { label: 'Reset to the default layout…', icon: <DashIcon name="reset" />, danger: true, onSelect: () => void c.resetDefault() },
      ],
    },
  ];
}
