// The SDK's hub warnings (Robot/HubWarnings, role hubWarnings; DIAGNOSTICS-SPEC §4.4): a keyword table that turns each
// warning into a plain-language fix, and the "which warnings are new" rule behind the one-toast-per-warning watcher.
// Pure (no imports), so node tests can load it; the subscription that toasts and logs lives in robot/diagWatch.ts.
// The exact SDK strings are unverified, so the raw text is always shown next to the fix.

export interface WarningFix {
  /** Matched case-insensitively anywhere in the warning; the first row with a match wins. */
  keywords: readonly string[];
  fix: string;
}

/** The keyword-to-fix table, in match order. */
export const HUB_WARNING_FIXES: readonly WarningFix[] = [
  {
    keywords: ['low battery', 'battery'],
    fix: 'Charge or swap the battery, then check the XT30 plugs on every hub.',
  },
  {
    keywords: ['not responding', 'unresponsive'],
    fix:
      'A hub stopped answering. Check its power plug and its RS485 or USB cable; the hub LED tells you more ' +
      '(Hub LED codes on the Hardware page).',
  },
  {
    keywords: ['reset', 'lost power', 'power loss'],
    fix: 'A hub reset during the run. This is usually a brownout or a loose power wire: check the battery and the XT30 plugs.',
  },
  {
    keywords: ['firmware'],
    fix: 'Update the hub firmware with REV Hardware Client 2 (Kinetic does not flash firmware).',
  },
  {
    keywords: ['i2c'],
    fix: 'An I2C device did not answer. Check its cable and that no two devices on one bus share an address.',
  },
  {
    keywords: ['missing', 'not found', 'not present'],
    fix: 'A configured hub was not found. Check that it is powered and connected, or remove it from the configuration.',
  },
];

/** The fix for one warning, or null when no keyword matches (show the SDK text only). */
export function matchWarning(text: string): string | null {
  const t = text.toLowerCase();
  for (const row of HUB_WARNING_FIXES) {
    if (row.keywords.some((k) => t.includes(k))) return row.fix;
  }
  return null;
}

/** The fix for one warning; the SDK text itself when no keyword matches. */
export function fixFor(text: string): string {
  return matchWarning(text) ?? text;
}

/** The warnings in a Robot/HubWarnings value: non-empty trimmed strings, in order, each once ([] for anything else). */
export function normalizeWarnings(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const out: string[] = [];
  for (const v of list) {
    if (typeof v !== 'string') continue;
    const s = v.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * Which warnings are new: `fresh` lists each warning in `current` that was not in `seen` (one toast each), and
 * `seen` becomes exactly the current list, so a warning that clears and later comes back counts as new again.
 * Start each connection with seen = [].
 */
export function newWarnings(seen: readonly string[], current: unknown): { fresh: string[]; seen: string[] } {
  const now = normalizeWarnings(current);
  return { fresh: now.filter((w) => !seen.includes(w)), seen: now };
}
