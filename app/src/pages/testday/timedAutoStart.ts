// Test Day's "Start in 5 s" for Autonomous OpModes (SOLO-TESTING-SPEC §4.5 Phase B, with the §4.9 rules): the pure
// rules.  The countdown, the run view, and the stops are in AutoCountdown.tsx; plain START stays instant (§4.10).
//
// Pure module (node tests import it): no imports.

/**
 * Whether a step's OpMode gets "Start in 5 s", and what stands in the way:
 *  - 'off': not an Autonomous, no Autonomous period from the season pack (autoS 0, the AutosPage rule), or competition mode;
 *  - 'hold': "Require holding the button" is on (the side panel says so with TIMED_HOLD_OFF);
 *  - 'practice': the Practice stop drill has not been done this app session (the side panel offers it);
 *  - 'ready': it can start.
 */
export function timedAutoState(f: { flavor: string | null | undefined; autoS: number; competition: boolean; requireHold: boolean; practiced: boolean }): 'off' | 'hold' | 'practice' | 'ready' {
  if (f.flavor !== 'AUTONOMOUS' || !(Number.isFinite(f.autoS) && f.autoS > 0) || f.competition) return 'off';
  if (f.requireHold) return 'hold';
  if (!f.practiced) return 'practice';
  return 'ready';
}

/** The Autonomous period of a timed run is over: STOP is due (elapsed from the robot's OpMode clock). */
export function autoPeriodOver(elapsedS: number, autoS: number): boolean {
  return autoS > 0 && Number.isFinite(elapsedS) && elapsedS >= autoS;
}

/** The end line of a run the period ended. */
export function periodOverText(autoS: number): string {
  return `Autonomous period over (${autoS} s): STOP sent.`;
}
