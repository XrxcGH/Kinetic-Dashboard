// What this computer remembers of the robot connection: the last address and route, competition mode, and the robots
// that turned Kinetic off for it.
import { COMPETITION_SETTING_KEY, DEFAULT_PORT, DEFAULT_ROBOT_HOST } from '@shared/protocol';
import { COMPETITION_HOSTS_KEY, readJSON, writeJSON } from '../lib/storage';
import { rememberHost } from './competitionStatus';
import type { ConnectOver } from '../../shared/ipc.ts';

/**
 * The competition mode setting as last saved on this computer (lib/appSettings.ts keeps a localStorage copy), so the
 * store starts blocked before the settings file has loaded; robot/competition.ts loadCompetitionSetting() confirms it.
 * Read here by key rather than through lib/appSettings.ts, which would pull lib/ipc.ts (it reads `window` on load) into
 * every node test that bundles this store.
 */
export function savedCompetitionLocal(): boolean {
  const v = readJSON<Record<string, unknown> | null>('kinetic.appSettings', null);
  return !!v && typeof v === 'object' && v[COMPETITION_SETTING_KEY] === true;
}

/** localStorage key of the saved connection ({host, port, auto}). */
export const CONNECTION_KEY = 'kinetic.connection';

/**
 * The saved connection, {host, port, auto}.  A record from before the fallback port has no `auto`: it is automatic
 * when its port is DEFAULT_PORT (the user typed none) and a typed port otherwise.
 */
export function loadSaved(): { host: string; port: number; auto: boolean; over: ConnectOver; serial: string | null } {
  const s = readJSON<Record<string, unknown> | null>(CONNECTION_KEY, null);
  if (!s || typeof s !== 'object') return { host: DEFAULT_ROBOT_HOST, port: DEFAULT_PORT, auto: true, over: 'auto', serial: null };
  const port = typeof s.port === 'number' && Number.isInteger(s.port) && s.port > 0 && s.port < 65536 ? s.port : DEFAULT_PORT;
  return {
    host: typeof s.host === 'string' && s.host.trim() ? s.host : DEFAULT_ROBOT_HOST,
    port,
    auto: typeof s.auto === 'boolean' ? s.auto : port === DEFAULT_PORT,
    // A record from before Connect over: Automatic.
    over: s.over === 'wifi' || s.over === 'usb' ? s.over : 'auto',
    serial: typeof s.serial === 'string' && s.serial ? s.serial : null,
  };
}

/** Remembers that `host` turned Kinetic off for competition mode (its connection failures then say so). */
export function rememberCompetitionHost(host: string): void {
  writeJSON(COMPETITION_HOSTS_KEY, rememberHost(readJSON<unknown>(COMPETITION_HOSTS_KEY, []), host));
}
