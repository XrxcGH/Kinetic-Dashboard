// The shape of the generated default tabs (default tabs 2, user 2026-12-18): every tab is a fixed arrangement on one
// 24 x 13 grid of 64 px cells, designed for the dashboard area of a 1920 x 1080 window.  Fit to window scales the
// whole grid to any window (layoutGeometry.fitScale), so the tabs are never packed or redrawn for a window size.  A
// tab is data (defaultTabDefs.ts): columns of slots, each slot a card at a fixed cell rectangle.  placeTab() turns a
// tab into its cards; gridHoles() checks that cards tile a grid exactly.
//
// Pure (no React, no store, no DOM), so tests/layoutPack.test.mjs runs it in node: keep the imports relative, with
// the .ts suffix, and type-only.
import type { RoleBind } from './roleBind.ts';
import type { TabMode } from './types.ts';

/**
 * One role bind of a slot, saved in the card's `config.roles` (DEFAULT-TABS-SPEC §2.1): RoleBind from
 * dashboard/roleBind.ts, under the name defaultTabDefs.ts uses.
 */
export type SlotRoleBind = RoleBind;

export interface SlotDef {
  /** Stable id of the card, saved as `config.slot` (for example 'setup.battery'). */
  slot: string;
  type: string;
  title: string;
  config?: Record<string, unknown>;
  roles?: SlotRoleBind[];
  /** The card's cell rectangle on the design grid (64 px units). */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A group of cards that read together (Robot, Run, Sensors, and so on); the cards are listed in reading order. */
export interface ColumnDef {
  id: string;
  slots: SlotDef[];
}

export interface TabDef {
  name: string;
  mode: TabMode;
  columns: ColumnDef[];
}

export interface Packed {
  slot: string;
  type: string;
  title: string;
  config?: Record<string, unknown>;
  roles?: SlotRoleBind[];
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The cards of a tab in column and reading order, each with copies of its config and binds. */
export function placeTab(tab: TabDef): Packed[] {
  return tab.columns.flatMap((c) =>
    c.slots.map((s) => {
      const p: Packed = { slot: s.slot, type: s.type, title: s.title, x: s.x, y: s.y, w: s.w, h: s.h };
      // Copies, so a caller that edits a card's config never changes the tab data.
      if (s.config) p.config = structuredClone(s.config);
      if (s.roles) p.roles = structuredClone(s.roles);
      return p;
    }),
  );
}

/**
 * What keeps `cards` from tiling a `cols` x `rows` grid exactly: cells outside the grid, cells two cards share, and
 * cells no card covers, as words for a test message.  An empty list means the cards tile the grid.
 */
export function gridHoles(cards: readonly { x: number; y: number; w: number; h: number }[], cols: number, rows: number): string[] {
  const out: string[] = [];
  const seen = new Map<string, number>();
  cards.forEach((c, i) => {
    for (let y = c.y; y < c.y + c.h; y++) {
      for (let x = c.x; x < c.x + c.w; x++) {
        if (x < 0 || y < 0 || x >= cols || y >= rows) out.push(`card ${i} covers ${x},${y} outside the grid`);
        const k = `${x},${y}`;
        if (seen.has(k)) out.push(`cards ${seen.get(k)} and ${i} share ${k}`);
        else seen.set(k, i);
      }
    }
  });
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!seen.has(`${x},${y}`)) out.push(`no card covers ${x},${y}`);
  return out;
}
