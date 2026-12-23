// Robot Web Apps (IntegrationsPage.tsx): what each app card says while its page is checked again.  The 20 s recheck
// keeps each card's last answer, so the cards do not blink back to "Checking" every 20 seconds; a card with no answer
// yet, a manual "Check again", or a new robot address (or competition mode ending) shows Checking until it answers.
// Pure, with no imports, so node tests load it directly.

/** One card's state: being checked, its page answers, it does not, or not checked (competition mode). */
export type Reach = 'checking' | 'up' | 'down' | 'off';

/**
 * The cards' states as a check starts. `fresh`: a manual check or a new address (every card shows Checking);
 * otherwise only the cards with no answer yet do, and the others keep their last answer until the new one arrives.
 */
export function reachAtStart(prev: Readonly<Record<string, Reach>>, ids: readonly string[], fresh: boolean): Record<string, Reach> {
  const out: Record<string, Reach> = {};
  for (const id of ids) {
    const r = prev[id];
    out[id] = fresh || r === undefined || r === 'off' ? 'checking' : r;
  }
  return out;
}
