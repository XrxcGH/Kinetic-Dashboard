// What Kinetic does not send while the robot is not responding (robot/silence.ts).  A message sent then can wait in the
// dead link and reach the robot seconds later, with people near it, so nothing that can start or keep motion goes out.
// It is refused, never kept for later.  STOP, STOP ALL, zero power, PWM off, and turning something off always go out.
// The store applies this to every message (robot/store.ts send and request).
import type { ClientMsg, HwSetCmd } from '@shared/protocol';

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

/** Sent with the time, because the robot refuses them when they arrive late (INIT and START carry it too). */
export const TIMED: ReadonlySet<ClientMsg['t']> = new Set(['hwSet', 'testStart', 'testRebuild', 'testApply', 'set', 'tune', 'tuneRevert'] as const);

/** What is refused, as the words of "The robot is not responding, so ... was not sent"; null: `m` always goes out. */
export function refusedWhileSilent(m: ClientMsg): string | null {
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
    case 'set':
    case 'tune':
      return m.value === false ? null : 'the value'; // a setpoint can move a mechanism; off never waits
    case 'tuneRevert':
      return 'the value';
    default:
      return null;
  }
}
