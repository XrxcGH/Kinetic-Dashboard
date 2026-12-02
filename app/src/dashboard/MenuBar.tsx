// Temporary type forward: the menu bar moved to shell/MenuBar.tsx (item 4 S6).  dashMenus.tsx (owned by 4 S7 in the
// next wave) still imports the MenuDef type from here; 4 S7 points that import at ../shell/MenuBar and deletes this file.
export type { MenuDef } from '../shell/MenuBar';
