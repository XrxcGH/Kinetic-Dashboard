// The Shooter header's OpModes menu: the pure rules.  The menu itself is OpModesMenu.tsx.
//
// Pure module (node tests import it): no imports.

/** The menu's OpModes: the shooter tuner, then the vision check, each once, empty names left out. */
export function quickRunNames(tuner: string, diag: string): string[] {
  const out: string[] = [];
  for (const n of [tuner, diag]) if (n && !out.includes(n)) out.push(n);
  return out;
}

/**
 * The menu OpMode that is in INIT or running right now, or null.  While there is one, its name, state, and STOP stay in
 * the header outside the menu: STOP is never inside a closed menu.
 */
export function headerActiveOpMode(state: { name?: string | null; state?: string | null } | null | undefined, names: readonly string[]): string | null {
  if (!state || !state.name || state.state === 'STOPPED' || !names.includes(state.name)) return null;
  return state.name;
}

/** The open menu's left edge: where it was wanted, moved into the page area (the side bar covers what is left of it). */
export function menuLeft(want: number, menuWidth: number, area: { left: number; right: number }, margin = 16): number {
  return Math.max(area.left + margin, Math.min(want, area.right - margin - menuWidth));
}
