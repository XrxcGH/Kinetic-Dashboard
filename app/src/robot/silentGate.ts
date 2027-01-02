// What Kinetic does not send while the robot is not responding (robot/silence.ts).  A message sent then can wait in the
// dead link and reach the robot seconds later, with people near it, so nothing that can start or keep motion goes out.
// It is refused, never kept for later.  STOP, STOP ALL, zero power or speed, PWM off, and turning something off always go out.
// The store applies this to every message (robot/store.ts send and request).
import type { ClientMsg, HwSetCmd, SetCmd, TuneCmd } from '@shared/protocol';

/** Device Tester commands that stop, only read, or only guard: a command missing here is refused. */
function hwSetGoesOut(m: HwSetCmd): boolean {
  switch (m.prop) {
    case 'stop':
    case 'watch':
    case 'snapshot':
    case 'currentLimit':
      return true;
    case 'power':
    case 'velocity':
    case 'pwmEnable':
      return m.value === 0;
    default:
      return false;
  }
}

/**
 * Sent with the time: the robot refuses what moves something when it arrives late, or was sent before a stop that is
 * already there.  A stop carries the time only for that order (the store stamps INIT, START, and STOP itself).
 */
export const TIMED: ReadonlySet<ClientMsg['t']> = new Set(['hwSet', 'testStart', 'testStop', 'testRebuild', 'testApply', 'set', 'tune', 'tuneRevert'] as const);

/** What to do when a value did not reach the robot; the robot's own answers say the same. */
export const STOP_HINT = 'To stop the robot, press STOP on the Driver Station.';
/** A live value: what moves may still run at the last one, so its errors end with STOP_HINT. */
export const LIVE_VALUE: ReadonlySet<ClientMsg['t']> = new Set(['set', 'tune', 'tuneRevert', 'testApply'] as const);

const SPEED_UNITS = /^(power|rpm|rps|tps|[^\s/()]+( [^\s/()]+)?(\/| per )(s|sec|second|min|minute))$/i;
const SPEED_NAME = /(rpm|rps|tps|velocity|speed|power)$/;
/**
 * Words of a limit or a helper, where 0 can move something: a profile with a top speed of 0 is off, and jumps.  They
 * count anywhere in the name ("HOLDPOWER"), the short ones only as a word: a wrong match only refuses a 0.
 */
const NO_STOP =
  /max|min|limit|hold|gravity|feed ?forward|gain|ratio|tol|thresh|band|ready|accel|decel|slew|offset|scale|profile|cruise|brake|stall|keep|static|support|grip|margin|window|error|above|below|at ?speed|(^|[ 0-9])(cap|ff|k ?[svagpid])(rpm|rps|tps|velocity|speed|power|[ 0-9]|$)/;
/** What moves to a position: a speed of 0 there is not known to be a stop.  Its power is. */
const TO_POSITION = /arm|lift|elevator|slide|pivot|wrist|turret|hood|exten|climber|elbow|shoulder|tilt|bucket|claw|telescop/;

/** "Shooter.MAX_RPM", "maxRpm": the words in lower case, one space apart. */
const words = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').toLowerCase();

/**
 * Whether `value` certainly stops what it is for: false, or 0 for a speed or a power.  Any other 0 can move something.
 * The robot has the same rule (robot/src/com/kinetic/core/StopOrder.java).
 */
export function stops(value: unknown, name: string, meta?: { role?: string; units?: string; mech?: { type?: string } }): boolean {
  if (value === false) return true;
  if (value !== 0) return false;
  const role = meta?.role;
  if (role === 'velocity' || role === 'output' || role === 'appliedVolts') return true;
  if (role && role !== 'setpoint' && role !== 'goal') return false;
  const type = meta?.mech?.type;
  if (type) return type === 'flywheel' || type === 'roller';
  const w = words(name);
  if (NO_STOP.test(w)) return false;
  const units = meta?.units?.trim();
  const power = units ? units.toLowerCase() === 'power' : w.endsWith('power');
  if (!power && TO_POSITION.test(w)) return false;
  return units ? SPEED_UNITS.test(units) : SPEED_NAME.test(w);
}

/** What is refused, as the words of "The robot is not responding, so ... was not sent"; null: `m` always goes out. */
export function refusedWhileSilent(m: ClientMsg, metaOf: (m: SetCmd | TuneCmd) => Parameters<typeof stops>[2]): string | null {
  switch (m.t) {
    case 'opmode':
      return m.action === 'stop' ? null : m.action.toUpperCase();
    case 'gamepad':
      return m.enabled ? 'the gamepad input' : null;
    case 'hwSet':
      return hwSetGoesOut(m) ? null : 'the command';
    case 'testStart':
      return 'the test';
    case 'testHeartbeat':
      return m.held ? 'the hold' : null; // released still goes out
    case 'testRebuild':
    case 'testClearFault':
      return 'the command';
    case 'testApply':
      return m.value === false ? null : 'the value';
    case 'set':
      return stops(m.value, m.name, metaOf(m)) ? null : 'the value'; // a setpoint can move a mechanism; a stop never waits
    case 'tune':
      return stops(m.value, m.id, metaOf(m)) ? null : 'the value';
    case 'tuneRevert':
      return 'the value';
    default:
      return null;
  }
}
