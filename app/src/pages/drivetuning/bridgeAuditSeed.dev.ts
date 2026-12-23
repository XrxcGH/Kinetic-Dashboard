// Dev-only layout hook for the UI audit (scripts/ui-audit/visits/drive-tuning.mjs visitDriveBridge).  Loaded only in dev
// builds (DriveTuningPage.tsx imports it behind import.meta.env.DEV) and only registered while the audit runs
// (globalThis.__kineticAudit), like auditSeed.dev.ts.  The browser audit has no IPC, so
// window.__kineticDriveBridgeSeed(state) lays out one state of the Pedro AutoTune bridge panel from made-up server
// messages, folded through the S40 page model (pedroSessionReduce) exactly as the desktop app folds the real events:
//   confirm, inputs (one value out of bounds, so its error shows), noStop (the red card before a step Kinetic cannot
//   stop), running (a step that can stop, with STOP), complete (results mapped to Apply, an unknown key, and Pedro's
//   generated code), error, alreadyConnected, desktopOnly (the plain-browser line), and reset (closes the bridge).
// The session is a preview: the panel sends nothing.  Generic names only (Pedro Quickstart procedure and step names).
import type { PedroServerMessage } from '@shared/ipc';
import type { DetectResult } from '../../tuning/drive/detect';
import { PEDRO_IDLE_SESSION, pedroDriftWarning, pedroSessionReduce, type PedroSession, type PedroSessionEvent } from '../../tuning/drive/pedroAutoTune';
import { bridge, type BridgeState } from './BridgePanel';
import { drivePage } from './pageStore';
import { blankSetup } from './setupModel';

export type BridgeSeedState = 'confirm' | 'inputs' | 'noStop' | 'running' | 'complete' | 'error' | 'alreadyConnected' | 'desktopOnly' | 'reset';

const HOST = '192.168.43.1';
const CONSTANTS = 'TeamCode/src/main/java/org/firstinspires/ftc/teamcode/pedroPathing/Constants.java';
const RUNTIME = 'org.firstinspires.ftc.teamcode.pedroPathing.Constants';

/** A project read with the Pedro 3 config anchors, so the Foresight results resolve to Apply rows. */
function project() {
  const anchor = (field: string) => ({ file: CONSTANTS, classChain: ['Constants'], runtime: `${RUNTIME}.${field}` });
  const detect = {
    profile: 'pedro3',
    detected: 'pedro3',
    evidence: ['Found com.pedropathing and a ForesightConfig (made-up project for the layout audit).'],
    candidates: [],
    notes: [],
    libs: { rr: false, pedro: true, panels: false },
    drive: 'mecanum',
    localizer: 'pinpoint',
    usesImu: false,
    rrFtcVersion: null,
    pedroVersion: '3.0.0',
    pedro2Mode: null,
    anchors: {
      ForesightConfig: anchor('foresightConstants'),
      MecanumConfig: anchor('driveConstants'),
      PinpointConfig: anchor('localizerConstants'),
    },
  } as unknown as DetectResult;
  return { dir: 'C:/Robot', detect, projectJson: null, projectJsonFolder: null, sourceCount: 1, time: Date.now() };
}

const msg = (message: PedroServerMessage): PedroSessionEvent => ({ kind: 'message', message });
const state = (phase: PedroSession['state']['phase'], procedure: string, error?: string): PedroSessionEvent => ({
  kind: 'state',
  state: error ? { phase, host: HOST, procedure, error } : { phase, host: HOST, procedure },
});

function fold(events: PedroSessionEvent[]): PedroSession {
  return events.reduce(pedroSessionReduce, PEDRO_IDLE_SESSION);
}

// Pedro's own procedure and step names, as its server sends them (data, not Kinetic copy).
const pedroNames = { foresight: 'Foresight Tuner', pinpoint: 'Pinpoint Tuner', maxForward: 'Max Forward Velocity', push: 'Forward Push' };
const foresight = pedroNames.foresight;
const pinpoint = pedroNames.pinpoint;
const confirm = (requestId: number, title: string, message: string): PedroSessionEvent => msg({ type: 'confirm', requestId, title, message });
const running = (requestId: number, name: string, canStop: boolean): PedroSessionEvent => msg({ type: 'opModeRunning', requestId, canStop, name });
const start = (name: string): PedroSessionEvent[] => [state('connecting', name), msg({ type: 'init', name }), state('running', name)];
const setupCard = confirm(1, 'Setup', 'Put the robot on the field with room to drive forward.\nKeep the Driver Station in reach.');

/** The session and extra panel state of each layout. */
function layout(s: Exclude<BridgeSeedState, 'reset' | 'desktopOnly'>): Partial<BridgeState> {
  switch (s) {
    case 'confirm':
      return {
        session: fold([...start(foresight), setupCard]),
        // The drift warning as it reads for a team copy of an older upstream version (made up for the layout).
        drift: [pedroDriftWarning('ForesightTuner.java', { procedure: 'ForesightTuner', sha256: '0'.repeat(64), status: 'older', missing: ['nanGuards', 'overrunAbort', 'driftAbort'] }) ?? ''],
      };
    case 'inputs':
      return {
        session: fold([
          ...start(pinpoint),
          setupCard,
          msg({
            type: 'inputs',
            requestId: 2,
            fields: [
              { key: 'HardwareMap Name', label: 'Device name', type: 'STRING', default: 'pinpoint' },
              { key: 'Distance', label: 'Distance (in)', type: 'DOUBLE', default: 200, min: 12, max: 120 },
              { key: 'Trials', label: 'Trials', type: 'INT', default: 3, min: 1, max: 10 },
              { key: 'Reverse Strafe', label: 'Reverse strafe', type: 'BOOLEAN', default: false },
              { key: 'Pod Type', label: 'Pod type', type: 'ENUM', default: 'FOUR_BAR', options: ['SWING_ARM', 'FOUR_BAR', 'Custom'] },
            ],
          }),
        ]),
      };
    case 'noStop':
      return {
        session: fold([
          ...start(foresight),
          setupCard,
          confirm(3, pedroNames.maxForward, 'The robot drives forward at full power until it reaches the distance you set, then coasts.'),
        ]),
      };
    case 'running':
      return {
        session: fold([
          ...start(pinpoint),
          setupCard,
          confirm(2, pedroNames.push, 'Push the robot forward along the tape.'),
          running(3, pedroNames.push, true),
        ]),
      };
    case 'complete':
      return {
        session: fold([
          ...start(foresight),
          setupCard,
          msg({
            type: 'complete',
            results: {
              maxAchievableForwardVelocity: '61.2',
              maxAchievableStrafeVelocity: '48.7',
              naturalForwardDeceleration: '55.4',
              'heading kP': '2.15',
              'coast kV': 'NaN',
              teamTrimOffset: '0.25',
            },
            resultCode:
              'public static ForesightConfig foresightConstants = new ForesightConfig(c -> {\n    c.maxAchievableForwardVelocity.set(61.2);\n    c.maxAchievableStrafeVelocity.set(48.7);\n    c.naturalForwardDeceleration.set(55.4);\n});',
          }),
          state('complete', foresight),
        ]),
      };
    case 'error':
      return {
        session: fold([
          ...start(foresight),
          setupCard,
          msg({ type: 'error', message: 'The robot drifted more than 6 inches to the side, so Pedro stopped the procedure.' }),
          state('error', foresight, 'The robot drifted more than 6 inches to the side, so Pedro stopped the procedure.'),
        ]),
      };
    case 'alreadyConnected':
      return { session: fold([state('connecting', foresight), state('alreadyConnected', foresight)]) };
  }
}

function seed(s: BridgeSeedState): string {
  if (s === 'reset') {
    bridge.preview(null);
    return 'ok';
  }
  drivePage.reset();
  const setup = blankSetup('mecanum', 'pinpoint', false);
  setup.motors = {
    fl: { name: 'frontLeft', direction: 'REVERSE' },
    fr: { name: 'frontRight', direction: 'FORWARD' },
    bl: { name: 'backLeft', direction: 'REVERSE' },
    br: { name: 'backRight', direction: 'FORWARD' },
  };
  setup.locNames = { device: 'pinpoint' };
  setup.imu.name = 'imu';
  drivePage.chooseProfile('pedro3', false);
  drivePage.update({ project: project(), setup, safetyChecked: true, setupDone: true }, false);
  const reason = drivePage.goTo('run', false);
  if (reason) return `Run tests did not open: ${reason}`;
  if (s === 'desktopOnly') {
    // Not a preview: the panel sees the plain browser, as npm run web does.
    bridge.preview(null);
    bridge.setOpen(true);
    return 'ok';
  }
  bridge.preview({ ...layout(s), host: HOST });
  return 'ok';
}

const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticDriveBridgeSeed?: (state: BridgeSeedState) => string };
if (G.__kineticAudit) G.__kineticDriveBridgeSeed = seed;
