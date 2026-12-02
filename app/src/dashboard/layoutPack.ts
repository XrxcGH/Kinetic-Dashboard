// The column packer behind the generated default tabs (DEFAULT-TABS-SPEC §3.2).  A tab is data (defaultTabDefs.ts):
// columns of slots, each with a minimum, a preferred, and sometimes a maximum size and a priority.  packTab() fits
// that data to a canvas of W x H cells (64 px units): it drops the least important columns and cards until the
// rest fit, grows the survivors toward their preferred sizes in priority order, and gives what is left to the fill
// column and fill card, so every column fills rows 0 to H with no holes.  Cards that do not fit go below row H
// (`dropped: 'below'`) or are left out (`'omit'`).  Required cards (priority 0) are never dropped and never below.
//
// Pure (no React, no store, no DOM), so tests/layoutPack.test.mjs runs it in node: keep the imports relative, with
// the .ts suffix, and type-only except for layoutGeometry.ts (itself pure).
import { findFreeSpot } from './layoutGeometry.ts';
import type { TabMode, WidgetInstance } from './types.ts';

/**
 * One role bind of a slot, saved in the card's `config.roles` (DEFAULT-TABS-SPEC §2.1).  The same shape as `RoleBind`
 * in dashboard/roleBind.ts (stage A2); this module cannot wait for it, so it declares the data here.  Once roleBind.ts
 * exists, this becomes `import type { RoleBind } from './roleBind.ts'`.
 */
export interface SlotRoleBind {
  /** Config path that receives the result: 'topic', 'binding', 'series.N.topic', or 'items.N.topic'. */
  key: 'topic' | 'binding' | `series.${number}.topic` | `items.${number}.topic`;
  /** BIND_CATALOG entry (§5). */
  bind: 'battery' | 'loopTime' | 'status' | 'heading' | 'speed' | 'gamePiece' | 'vision' | 'tagCount' | 'position' | 'mechanism';
  role?: string;
  group?: string;
  sameGroupAs?: SlotRoleBind['key'];
  from?: 'topic' | 'tunable';
  writable?: boolean;
  optional?: boolean;
}

export interface SlotDef {
  /** Stable id of the card, saved as `config.slot` (for example 'setup.battery'). */
  slot: string;
  type: string;
  title: string;
  config?: Record<string, unknown>;
  roles?: SlotRoleBind[];
  minH: number;
  prefH: number;
  /** 'colW+1': at most one row taller than the column is wide, so a field stays about square. */
  maxH?: number | 'colW+1';
  /** 0 = required: never dropped, never below row H.  Higher numbers give way first. */
  priority: 0 | 1 | 2 | 3;
  /** Takes the rows left over in its column.  At most one fill card per column. */
  fill?: true;
  /** What happens when the column has no room for it: placed under row H, or left out. */
  dropped: 'below' | 'omit';
}

export interface ColumnDef {
  id: string;
  minW: number;
  prefW: number;
  maxW: number;
  priority: 1 | 2 | 3;
  /** Takes the columns left over.  At most one fill column per tab. */
  fill?: true;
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
  /** true when the card sits under row H (the grid scrolls to it). */
  below: boolean;
}

/** The height cap of a card in a column `colW` wide (Infinity when it has none). */
function capOf(s: SlotDef, colW: number): number {
  if (s.maxH === 'colW+1') return colW + 1;
  return s.maxH ?? Infinity;
}

/** Indexes of `items` in priority order (the lower number first), ties in display order. */
function byPriority<T extends { priority: number }>(items: readonly T[]): number[] {
  return items.map((_, i) => i).sort((a, b) => items[a].priority - items[b].priority || a - b);
}

/**
 * The index of the item to drop: the lowest priority (highest number) among those `can` allows, on a tie the last
 * one (rightmost column, bottom-most card).  -1 when none may go.
 */
function dropCandidate<T extends { priority: number }>(items: readonly T[], can: (t: T) => boolean): number {
  let pick = -1;
  for (let i = 0; i < items.length; i++) {
    if (!can(items[i])) continue;
    if (pick < 0 || items[i].priority >= items[pick].priority) pick = i;
  }
  return pick;
}

/**
 * Sizes `parts` along one axis to exactly `total`: every part starts at its minimum, the extra goes in priority order
 * first up to the preferred size, then up to the maximum, and any remainder goes to the fill part (or, without one,
 * to the part with the highest priority).
 */
function spread(parts: readonly { min: number; pref: number; max: number; priority: number; fill?: boolean }[], total: number): number[] {
  const size = parts.map((p) => p.min);
  let extra = total - size.reduce((a, b) => a + b, 0);
  const order = byPriority(parts);
  for (const limit of ['pref', 'max'] as const) {
    for (const i of order) {
      if (extra <= 0) break;
      const room = Math.max(0, Math.min(parts[i][limit], parts[i].max) - size[i]);
      const add = Math.min(room, extra);
      size[i] += add;
      extra -= add;
    }
  }
  if (extra > 0 && parts.length) {
    const fill = parts.findIndex((p) => p.fill);
    size[fill >= 0 ? fill : order[0]] += extra;
  }
  return size;
}

const isRequiredColumn = (c: ColumnDef) => c.slots.some((s) => s.priority === 0);

/**
 * Packs one tab for a canvas of W x H cells.  Cards above row H tile the W x H area exactly; overflow cards follow
 * below it in reading order (column order, then card order).  Throws when the required cards cannot fit, which is a
 * data bug that tests/layoutPack.test.mjs catches for every canvas from 11 x 7 to 20 x 11.
 */
export function packTab(tab: TabDef, W: number, H: number): Packed[] {
  // Overflow candidates, tagged with their place in reading order.
  const overflow: { col: number; idx: number; slot: SlotDef }[] = [];

  // ---- widths
  const alive = tab.columns.map((_, i) => i);
  const sumMinW = () => alive.reduce((a, i) => a + tab.columns[i].minW, 0);
  while (sumMinW() > W) {
    const k = dropCandidate(
      alive.map((i) => tab.columns[i]),
      (c) => !isRequiredColumn(c),
    );
    if (k < 0) throw new Error(`packTab: the required columns of "${tab.name}" need ${sumMinW()} columns; the canvas has ${W}`);
    const ci = alive[k];
    tab.columns[ci].slots.forEach((s, idx) => {
      if (s.dropped === 'below') overflow.push({ col: ci, idx, slot: s });
    });
    alive.splice(k, 1);
  }
  const cols = alive.map((i) => tab.columns[i]);
  const widths = spread(
    cols.map((c) => ({ min: c.minW, pref: c.prefW, max: c.maxW, priority: c.priority, fill: c.fill })),
    W,
  );

  // ---- heights, per column
  const out: Packed[] = [];
  let x = 0;
  cols.forEach((c, k) => {
    const ci = alive[k];
    const colW = widths[k];
    const live = c.slots.map((_, i) => i);
    const sumMinH = () => live.reduce((a, i) => a + c.slots[i].minH, 0);
    while (sumMinH() > H) {
      const j = dropCandidate(
        live.map((i) => c.slots[i]),
        (s) => s.priority !== 0,
      );
      if (j < 0) throw new Error(`packTab: the required cards of "${tab.name}" column "${c.id}" need ${sumMinH()} rows; the canvas has ${H}`);
      const si = live[j];
      if (c.slots[si].dropped === 'below') overflow.push({ col: ci, idx: si, slot: c.slots[si] });
      live.splice(j, 1);
    }
    const slots = live.map((i) => c.slots[i]);
    const heights = spread(
      slots.map((s) => {
        // Heights grow only up to the preferred size (capped by maxH); the rest goes to the fill card.
        const pref = Math.max(s.minH, Math.min(s.prefH, capOf(s, colW)));
        return { min: s.minH, pref, max: pref, priority: s.priority, fill: s.fill };
      }),
      H,
    );
    let y = 0;
    slots.forEach((s, j) => {
      out.push(packed(s, x, y, colW, heights[j], false));
      y += heights[j];
    });
    x += colW;
  });

  // ---- overflow: below row H, in reading order, each at the first free spot
  overflow.sort((a, b) => a.col - b.col || a.idx - b.idx);
  const placed: WidgetInstance[] = out.map((p) => ({ id: p.slot, type: p.type, title: p.title, x: p.x, y: p.y, w: p.w, h: p.h, config: {} }));
  for (const { col, slot } of overflow) {
    const k = alive.indexOf(col);
    const w = Math.min(W, k >= 0 ? widths[k] : tab.columns[col].prefW);
    const h = Math.max(slot.minH, Math.min(slot.prefH, capOf(slot, w)));
    const spot = findFreeSpot(placed, w, h, W);
    placed.push({ id: slot.slot, type: slot.type, title: slot.title, x: spot.x, y: spot.y, w, h, config: {} });
    out.push(packed(slot, spot.x, spot.y, w, h, true));
  }
  return out;
}

function packed(s: SlotDef, x: number, y: number, w: number, h: number, below: boolean): Packed {
  const p: Packed = { slot: s.slot, type: s.type, title: s.title, x, y, w, h, below };
  // Copies, so a caller that edits a card's config never changes the tab data.
  if (s.config) p.config = structuredClone(s.config);
  if (s.roles) p.roles = structuredClone(s.roles);
  return p;
}
