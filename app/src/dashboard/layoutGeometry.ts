// Grid geometry of a dashboard layout: overlap tests, free spots, fitting widgets to their minimum sizes, and widget
// counts.
// Pure (no React, no store, no DOM), so tests/layoutGeometry.test.mjs runs it in node: keep the imports relative with
// the .ts suffix and type-only.
import type { DashboardLayout, WidgetInstance } from './types.ts';

export type Box = { x: number; y: number; w: number; h: number };

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function isFree(widgets: WidgetInstance[], r: Box, ignoreId?: string) {
  if (r.x < 0 || r.y < 0) return false;
  return !widgets.some((w) => w.id !== ignoreId && overlaps(w, r));
}

/** First free spot (row by row) for a w x h widget within `cols` columns. */
export function findFreeSpot(widgets: WidgetInstance[], w: number, h: number, cols: number): { x: number; y: number } {
  const width = Math.max(cols, w);
  for (let y = 0; y < 500; y++) {
    for (let x = 0; x + w <= width; x++) {
      if (isFree(widgets, { x, y, w, h })) return { x, y };
    }
  }
  return { x: 0, y: widgets.reduce((m, o) => Math.max(m, o.y + o.h), 0) };
}

// ------------------------------------------------------------------------------------------------ minimum sizes

type MinSizeOf = (type: string) => { w: number; h: number } | undefined;
let minSizeOf: MinSizeOf = () => undefined;

/**
 * Registered by widgetFactory, which knows the widget definitions (this file does not import them).  The resolver
 * answers in cells of the current grid size, also for the list layout type.
 */
export function setMinSizeResolver(fn: MinSizeOf) {
  minSizeOf = fn;
}

/** The smallest size (cells of the current grid) a widget of this type should have; 1 x 1 when it has none. */
export function minCellsOf(type: string): { w: number; h: number } {
  return minSizeOf(type) ?? { w: 1, h: 1 };
}

/**
 * After `mover` took new cells, pushes every widget it now overlaps out of the way (down, or right when `axis` is
 * 'x'), and so on for anything those widgets then overlap.  Only widgets that are actually in the way move, so the
 * rest of the arrangement stays as it was.  `moved` collects the ids of the widgets that moved.
 */
function pushAway(all: WidgetInstance[], mover: WidgetInstance, axis: 'x' | 'y', moved: Set<string>) {
  const queue: WidgetInstance[] = [mover];
  let guard = 0;
  while (queue.length && guard++ < 5000) {
    const a = queue.shift()!;
    for (const o of all) {
      if (o === a || !overlaps(a, o)) continue;
      if (axis === 'y') o.y = a.y + a.h;
      else o.x = a.x + a.w;
      moved.add(o.id);
      queue.push(o);
    }
  }
}

/**
 * Makes every widget at least as large as its definition's minimum size, without overlaps.  Layouts saved before
 * cards had a title bar and padding contain 1-row widgets that would have no usable body now.  A widget grows into
 * free cells below (or above) it, and right (or left) of it, when it can; otherwise it grows in place and only the
 * widgets in the way move down (or right), which keeps the rest of the arrangement.  A list layout whose children
 * grew gets taller by the same amount, so it does not start to scroll.  The input is not changed.
 */
export function fitToMinSizes(widgets: WidgetInstance[]): { widgets: WidgetInstance[]; grown: number; moved: number } {
  let grown = 0;
  const extraH = new Map<string, number>();
  const out = widgets.map((w) => {
    if (!w.children?.length) return { ...w };
    // Inside a list layout only the height of a child counts.
    let extra = 0;
    const children = w.children.map((c) => {
      const min = minSizeOf(c.type);
      if (!min || c.h >= min.h) return c;
      grown++;
      extra += min.h - c.h;
      return { ...c, h: min.h };
    });
    if (extra) extraH.set(w.id, extra);
    return { ...w, children };
  });
  const moved = new Set<string>();
  const order = out.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  for (const w of order) {
    const min = minSizeOf(w.type) ?? { w: 1, h: 1 };
    const wantH = Math.max(min.h, w.h + (extraH.get(w.id) ?? 0));
    const dw = min.w - w.w;
    const dh = wantH - w.h;
    if (dw <= 0 && dh <= 0) continue;
    if (!extraH.has(w.id)) grown++;
    if (dh > 0) {
      const below: Box = { x: w.x, y: w.y + w.h, w: w.w, h: dh };
      const above: Box = { x: w.x, y: w.y - dh, w: w.w, h: dh };
      if (!isFree(out, below, w.id) && isFree(out, above, w.id)) w.y -= dh;
      w.h += dh;
      pushAway(out, w, 'y', moved);
    }
    if (dw > 0) {
      const right: Box = { x: w.x + w.w, y: w.y, w: dw, h: w.h };
      const left: Box = { x: w.x - dw, y: w.y, w: dw, h: w.h };
      if (!isFree(out, right, w.id) && isFree(out, left, w.id)) w.x -= dw;
      w.w += dw;
      pushAway(out, w, 'x', moved);
    }
  }
  return { widgets: grown ? out : widgets, grown, moved: moved.size };
}

/**
 * How many widgets a layout holds, counting top-level widgets and the children of list layouts (a list layout counts
 * as a widget too), and how many tabs hold at least one of them.  Used by "Clear layout…" to word its confirmation.
 */
export function layoutWidgetCount(layout: DashboardLayout): { widgets: number; tabs: number } {
  let widgets = 0;
  let tabs = 0;
  for (const t of layout.tabs) {
    let n = 0;
    for (const w of t.widgets) n += 1 + (w.children?.length ?? 0);
    widgets += n;
    if (n) tabs++;
  }
  return { widgets, tabs };
}

/** fitToMinSizes() for every tab of a layout.  Returns the same layout object when nothing had to grow. */
export function fitLayout(layout: DashboardLayout): { layout: DashboardLayout; grown: number; moved: number } {
  let grown = 0;
  let moved = 0;
  const tabs = layout.tabs.map((t) => {
    const r = fitToMinSizes(t.widgets);
    if (!r.grown) return t;
    grown += r.grown;
    moved += r.moved;
    return { ...t, widgets: r.widgets };
  });
  return { layout: grown ? { ...layout, tabs } : layout, grown, moved };
}

// ------------------------------------------------------------------------------------------------ fit to window

/**
 * The smallest layout Fit to window (app setting 'fitToWindow') scales for, in 64 px units: half the default tabs'
 * 24 x 13 design grid (defaultTabDefs DEFAULT_GRID), rounded up.  A smaller layout (the first card of a new layout,
 * say) is drawn as if it were this size, centered, so one small card is not blown up to fill the window.
 */
export const FIT_MIN_EXTENTS = { cols: 12, rows: 7 } as const;

/**
 * The cells a layout spans: the widest and the tallest of its tabs (columns and rows are counted separately, so one
 * wide tab and one tall tab both count).  An empty layout spans 0 x 0.
 */
export function layoutExtents(layout: DashboardLayout): { cols: number; rows: number } {
  let cols = 0;
  let rows = 0;
  for (const t of layout.tabs) {
    for (const w of t.widgets) {
      cols = Math.max(cols, w.x + w.w);
      rows = Math.max(rows, w.y + w.h);
    }
  }
  return { cols, rows };
}

/** `extents` (cells of `cell` px) raised to at least FIT_MIN_EXTENTS: what Fit to window scales for. */
export function fitExtents(extents: { cols: number; rows: number }, cell: number): { cols: number; rows: number } {
  const units = (n: number) => (cell > 0 ? Math.ceil((n * 64) / cell) : n);
  return { cols: Math.max(extents.cols, units(FIT_MIN_EXTENTS.cols)), rows: Math.max(extents.rows, units(FIT_MIN_EXTENTS.rows)) };
}

/**
 * The most Fit to window enlarges a layout (user 2026-12-21, reversing the uncapped 2026-12-18 rule): past it, card
 * text would dwarf every other page's text.  A larger view keeps the spare room as gutters instead.
 */
export const FIT_MAX_SCALE = 1.35;

/**
 * The one scale that fits `extents` (cells of `cell` px, with a `gap` px border) into a view of `view.w` x `view.h` px:
 * min(view width / layout width, view height / layout height), smaller to fit (cardScale has the lower limit), and
 * larger to fill up to FIT_MAX_SCALE.  Rounded down to a thousandth, so a resize by a fraction of a pixel does not
 * change it.  1 for an empty layout or a view not measured yet.
 */
export function fitScale(extents: { cols: number; rows: number }, view: { w: number; h: number }, cell: number, gap: number): number {
  if (extents.cols <= 0 || extents.rows <= 0 || view.w <= 0 || view.h <= 0 || cell <= 0) return 1;
  const s = Math.min(view.w / (extents.cols * cell + gap), view.h / (extents.rows * cell + gap), FIT_MAX_SCALE);
  return Math.max(0.001, Math.floor(s * 1000) / 1000);
}

/**
 * The least Fit to window shrinks a layout; past it, the page scrolls down.  At scale 1 the smallest values and labels
 * on the cards are 12 px and the smallest notes (ticks, units, captions) 11 px, so 1 keeps them at those sizes.
 * A lower number fits more cards on a small screen, with smaller text.
 */
export const FIT_MIN_SCALE = 1;

/**
 * The scale the cards are drawn at with Fit to window on.  They are fitted to the window as it is at a UI scale of
 * 100 %, and the UI scale then enlarges them like the rest of the app, so a larger one never makes them smaller.
 * `view` is the dashboard area and `win` the window, both in CSS px at UI scale `ui`; the frame around the area takes
 * the same CSS px at every UI scale.  Never under FIT_MIN_SCALE on screen, the UI scale included.
 */
export function cardScale(
  extents: { cols: number; rows: number },
  view: { w: number; h: number },
  win: { w: number; h: number },
  ui: number,
  cell: number,
  gap: number,
): number {
  const full = { w: view.w + win.w * (ui - 1), h: view.h + win.h * (ui - 1) };
  return Math.max(fitScale(extents, full, cell, gap), FIT_MIN_SCALE / Math.min(1, ui));
}

/**
 * Where to show the cards of a layout wider than `cols` columns without scrolling sideways: every card that ends past
 * the last column gets a place inside the columns (its width cut to the columns when it is wider), the first free one
 * at or below its own row, clear of the cards that fit and of each other.  In a row it goes as far right as it can
 * (beside the side panel), or as far left with `fromLeft` (a small window, where the columns continue under the first
 * ones).  The cards that fit stay where they are, except that with `fromLeft` one that sat under a card that leaves
 * moves up into the space it leaves.  Returns the shown place of each moved card (by id).
 */
export function reflowIntoCols(widgets: readonly ({ id: string } & Box)[], cols: number, fromLeft = false): Map<string, Box> {
  const out = new Map<string, Box>();
  const past = widgets.filter((w) => w.x + w.w > cols).sort((a, b) => a.y - b.y || a.x - b.x);
  if (!past.length || cols < 1) return out;
  const taken: Box[] = [];
  const fit = widgets.filter((w) => w.x + w.w <= cols).sort((a, b) => a.y - b.y);
  fit.forEach((c, i) => {
    const above = fromLeft ? past.filter((p) => p.y + p.h <= c.y && p.x < c.x + c.w && c.x < p.x + p.w) : [];
    const top = Math.min(c.y, ...above.map((p) => p.y));
    const others = [...taken, ...fit.slice(i + 1)];
    let place: Box = c;
    while (place.y > top && !others.some((t) => overlaps(t, { ...place, y: place.y - 1 }))) place = { x: c.x, y: place.y - 1, w: c.w, h: c.h };
    if (place !== c) out.set(c.id, place);
    taken.push(place);
  });
  for (const c of past) {
    const w = Math.min(c.w, cols);
    const lastX = cols - w;
    // Below every card there is always room, so the search ends there at the latest.
    const end = taken.reduce((m, r) => Math.max(m, r.y + r.h), 0);
    let place: Box | null = null;
    for (let y = Math.max(0, c.y); !place && y <= end; y++) {
      for (let i = 0; i <= lastX; i++) {
        const r = { x: fromLeft ? i : lastX - i, y, w, h: c.h };
        if (!taken.some((t) => overlaps(t, r))) {
          place = r;
          break;
        }
      }
    }
    place ??= { x: fromLeft ? 0 : lastX, y: end, w, h: c.h };
    out.set(c.id, place);
    taken.push(place);
  }
  return out;
}

/** The least width a card is cut to so it fits beside another one, and the least height the top left card shrinks to (64 px units). */
const FIRST_MIN = { w: 4, h: 5 } as const;

/**
 * Where to show a default tab in a window it does not fit, so the cards of `first` (ids, the most important one first)
 * are in the first `rows` rows.  A first card right under the top left card stays there, and the top left card (the
 * Field) gets shorter; the others go beside the top left card, or in a row above it when there is no room beside it.
 * The rest stay in their columns when they can, moved up over free cells, or go to the first free cells, where they
 * are cut to the width that is free while they start in view.
 * `own` says which cards a person placed: they stay where reflowIntoCols shows them.  A first card beside the top left
 * card goes below one that is there; when one is still in the way, nothing changes.  `min` is a card's smallest size and `unit` the cells of a 64 px unit.  Returns the places of all
 * cards in reading order (the top cards, then row by row), or null when every first card is in view already or there is
 * no way to show them.
 */
export function showFirst(
  widgets: readonly ({ id: string } & Box)[],
  cols: number,
  rows: number,
  first: readonly string[],
  own: (id: string) => boolean,
  min: (id: string) => { w: number; h: number },
  unit = 1,
): Map<string, Box> | null {
  const boxOf = ({ x, y, w, h }: Box): Box => ({ x, y, w, h });
  const plain = reflowIntoCols(widgets, cols, true);
  const at = (w: { id: string } & Box): Box => plain.get(w.id) ?? boxOf(w);
  const below = (r: Box) => r.y + r.h > rows;
  const cards = first.flatMap((id) => widgets.filter((w) => w.id === id && !own(id)));
  const unseen = cards.filter((c) => below(at(c)));
  if (!unseen.length) return null;
  const minW = Math.round(FIRST_MIN.w * unit);
  const ownAt = widgets.filter((w) => own(w.id)).map(at);

  const beside = (): Map<string, Box> | null => {
    const lead = widgets.find((w) => w.x === 0 && w.y === 0);
    if (!lead || unseen.includes(lead)) return null;
    const out = new Map([[lead.id, at(lead)]]);
    const room = cols - lead.w;
    let y = 0;
    for (const c of unseen) {
      const under = c.x === 0 && c.w === lead.w && c.y === lead.h && c.w <= cols;
      if (under && !own(lead.id) && rows - c.h >= FIRST_MIN.h * unit) {
        out.set(lead.id, { ...boxOf(lead), h: rows - c.h });
        out.set(c.id, { ...boxOf(c), y: rows - c.h });
        continue;
      }
      const w = Math.min(c.w, room);
      while (y < rows && ownAt.some((p) => overlaps(p, { x: lead.w, y, w, h: 1 }))) y++; // below the cards a person placed there
      const h = Math.min(c.h, rows - y);
      if (room < Math.max(minW, min(c.id).w) || h < min(c.id).h) return null;
      out.set(c.id, { x: lead.w, y, w, h });
      y += h;
    }
    return out;
  };
  const above = (): Map<string, Box> | null => {
    const w = Math.floor(cols / cards.length);
    const h = Math.min(rows, ...cards.map((c) => c.h));
    if (cards.some((c) => w < min(c.id).w || h < min(c.id).h)) return null;
    return new Map(cards.map((c, i) => [c.id, { x: i * w, y: 0, w: Math.min(c.w, w), h }]));
  };

  const out = beside() ?? above();
  if (!out) return null;
  const placed = widgets.filter((w) => own(w.id) && !out.has(w.id)).map(at);
  if (placed.some((p) => [...out.values()].some((r) => overlaps(p, r)))) return null;
  const taken = [...out.values(), ...placed];
  const rest: [string, Box][] = [];
  for (const c of widgets) {
    if (out.has(c.id)) continue;
    if (own(c.id)) {
      rest.push([c.id, at(c)]);
      continue;
    }
    const full = Math.min(c.w, cols);
    const cut = Math.min(full, Math.max(minW, min(c.id).w));
    const free = (r: Box) => !taken.some((t) => overlaps(t, r));
    const end = taken.reduce((m, r) => Math.max(m, r.y + r.h), 0);
    let place: Box = { x: 0, y: end, w: full, h: c.h };
    if (c.x + c.w <= cols && free(c)) {
      place = boxOf(c);
      while (place.y > 0 && free({ ...place, y: place.y - 1 })) place = { ...place, y: place.y - 1 };
    } else search: for (let y = 0; y < end; y++) {
      for (let x = 0; x + cut <= cols; x++) {
        let w = Math.min(full, cols - x);
        while (w >= cut && !free({ x, y, w, h: c.h })) w--;
        if (w < (y < rows ? cut : full)) continue;
        place = { x, y, w, h: c.h };
        break search;
      }
    }
    rest.push([c.id, place]);
    taken.push(place);
  }
  for (const [id, r] of rest.sort(([, a], [, b]) => a.y - b.y || a.x - b.x)) out.set(id, r);
  return out;
}

/** The scroll position that shows `top` to `bottom` in a view of `height` px at `at` (its top when it is taller). */
export function scrollToShow(top: number, bottom: number, at: number, height: number): number {
  if (top < at || bottom - top > height) return top;
  return Math.max(at, bottom - height);
}

/**
 * The height of the dashboard area as it is with no message open: `h` px plus the message lane's `lane` px.  Both are
 * rounded, so while the lane slides their sum can differ by 1 px from `before`, which would redraw every card.
 */
export function heightWithoutLane(h: number, lane: number, before: number): number {
  const sum = h + lane;
  return lane > 0 && Math.abs(sum - before) <= 1 ? before : sum;
}

/**
 * Where the scaled layout starts: the spare room before it, in layout px (before the scale).  Centered across (the
 * spare width split evenly into two gutters) and top-aligned (the spare height stays under the layout), so every tab
 * starts at the top of the area.  The side the scale is bound by has (almost) no spare room.
 */
export function fitOffset(extents: { cols: number; rows: number }, view: { w: number; h: number }, cell: number, gap: number, scale: number): { x: number; y: number } {
  if (!(scale > 0) || view.w <= 0 || view.h <= 0) return { x: 0, y: 0 };
  return { x: Math.max(0, (view.w / scale - (extents.cols * cell + gap)) / 2), y: 0 };
}
