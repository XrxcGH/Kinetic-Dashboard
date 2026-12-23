// Competition mode in the app (API-DESIGN 8.6): the app setting `competitionMode` and its mirror in the robot store
// (competitionLocal; while it is on, connect() refuses and robotRequestsBlocked() stops every robot HTTP request), and
// the one command that asks the robot to turn its Kinetic server off.  Settings > Network
// (pages/settings/CompetitionCard.tsx) and the banner (shell/CompetitionBanner.tsx) call these.  turnOnCompetitionMode
// is the whole "turn it on" step with its question and its answer, shared by Settings, the Robot menu, and the
// Controllers page.
import { COMPETITION_OPMODE, COMPETITION_SETTING_KEY } from '@shared/protocol';
import { askConfirm } from '../components/Modal';
import { notify } from '../components/toast';
import { getAppSetting, setAppSetting } from '../lib/appSettings';
import { COMPETITION_NOT_TOLD, COMPETITION_UNSUPPORTED } from './competitionStatus';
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

/** Turns competition mode on.  While connected it asks first, then tells the robot once; it says what happened. */
export async function turnOnCompetitionMode(): Promise<void> {
  const s = useRobot.getState();
  if (s.status === 'connected' && s.source === 'live') {
    const ok = await askConfirm({
      title: 'Turn on competition mode?',
      message: 'Kinetic tells the robot to turn its Kinetic server off, then disconnects. Only the Driver Station can turn it back on.',
      okLabel: 'Turn on',
    });
    if (!ok) return;
    const r = await askRobotForCompetition();
    await setCompetitionSetting(true);
    if (r === 'sent') notify(`The robot turned its Kinetic server off. The Driver Station OpMode "${COMPETITION_OPMODE}" turns it back on.`, 'ok');
    else if (r === 'unsupported') notify(COMPETITION_UNSUPPORTED, 'warn');
    else if (r === 'refused') notify(`The robot did not confirm. Turn it on there with the Driver Station OpMode "${COMPETITION_OPMODE}".`, 'warn');
    else notify(COMPETITION_NOT_TOLD, 'info');
    return;
  }
  await setCompetitionSetting(true);
  notify(COMPETITION_NOT_TOLD, 'info');
}
