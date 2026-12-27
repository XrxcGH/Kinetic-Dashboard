// Competition mode in the app (API-DESIGN 8.6): the app setting `competitionMode` and its mirror in the robot store
// (competitionLocal; while it is on, connect() refuses and robotRequestsBlocked() stops every robot HTTP request), and
// the one command that asks the robot to turn its Kinetic server off.  Settings > Network
// (pages/settings/CompetitionCard.tsx) and the banner (shell/CompetitionBanner.tsx) call these.  turnOnCompetitionMode
// is the whole "turn it on" step with its question and its answer, shared by Settings, the Robot menu, and the
// Controllers page.
import { COMPETITION_OPMODE, COMPETITION_SETTING_KEY, type HelloMsg } from '@shared/protocol';
import { compareVersions, extractVersion } from '@shared/semver';
import { askConfirm } from '../components/Modal';
import { notify } from '../components/toast';
import { getAppSetting, setAppSetting } from '../lib/appSettings';
import { COMPETITION_NOT_TOLD, COMPETITION_UNSUPPORTED } from './competitionStatus';
import { onOwnSimulator, stopSimulatorForCompetition } from './simulator';
import { rememberCompetitionHost } from './savedConnection';
import { holdOffGamepads, useRobot } from './store';

/** The first library that lets go of the laptop gamepads itself when its server stops.  An older one keeps the last values. */
const RELEASES_ITSELF = '1.9.14';
/** How long the robot has to confirm that it let go of the laptop gamepads. */
const RELEASE_WAIT_MS = 1000;

/** The robot's library version when it is one that can keep the laptop gamepad's last values; null for a newer one or a simulator. */
export function holdsLastValues(hello: HelloMsg | null): string | null {
  const library = extractVersion(hello?.server);
  if (!library || hello?.robot?.sim || hello?.features?.gamepad === false) return null;
  return compareVersions(library, RELEASES_ITSELF) < 0 ? library : null;
}

export const lastValuesText = (library: string) =>
  `This robot has Kinetic library ${library}. If the connection ends while you drive with the laptop gamepad, the robot can keep driving: press STOP on the Driver Station.`;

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

/** Turns the setting on or off (saved, and the store follows at once: on drops the robot connection and stops the simulator). */
export function setCompetitionSetting(on: boolean): Promise<void> {
  useRobot.getState().setCompetitionLocal(on);
  if (on) void stopSimulatorForCompetition();
  return setAppSetting(COMPETITION_SETTING_KEY, !!on);
}

export interface AskCompetitionResult {
  answer: 'sent' | 'notConnected' | 'unsupported' | 'refused';
  /** false: the robot may still hold the last laptop gamepad values. */
  released: boolean;
}

/** Stops sending both laptop gamepads and tells the robot; true once it confirmed both. */
async function releaseGamepads(): Promise<boolean> {
  holdOffGamepads();
  const s = useRobot.getState();
  if (s.hello?.features?.gamepad === false) return true;
  const off = (slot: 1 | 2) =>
    s.request({ t: 'gamepad', slot, enabled: false }, RELEASE_WAIT_MS).then(
      (r) => r.ok,
      () => false,
    );
  return (await Promise.all([off(1), off(2)])).every(Boolean);
}

/**
 * Releases the laptop gamepads, then asks the connected robot to turn its Kinetic server off (CompetitionCmd, sent
 * once), also when the release was not confirmed.  'notConnected' without a live connection (a replay does not count),
 * 'unsupported' when the robot's library does not accept the command, 'refused' when it answered no or not at all,
 * 'sent' when it accepted.
 */
export async function askRobotForCompetition(): Promise<AskCompetitionResult> {
  const s = useRobot.getState();
  if (s.status !== 'connected' || s.source !== 'live') return { answer: 'notConnected', released: false };
  const confirmed = await releaseGamepads();
  // Read after the last answer: another laptop may have turned a gamepad on again.
  const released = () => {
    const g = useRobot.getState().gamepadStatus;
    return confirmed && !g?.slot1.injecting && !g?.slot2.injecting;
  };
  if (!s.hello?.features?.competitionMode) return { answer: 'unsupported', released: released() };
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
  const library = extractVersion(s.hello.server);
  const itself = sent && !!library && compareVersions(library, RELEASES_ITSELF) >= 0;
  return { answer: sent ? 'sent' : 'refused', released: itself || released() };
}

/** Turns competition mode on.  While connected it asks first, then tells the robot once; it says what happened. */
export async function turnOnCompetitionMode(): Promise<void> {
  const s = useRobot.getState();
  // The simulator that Kinetic started just stops: it has no Driver Station to turn its server on again.
  if (s.status === 'connected' && s.source === 'live' && !onOwnSimulator()) {
    const library = extractVersion(s.hello?.server);
    const old =
      library && compareVersions(library, RELEASES_ITSELF) < 0
        ? `Press STOP on the Driver Station first: this robot has Kinetic library ${library}, which can keep driving on the laptop gamepad's last values. Update the robot library when you can. `
        : '';
    const ok = await askConfirm({
      title: 'Turn on competition mode?',
      message: `${old}Kinetic tells the robot to turn its Kinetic server off, then disconnects. Only the Driver Station can turn it back on.`,
      okLabel: 'Turn on',
    });
    if (!ok) return;
    const { answer: r, released } = await askRobotForCompetition();
    await setCompetitionSetting(true);
    if (r === 'sent') notify(`The robot turned its Kinetic server off. The Driver Station OpMode "${COMPETITION_OPMODE}" turns it back on.`, 'ok');
    else if (r === 'unsupported') notify(COMPETITION_UNSUPPORTED, 'warn');
    else if (r === 'refused') notify(`The robot did not confirm. Turn it on there with the Driver Station OpMode "${COMPETITION_OPMODE}".`, 'warn');
    else notify(COMPETITION_NOT_TOLD, 'info');
    if (!released) {
      notify('The robot may still hold the last gamepad values and keep driving: it did not confirm that it let go of them.', 'warn', {
        title: 'Press STOP on the Driver Station',
        keep: true,
      });
    }
    return;
  }
  await setCompetitionSetting(true);
  notify(COMPETITION_NOT_TOLD, 'info');
}
