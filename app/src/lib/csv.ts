// The one CSV cell writer for every export.  No imports: node tests load it.

const PLAIN_NUMBER = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;

/**
 * A CSV cell (RFC 4180 quoting, also for leading or trailing spaces).  Text that starts with = + - @, a tab, or a
 * carriage return gets a leading apostrophe, so a spreadsheet never runs it as a formula; numbers stay as they are.
 * Kinetic reads none of its CSV files back, so nothing has to remove the apostrophe.
 */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
