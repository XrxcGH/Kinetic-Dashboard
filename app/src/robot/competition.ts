// Competition mode in the app (API-DESIGN 8.6): the app setting `competitionMode` and its mirror in the robot store
// (competitionLocal; while it is on, connect() refuses and robotRequestsBlocked() stops every robot HTTP request), and
// the one command that asks the robot to turn its Kinetic server off.  No UI here: Settings > Network
// (pages/settings/CompetitionCard.tsx) and the banner (shell/CompetitionBanner.tsx) call these.
import { COMPETITION_SETTING_KEY } from '@shared/protocol';
import { getAppSetting, setAppSetting } from '../lib/appSettings';
import { rememberCompetitionHost, useRobot } from './store';

/** Reads the saved setting (waits for the settings file) and mirrors it in the store.  Call before the first connect(). */
export async function loadCompetitionSetting(): Promise<boolean> {
  let on = useRobot.getState().competitionLocal;
  try {
    const v = await getAppSetting<unknown>(COMPETITION_SETTING_KEY);
    if (v !== undefined) on = v === true;
  } catch {
    /* keep the localStorage copy the store started with */
  }
  useRobot.getState().setCompetitionLocal(on);
  return on;
}

/** Turns the setting on or off (saved, and the store follows at once: on drops the robot connection). */
export function setCompetitionSetting(on: boolean): Promise<void> {
  useRobot.getState().setCompetitionLocal(on);
  return setAppSetting(COMPETITION_SETTING_KEY, !!on);
}

export type AskCompetitionResult = 'sent' | 'notConnected' | 'unsupported' | 'refused';

/**
 * Asks the connected robot to turn its Kinetic server off (CompetitionCmd, sent once).  'notConnected' without a live
 * connection (a replay does not count), 'unsupported' when the robot's library does not accept the command, 'refused'
 * when it answered no or not at all, 'sent' when it accepted.
 */
export async function askRobotForCompetition(): Promise<AskCompetitionResult> {
  const s = useRobot.getState();
  if (s.status !== 'connected' || s.source !== 'live') return 'notConnected';
  if (!s.hello?.features?.competitionMode) return 'unsupported';
  let sent: boolean;
  try {
    sent = (await s.request({ t: 'competition', enabled: true })).ok;
  } catch {
    // The robot closes the connection right after it answers: its announcement counts as the answer.
    sent = useRobot.getState().competitionRobot != null;
  }
  // The app may drop the connection before the robot's announcement arrives: remember the host here too, so a later
  // failed connect says "competition mode" instead of "unreachable" or "no library".
  if (sent) rememberCompetitionHost(s.host);
  return sent ? 'sent' : 'refused';
}
