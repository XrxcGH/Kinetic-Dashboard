// Mechanism view: how the mechanism cells and the details strip share the card.

const CELL_W = 170;
const CELL_H = 170;
const GAP = 8;
export const PAGER_H = 32;

/** How `n` mechanism cells sit in a W x H box: columns, rows, cells per page, and whether a pager is needed. */
export function cellLayout(n: number, W: number, H: number): { cols: number; rows: number; perPage: number; pager: boolean } {
  const fitCols = Math.max(1, Math.floor((W + GAP) / (CELL_W + GAP)));
  const fitRows = Math.max(1, Math.floor((H + GAP) / (CELL_H + GAP)));
  const count = Math.max(1, n);
  if (count <= fitCols * fitRows) {
    // the column count whose cells come out closest to square (the biggest smaller side)
    let best = Math.min(count, fitCols);
    let bestSide = -1;
    for (let c = Math.max(1, Math.ceil(count / fitRows)); c <= Math.min(count, fitCols); c++) {
      const r = Math.ceil(count / c);
      const side = Math.min((W - GAP * (c - 1)) / c, (H - GAP * (r - 1)) / r);
      if (side > bestSide + 1e-9) {
        bestSide = side;
        best = c;
      }
    }
    return { cols: best, rows: Math.max(1, Math.ceil(count / best)), perPage: count, pager: false };
  }
  const rows = Math.max(1, Math.floor((H - PAGER_H + GAP) / (CELL_H + GAP)));
  return { cols: fitCols, rows, perPage: fitCols * rows, pager: true };
}

/** Height of one row of the details strip's header (the window switch, the mechanism choice, and Copy as Java). */
export const STRIP_HEADER_H = 34;
/** Height of one row of the details strip's numbers. */
export const STRIP_ROW_H = 38;

/** The cells keep at least this much height (s) before the details strip takes any: their words and a drawing, plus a pager row when several mechanisms share the card. */
export const MIN_CELLS_H = 150;
export const MIN_CELLS_H_MULTI = 190;
/** The details strip's numbers, in the order they are shown (a short strip shows the first ones). */
export const STRIP_STATS = 8;

/**
 * The details strip in a card of this size: hidden when too small, else its height, its header rows (two when the
 * window switch, the mechanism choice, and Copy as Java do not fit on one line), whether the histogram fits, how many of
 * its eight numbers sit on a row, its rows, and how many numbers it shows.  The drawing gets its space first: in a card
 * where the full strip would leave the cells less than MIN_CELLS_H (MIN_CELLS_H_MULTI with several mechanisms), the
 * strip keeps only the rows of numbers that fit, and hides when not one row fits.
 */
export function stripLayout(
  W: number,
  H: number,
  multi = false,
): { show: boolean; h: number; histogram: boolean; cols: number; headerRows: number; rows: number; count: number } {
  const hidden = { show: false, h: 0, histogram: false, cols: 0, headerRows: 1, rows: 0, count: 0 };
  if (H < 300 || W < 300) return hidden;
  const headerRows = W < (multi ? 600 : 420) ? 2 : 1;
  const histogram = W >= 600;
  // about 100 px a number, so "✓ At target" and "-1500 ticks/s" fit their column
  const cols = Math.max(2, Math.min(8, Math.floor((W - (histogram ? 132 : 0)) / 100)));
  const fixed = headerRows * STRIP_HEADER_H + 12;
  const room = H - (multi ? MIN_CELLS_H_MULTI : MIN_CELLS_H) - fixed;
  const rows = Math.min(Math.ceil(STRIP_STATS / cols), Math.floor(room / STRIP_ROW_H));
  if (rows < 1) return hidden;
  return { show: true, h: fixed + rows * STRIP_ROW_H, histogram, cols, headerRows, rows, count: Math.min(STRIP_STATS, rows * cols) };
}
