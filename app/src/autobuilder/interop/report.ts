// What a file converter did, for the import and export dialogs (INTEROP-SPEC §6.7): what carried over as is, what was
// approximated (and how), and what was left out.  Pure and test-importable (node --test runs it by type stripping).
// Shared by the PathPlanner converters (pathplanner.ts, pathplannerExport.ts) and, later, the Choreo converters.

/** One sentence per line, in the order the converter met them.  The dialog shows the three lists as they are. */
export interface ImportReport {
  converted: string[];
  approximated: string[];
  dropped: string[];
}

/** The same three lists for an export (Kinetic to another tool). */
export type ExportReport = ImportReport;

export function emptyReport(): ImportReport {
  return { converted: [], approximated: [], dropped: [] };
}

/** All lists of the reports, in order; a line that repeats word for word is kept once. */
export function mergeReports(...reports: ImportReport[]): ImportReport {
  const out = emptyReport();
  for (const r of reports) {
    for (const k of ['converted', 'approximated', 'dropped'] as const) {
      for (const line of r[k]) if (!out[k].includes(line)) out[k].push(line);
    }
  }
  return out;
}

/** True when nothing was approximated or dropped. */
export function isLossless(r: ImportReport): boolean {
  return r.approximated.length === 0 && r.dropped.length === 0;
}

/** A file a converter cannot read at all (not JSON of the expected shape).  The message is one plain sentence. */
export class InteropError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InteropError';
  }
}

/** "1 waypoint" / "3 waypoints". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
