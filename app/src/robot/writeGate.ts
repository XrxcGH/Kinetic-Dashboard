// The one robot-write gate (FRC-SPEC FR23, plan item 12 prerequisite P18): every action that changes the robot asks
// canWriteToRobot(action) first.  Today's robot-changing actions all reach the robot through two doors, and each door
// asks the gate:
//   - robot/store.ts send() and request(): every Kinetic command (ClientMsg), so every page and widget action that sends
//     one: tuning writes, topic sets (choosers, buttons, toggles, the alliance chip, the drive-mode card, Reset heading),
//     OpMode INIT and START (the Drive Station, Test Day "Start in 5 s", the Shooter OpModes menu), the laptop gamepad
//     and the sim A, X, and B presses, the Device Tester (`hwSet`, "Run 3 s"), tests, `layoutPut`, and the simulator's
//     faults and drags;
//   - robot/files/kinetic.ts write methods (Auto Builder's send and delete) and the Limelight client's POST
//     (pages/vision/limelightApi.ts: the pipeline switch and the other Limelight writes through the robot's proxy).
// tests/writeGate.test.mjs lists every place that sends a robot-changing message and checks it uses one of the doors.
//
// Stops are never gated: OpMode STOP (the Practice Match STOP too), test STOP, the Device Tester's stop, its releases
// (power or velocity 0), and servo release, gamepad release, and turning competition mode on only take power away or
// end a session, and a gate must never stand between a person and a stop.  Reads (pings, sync, monitors, read-backs,
// acks, and the test heartbeat, whose absence the robot reads as a stop) are not robot changes.
//
// The policy: in 1.x nothing is refused (FTC competition mode makes no robot connection at all, so it needs no per-action
// guard).  FRC event mode and the laptop role (plan S11) set a policy with setWriteGatePolicy.
//
// Pure (no React, no store), so node --test runs it: keep runtime imports relative, with the .ts suffix.
import type { ClientMsg } from '../../shared/protocol.ts';

/** write = changes the robot (gated); stop = takes power away or ends a session (never gated); read = no change. */
export type WriteClass = 'write' | 'stop' | 'read';

/** An action that may change the robot. */
export type RobotWriteAction =
  /** A Kinetic command (robot/store.ts send and request). */
  | { kind: 'message'; msg: ClientMsg }
  /** A file written to or deleted from the robot (robot/files). */
  | { kind: 'file'; op: 'putAuto' | 'deleteAuto'; path: string }
  /** A POST to a camera through the robot (the Limelight client). */
  | { kind: 'camera'; op: 'post'; path: string };

/** The gate's answer: ok, or refused with a sentence that says why (shown to the person). */
export type WriteVerdict = { ok: true } | { ok: false; reason: string };

/** Decides a gated (`write` class) action.  Stops and reads never reach it. */
export type WriteGatePolicy = (action: RobotWriteAction) => WriteVerdict;

const ALLOW: WriteVerdict = { ok: true };

/** 1.x: every robot-changing action is allowed (FTC behavior unchanged). */
export const ALLOW_ALL: WriteGatePolicy = () => ALLOW;

let policy: WriteGatePolicy = ALLOW_ALL;

/** Sets the policy (null = ALLOW_ALL); returns a function that puts the previous one back. */
export function setWriteGatePolicy(next: WriteGatePolicy | null): () => void {
  const prev = policy;
  policy = next ?? ALLOW_ALL;
  return () => {
    policy = prev;
  };
}

/** Whether a Kinetic command changes the robot, ends something, or only reads.  Exhaustive over ClientMsg. */
export function classifyMessage(msg: ClientMsg): WriteClass {
  switch (msg.t) {
    case 'set':
    case 'tune':
    case 'tuneSave':
    case 'tuneRevert':
    case 'layoutPut':
    case 'testStart':
    case 'testApply':
    case 'testRebuild':
    case 'testClearFault':
    case 'simFault':
    case 'simDrag':
    case 'serverConfig':
      return 'write';
    case 'opmode':
      return msg.action === 'stop' ? 'stop' : 'write';
    case 'gamepad':
      return msg.enabled ? 'write' : 'stop';
    case 'hwSet':
      // The Device Tester's stop, its hold and "Run 3 s" releases (power or velocity 0), and a servo going limp.
      return msg.prop === 'stop' || ((msg.prop === 'power' || msg.prop === 'velocity' || msg.prop === 'pwmEnable') && msg.value === 0)
        ? 'stop'
        : 'write';
    case 'testStop':
    case 'competition':
      return 'stop';
    case 'ping':
    case 'sync':
    case 'hwMonitor':
    case 'gamepadMonitor':
    case 'testHeartbeat':
    case 'testRead':
    case 'testAck':
    case 'testResend':
      return 'read';
    default: {
      const never: never = msg;
      void never;
      return 'write';
    }
  }
}

/** The class of any action: messages by classifyMessage; file writes and camera POSTs are writes. */
export function classifyAction(action: RobotWriteAction): WriteClass {
  return action.kind === 'message' ? classifyMessage(action.msg) : 'write';
}

/** For the Limelight client's POSTs (pages/vision/limelightApi.ts): the gate's reason when it refuses, else null. */
export function cameraPostRefusal(path: string): string | null {
  const v = canWriteToRobot({ kind: 'camera', op: 'post', path });
  return v.ok ? null : v.reason;
}

/** The error a gated write rejects with when the gate refuses it (its message is the gate's reason). */
export class WriteRefusedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'WriteRefusedError';
  }
}

/**
 * The one gate: may this action go to the robot now?  Stops and reads always may; a write asks the policy (in 1.x,
 * always yes).  Callers that are refused send nothing and show the reason.
 */
export function canWriteToRobot(action: RobotWriteAction): WriteVerdict {
  return classifyAction(action) === 'write' ? policy(action) : ALLOW;
}
