// Dev-only layout hook for the UI audit (item 10 S42b; scripts/ui-audit/audit.mjs visitDriveImport).  Loaded only in dev
// builds (DriveTuningPage.tsx imports it behind import.meta.env.DEV) and only registered while the audit runs
// (globalThis.__kineticAudit), like auditSeed.dev.ts and bridgeAuditSeed.dev.ts.  The browser audit has no IPC and no
// robot files, so window.__kineticDriveImportSeed(state) builds synthetic Road Runner ramp logs here (made-up plant
// numbers, in the shape Road Runner's loggers save) and reads them through the same model the panel uses
// (importModel.ts importOpened), then lays out one state:
//   offer (Run tests for Road Runner 1.0 with the import offer), forward, lateral (kS and kV carried from the forward
//   file), angular (a file with both encoder groups, so the group choice shows), fetchFailed (the failed fetch's sentence
//   with Open a file), the Pedro Pathing 2.x Setup in both sub-modes (pedro2-pidf-setup with the mass from the project,
//   pedro2-braking-setup with a mass typed in pounds, so its error shows), the Pedro Pathing 2.x Run order in both
//   sub-modes (pedro2-pidf-run, pedro2-braking-run), and reset.
// Everything is a preview: nothing is sent to a robot and nothing is written.  Generic names only.
import type { RrTuningKind } from '@shared/ipc';
import type { DetectResult } from '../../tuning/drive/detect';
import { importPanel } from './ImportPanel';
import { IMPORT_FETCH_FALLBACK, IMPORT_INITIAL, importOpened, type ImportState } from './importModel';
import { drivePage } from './pageStore';
import { blankSetup, massKgFromProject } from './setupModel';

export type ImportSeedState =
  | 'offer'
  | 'forward'
  | 'lateral'
  | 'angular'
  | 'fetchFailed'
  | 'pedro2-pidf-setup'
  | 'pedro2-braking-setup'
  | 'pedro2-pidf-run'
  | 'pedro2-braking-run'
  | 'reset';

const HOST = '192.168.43.1';

// ------------------------------------------------------------------------------------------------ synthetic RR logs

const KS = 0.9;
const KV = 0.00045;
const IN_PER_TICK = 0.002;
const LATERAL_IN_PER_TICK = 0.0016;
const TRACK_TICKS = 6500;
const PAR0_Y = 3200;
const PAR1_Y = -3100;
const PERP_X = -1500;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A quasistatic ramp: power rises 0.1 per second to 0.9, the battery sags, speed (ticks/s) follows kS and kV with noise. */
function ramp(seed: number) {
  const r = rng(seed);
  const t: number[] = [];
  const volts: number[] = [];
  const power: number[] = [];
  const speed: number[] = [];
  for (let x = 0; x <= 9; x += 0.02) {
    const p = Math.min(0.1 * x, 0.9);
    const vb = 12.6 - 0.4 * p;
    t.push(Number(x.toFixed(4)));
    volts.push(vb);
    power.push(p);
    speed.push(Math.max(0, (p * vb - KS) / KV) * (1 + 0.02 * (r() - 0.5)));
  }
  return { t, volts, power, speed };
}

function integrate(t: number[], v: number[]): number[] {
  const pos = [0];
  for (let i = 1; i < t.length; i++) pos.push(pos[i - 1] + ((v[i] + v[i - 1]) / 2) * (t[i] - t[i - 1]));
  return pos.map(Math.round);
}

const sig = (t: number[], values: number[]) => ({ times: t, values });
const neg = (a: number[]) => a.map((x) => -x);

function forwardText(): string {
  const { t, volts, power, speed } = ramp(1);
  const pos = integrate(t, speed);
  return JSON.stringify({
    type: 'MECANUM',
    powers: [0, 1, 2, 3].map(() => sig(t, power)),
    voltages: sig(t, volts),
    forwardEncPositions: [sig(t, pos), sig(t, pos)],
    forwardEncVels: [sig(t, speed), sig(t, speed)],
    forwardEncFixVels: [false, false],
  });
}

function lateralText(): string {
  const { t, volts, power, speed } = ramp(5);
  const perpVel = speed.map((s) => (s * LATERAL_IN_PER_TICK) / IN_PER_TICK);
  return JSON.stringify({
    type: 'MECANUM',
    frontLeftPower: sig(t, neg(power)),
    backLeftPower: sig(t, power),
    frontRightPower: sig(t, power),
    backRightPower: sig(t, neg(power)),
    voltages: sig(t, volts),
    perpEncPositions: [sig(t, integrate(t, perpVel))],
    perpEncVels: [sig(t, perpVel)],
    perpEncFixVels: [false],
  });
}

/** An angular ramp with both groups: drive encoders on the motors and three dead wheels. */
function angularText(): string {
  const { t, volts, power, speed } = ramp(12);
  const omega = speed.map((s) => s / TRACK_TICKS);
  const wheel = (k: number) => sig(t, integrate(t, omega.map((w) => k * w)));
  const left = sig(t, integrate(t, neg(speed)));
  const right = sig(t, integrate(t, speed));
  return JSON.stringify({
    type: 'MECANUM',
    leftPowers: [sig(t, neg(power)), sig(t, neg(power))],
    rightPowers: [sig(t, power), sig(t, power)],
    voltages: sig(t, volts),
    leftEncPositions: [left, left],
    rightEncPositions: [right, right],
    leftEncFixVels: [false, false],
    rightEncFixVels: [false, false],
    parEncPositions: [wheel(PAR0_Y), wheel(PAR1_Y)],
    perpEncPositions: [wheel(PERP_X)],
    parEncFixVels: [false, false],
    perpEncFixVels: [false],
    angVels: [sig(t, t.map(() => 0.001)), sig(t, t.map(() => -0.001)), sig(t, omega)],
  });
}

const TEXT: Record<RrTuningKind, () => string> = { 'forward-ramp': forwardText, 'lateral-ramp': lateralText, 'angular-ramp': angularText };

function withFiles(kinds: RrTuningKind[], shown: RrTuningKind): ImportState {
  let s: ImportState = IMPORT_INITIAL;
  for (const k of kinds) s = importOpened(s, k, `${k}-synthetic.json`, TEXT[k]());
  return { ...s, kind: shown };
}

// ------------------------------------------------------------------------------------------------ page states

function motors(setup: ReturnType<typeof blankSetup>) {
  setup.motors = {
    fl: { name: 'frontLeft', direction: 'REVERSE' },
    fr: { name: 'frontRight', direction: 'FORWARD' },
    bl: { name: 'backLeft', direction: 'REVERSE' },
    br: { name: 'backRight', direction: 'FORWARD' },
  };
  setup.imu.name = 'imu';
}

/** Road Runner 1.0 on three dead wheels, Setup done, on Run tests, with inPerTick known (as from the forward push). */
function rr1(): string | null {
  drivePage.reset();
  const setup = blankSetup('mecanum', 'deadWheels3', false);
  motors(setup);
  setup.locNames = { par0: 'leftOdometry', par1: 'rightOdometry', perp: 'strafeOdometry' };
  drivePage.chooseProfile('rr1', false);
  drivePage.update({ setup, safetyChecked: true, setupDone: true, canon: { inPerTick: IN_PER_TICK } }, false);
  return drivePage.goTo('run', false);
}

/** A made-up Pedro Pathing 2.x project read in one sub-mode (the Auto Builder's robot mass is 30 lb). */
function pedro2(mode: 'pidf' | 'predictiveBraking', step: 'setup' | 'run', massKg?: string): string | null {
  drivePage.reset();
  importPanel.preview(null);
  const projectJson = { robot: { massLb: 30 } };
  const detect = {
    profile: 'pedro2',
    detected: 'pedro2',
    evidence: [`Found com.pedropathing:ftc 2.x${mode === 'predictiveBraking' ? ' and PredictiveBrakingCoefficients' : ''} (made-up project for the layout audit).`],
    candidates: [],
    notes: [],
    libs: { rr: false, pedro: true, panels: false },
    drive: 'mecanum',
    localizer: 'pinpoint',
    usesImu: false,
    rrFtcVersion: null,
    pedroVersion: mode === 'predictiveBraking' ? '2.1.1' : '2.0.4',
    pedro2Mode: mode,
    anchors: {},
  } as unknown as DetectResult;
  const project = { dir: 'C:/Robot', detect, projectJson, projectJsonFolder: 'C:/Robot', sourceCount: 1, time: Date.now() };
  const setup = blankSetup('mecanum', 'pinpoint', false);
  motors(setup);
  setup.locNames = { device: 'pinpoint' };
  setup.pedro2Mode = mode;
  setup.massKg = massKg ?? massKgFromProject(projectJson);
  drivePage.chooseProfile('pedro2', false);
  drivePage.update({ project, setup, safetyChecked: true, setupDone: step === 'run' }, false);
  return step === 'run' ? drivePage.goTo('run', false) : null;
}

function seed(s: ImportSeedState): string {
  if (s === 'reset') {
    importPanel.preview(null);
    return 'ok';
  }
  if (s.startsWith('pedro2-')) {
    const mode = s.includes('braking') ? 'predictiveBraking' : 'pidf';
    // The braking Setup shows the mass typed in pounds (135), so its error is laid out.
    const reason = pedro2(mode, s.endsWith('run') ? 'run' : 'setup', s === 'pedro2-braking-setup' ? '135' : undefined);
    return reason ? `Run tests did not open: ${reason}` : 'ok';
  }
  const reason = rr1();
  if (reason) return `Run tests did not open: ${reason}`;
  switch (s) {
    case 'offer':
      importPanel.preview(null);
      return 'ok';
    case 'forward':
      importPanel.preview({ ...withFiles(['forward-ramp'], 'forward-ramp'), host: HOST });
      return 'ok';
    case 'lateral':
      importPanel.preview({ ...withFiles(['forward-ramp', 'lateral-ramp'], 'lateral-ramp'), host: HOST });
      return 'ok';
    case 'angular':
      importPanel.preview({ ...withFiles(['forward-ramp', 'angular-ramp'], 'angular-ramp'), host: HOST });
      return 'ok';
    case 'fetchFailed':
      importPanel.preview({ ...IMPORT_INITIAL, kind: 'lateral-ramp', fetchFailed: IMPORT_FETCH_FALLBACK, host: HOST });
      return 'ok';
  }
  return `Unknown state ${String(s)}`;
}

const G = globalThis as typeof globalThis & { __kineticAudit?: unknown; __kineticDriveImportSeed?: (state: ImportSeedState) => string };
if (G.__kineticAudit) G.__kineticDriveImportSeed = seed;
