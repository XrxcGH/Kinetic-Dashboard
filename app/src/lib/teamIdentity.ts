// Team identity (app setting `teamIdentity`): the team number and name the user types in Settings > Network.  Shown
// in the status bar ("Team 12345") and on exported images.  Pure and import-free, so node tests can load it.  Empty
// by default: Kinetic works for any FTC team and never assumes a number.

export interface TeamIdentity {
  /** Digits only, at most 6; '' when not set. */
  number: string;
  /** At most 60 characters, trimmed, no control characters; '' when not set. */
  name: string;
}

export const TEAM_IDENTITY_KEY = 'teamIdentity';
export const TEAM_NUMBER_MAX_DIGITS = 6;
export const TEAM_NAME_MAX_LENGTH = 60;
export const EMPTY_TEAM: TeamIdentity = Object.freeze({ number: '', name: '' }) as TeamIdentity;

// C0 and C1 control characters, DEL, and the line and paragraph separators
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
}

/** Team number: the digits of the input without leading zeros, at most 6 ("#12 345" becomes "12345", "0412" "412"). */
export function normalizeTeamNumber(v: unknown): string {
  return text(v).replace(/\D+/g, '').replace(/^0+(?=\d)/, '').slice(0, TEAM_NUMBER_MAX_DIGITS);
}

/** Team name: control characters removed, runs of spaces collapsed, trimmed, and at most 60 characters. */
export function normalizeTeamName(v: unknown): string {
  const clean = text(v).replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(clean).slice(0, TEAM_NAME_MAX_LENGTH).join('').trim();
}

/** Any stored value (missing, null, the wrong shape, or too long) as a valid TeamIdentity. */
export function normalizeTeamIdentity(v: unknown): TeamIdentity {
  if (!v || typeof v !== 'object') return { ...EMPTY_TEAM };
  const o = v as { number?: unknown; name?: unknown };
  return { number: normalizeTeamNumber(o.number), name: normalizeTeamName(o.name) };
}

/** "Team 12345", or '' when no number is set. */
export function teamLabel(t: TeamIdentity | null | undefined): string {
  const n = normalizeTeamNumber(t?.number);
  return n ? `Team ${n}` : '';
}

/** "Team 12345 Robo Rangers", "Team 12345", "Robo Rangers", or ''. */
export function teamLine(t: TeamIdentity | null | undefined): string {
  const label = teamLabel(t);
  const name = normalizeTeamName(t?.name);
  return [label, name].filter(Boolean).join(' ');
}
