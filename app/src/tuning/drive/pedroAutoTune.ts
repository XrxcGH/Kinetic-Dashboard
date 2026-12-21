// Pedro Pathing 3 AutoTune bridge: the page-side state (DRIVE-TUNING-SPEC §5.3; item 10 S40, amendment A9).
// The main process (electron/ipc/pedroAutoTune.ts) is the one WebSocket client of Pedro's tuning server; it pushes every
// server message as a pedroAutoTune message event and its connection state as a pedroAutoTune state event.  This module
// turns those into what the bridge panel (item 10 S41) shows:
//   - pedroSessionReduce: the current step card (confirm, inputs, or a running OpMode), with the red "cannot stop" flag
//     for Pedro steps that STOP cannot end, and the results at the end;
//   - pedroStopPlan: what STOP sends (stopOpMode only when the running step can stop, abort always);
//   - pedroInputDefaults and pedroInputErrors: the inputs form, with Pedro's types, defaults, and bounds;
//   - mapPedroResults: complete.results (key → text) through an explicit per-procedure key map onto the Pedro 3 target
//     map (profiles/pedro3.ts), so the values reach the same Apply step as Kinetic's own tests.  Some keys are labels
//     with spaces ("heading kP", "coast kV"); unknown keys come back raw for "bind to a field";
//   - checkPedroProcedure: the procedure drift check.  shared/pedroFingerprints.json holds SHA-256 fingerprints (never
//     code) of known upstream procedure versions; a team copy that matches an older one gets a warning;
//   - teamTunerIdentity: the team's Quickstart tuner copy (its ALPHA and fingerprint), which picks the Foresight α values
//     (estimators.ts resolveFollowerConstants, shared/followerConstants.json; item 11 S44).
//
// Pure module (node tests import it): `import type` only from @shared, erasable syntax only.
import type { PedroAutoTuneState, PedroInputField, PedroRequestId, PedroServerMessage } from '@shared/ipc';
import { listText } from '../../lib/text.ts';
import { pedro3Targets } from './profiles/pedro3.ts';
import type { DriveTarget } from './targetMap.ts';
import type { TunerIdentity } from './estimators.ts';
import fingerprintsJson from '../../../shared/pedroFingerprints.json' with { type: 'json' };

// ------------------------------------------------------------------------------------------------ procedures and keys

/** The Pedro 3 procedures Kinetic knows (upstream Quickstart class names in the comments). */
export type PedroProcedureKind =
  | 'mecanum' // MecanumTuner
  | 'pinpoint' // PinpointTuner
  | 'otos' // OTOSTuner
  | 'twoWheel' // TwoWheelTuner
  | 'threeWheel' // ThreeWheelTuner
  | 'threeWheelImu' // ThreeWheelIMUTuner
  | 'octoquad' // OctoQuadTuner
  | 'foresight' // ForesightTuner
  | 'tests'; // Tests

/**
 * What one result key means.  target: a Pedro 3 target id (profiles/pedro3.ts); values in `skip` (such as "Custom" for
 * a pod type) are shown as information instead.  info: shown, never written (a name that may reference another constant,
 * a value the written one is derived from, or a status).
 */
export type PedroKeyRule = { target: string; skip?: string[] } | { info: 'name' | 'derived' | 'status' };

export interface PedroProcedureInfo {
  kind: PedroProcedureKind;
  /** The procedure's own name, as Pedro's /api/tuners lists it unless the team renamed it with @Tuner(name = ...). */
  pedroName: string;
  /** The upstream file the fingerprints describe. */
  file: string;
  keys: Record<string, PedroKeyRule>;
}

const NAME = { info: 'name' } as const;
const DERIVED = { info: 'derived' } as const;

function threeWheelKeys(type: 'ThreeWheelConfig' | 'ThreeWheelIMUConfig'): Record<string, PedroKeyRule> {
  return {
    leftEncoderName: NAME,
    rightEncoderName: NAME,
    strafeEncoderName: NAME,
    leftPodY: { target: `${type}.leftPodY` },
    rightPodY: { target: `${type}.rightPodY` },
    strafePodX: { target: `${type}.strafePodX` },
    leftTicksPerInch: DERIVED,
    rightTicksPerInch: DERIVED,
    forwardTicksPerInch: DERIVED,
    strafeTicksPerInch: DERIVED,
    forwardTicksToInches: { target: `${type}.forwardTicksToInches` },
    strafeTicksToInches: { target: `${type}.strafeTicksToInches` },
    turnTicksToRadians: { target: `${type}.turnTicksToRadians` },
    leftEncoderDirection: { target: `${type}.leftPodDirection` },
    rightEncoderDirection: { target: `${type}.rightPodDirection` },
    strafeEncoderDirection: { target: `${type}.strafePodDirection` },
  };
}

/** The explicit per-procedure key maps (result keys as the upstream procedures write them; Run C). */
export const pedroProcedures: readonly PedroProcedureInfo[] = [
  {
    kind: 'mecanum',
    pedroName: 'Mecanum Tuner',
    file: 'MecanumTuner.java',
    keys: {
      frontLeftName: NAME,
      frontRightName: NAME,
      backLeftName: NAME,
      backRightName: NAME,
      frontLeftDirection: { target: 'MecanumConfig.frontLeftDirection' },
      frontRightDirection: { target: 'MecanumConfig.frontRightDirection' },
      backLeftDirection: { target: 'MecanumConfig.backLeftDirection' },
      backRightDirection: { target: 'MecanumConfig.backRightDirection' },
    },
  },
  {
    kind: 'pinpoint',
    pedroName: 'Pinpoint Tuner',
    file: 'PinpointTuner.java',
    keys: {
      name: NAME,
      podType: { target: 'PinpointConfig.podType', skip: ['Custom'] },
      ticksPerUnit: { target: 'PinpointConfig.ticksPerUnit' },
      xPodDirection: { target: 'PinpointConfig.xPodDirection' },
      yPodDirection: { target: 'PinpointConfig.yPodDirection' },
      xPodOffset: { target: 'PinpointConfig.xPodOffset' },
      yPodOffset: { target: 'PinpointConfig.yPodOffset' },
    },
  },
  {
    kind: 'otos',
    pedroName: 'OTOS Tuner',
    file: 'OTOSTuner.java',
    keys: {
      name: NAME,
      linearScalar: { target: 'OTOSConfig.linearScalar' },
      angularScalar: { target: 'OTOSConfig.angularScalar' },
      xOffset: { target: 'OTOSConfig.offset.x' },
      yOffset: { target: 'OTOSConfig.offset.y' },
    },
  },
  {
    kind: 'twoWheel',
    pedroName: 'Two Wheel Tuner',
    file: 'TwoWheelTuner.java',
    keys: {
      xPodName: NAME,
      yPodName: NAME,
      imuName: NAME,
      logoDirection: { target: 'TwoWheelConfig.imu.logo' },
      usbDirection: { target: 'TwoWheelConfig.imu.usb' },
      forwardTicksPerInch: DERIVED,
      strafeTicksPerInch: DERIVED,
      forwardTicksToInches: { target: 'TwoWheelConfig.forwardTicksToInches' },
      strafeTicksToInches: { target: 'TwoWheelConfig.strafeTicksToInches' },
      xPodDirection: { target: 'TwoWheelConfig.xPodDirection' },
      yPodDirection: { target: 'TwoWheelConfig.yPodDirection' },
      xPodOffset: { target: 'TwoWheelConfig.xPodOffset' },
      yPodOffset: { target: 'TwoWheelConfig.yPodOffset' },
    },
  },
  { kind: 'threeWheel', pedroName: 'Three Wheel Tuner', file: 'ThreeWheelTuner.java', keys: threeWheelKeys('ThreeWheelConfig') },
  {
    kind: 'threeWheelImu',
    pedroName: 'Three Wheel + IMU Tuner',
    file: 'ThreeWheelIMUTuner.java',
    keys: {
      ...threeWheelKeys('ThreeWheelIMUConfig'),
      imuName: NAME,
      logoDirection: { target: 'ThreeWheelIMUConfig.imu.logo' },
      usbDirection: { target: 'ThreeWheelIMUConfig.imu.usb' },
    },
  },
  {
    kind: 'octoquad',
    pedroName: 'OctoQuad Tuner',
    file: 'OctoQuadTuner.java',
    keys: {
      name: NAME,
      headingScalar: { target: 'OctoQuadConfig.headingScalar' },
      // The pod type arrives as its ticks per unit (a number), or "Custom" with ticksPerUnit beside it.
      podType: { target: 'OctoQuadConfig.ticksPerUnit', skip: ['Custom'] },
      ticksPerUnit: { target: 'OctoQuadConfig.ticksPerUnit' },
      xPodDirection: { target: 'OctoQuadConfig.xPodDirection' },
      yPodDirection: { target: 'OctoQuadConfig.yPodDirection' },
      xPodOffset: { target: 'OctoQuadConfig.xPodOffset' },
      yPodOffset: { target: 'OctoQuadConfig.yPodOffset' },
    },
  },
  {
    kind: 'foresight',
    pedroName: 'Foresight Tuner',
    file: 'ForesightTuner.java',
    keys: {
      maxAchievableForwardVelocity: { target: 'ForesightConfig.maxAchievableForwardVelocity' },
      maxAchievableStrafeVelocity: { target: 'ForesightConfig.maxAchievableStrafeVelocity' },
      naturalForwardDeceleration: { target: 'ForesightConfig.naturalForwardDeceleration' },
      naturalStrafeDeceleration: { target: 'ForesightConfig.naturalStrafeDeceleration' },
      headingBrakingLinearCoefficient: { target: 'ForesightConfig.headingBrakeCoefficients.a' },
      headingBrakingQuadraticCoefficient: { target: 'ForesightConfig.headingBrakeCoefficients.b' },
      'heading kP': { target: 'ForesightConfig.headingFeedback.kP' },
      forwardBrakingLinearCoefficient: { target: 'ForesightConfig.linearBrakeCoefficients.forward' },
      forwardBrakingQuadraticCoefficient: { target: 'ForesightConfig.quadraticBrakeCoefficients.forward' },
      strafeBrakingLinearCoefficient: { target: 'ForesightConfig.linearBrakeCoefficients.strafe' },
      strafeBrakingQuadraticCoefficient: { target: 'ForesightConfig.quadraticBrakeCoefficients.strafe' },
      'forwardTranslational Primary kP': { target: 'ForesightConfig.forwardTranslational.primary' },
      'forwardTranslational Secondary kP': { target: 'ForesightConfig.forwardTranslational.secondary' },
      'strafeTranslational Primary kP': { target: 'ForesightConfig.strafeTranslational.primary' },
      'strafeTranslational Secondary kP': { target: 'ForesightConfig.strafeTranslational.secondary' },
      'coast kV': { target: 'ForesightConfig.coast.kV' },
      'brake kV': { target: 'ForesightConfig.brake.kV' },
    },
  },
  { kind: 'tests', pedroName: 'Tests', file: 'Tests.java', keys: { Completed: { info: 'status' } } },
];

/**
 * Pedro steps whose OpMode STOP cannot end (TuningOpMode canStop false in the upstream procedures; Run C): every
 * Foresight step.  The bridge also learns a name from opModeRunning {canStop: false} during a session.
 */
export const pedroNoStopSteps: readonly string[] = [
  'Max Forward Velocity',
  'Max Strafe Velocity',
  'Forward Deceleration',
  'Strafe Deceleration',
  'Heading Braking',
  'Heading Tuner',
  'Forward Braking',
  'Strafe Braking',
  'Forward Translational',
  'Strafe Translational',
];

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9+]/g, '');

/**
 * The procedure a name (and, when the name is not one Kinetic knows, its result keys) belongs to.  Teams may rename a
 * procedure with @Tuner(name = ...), so a renamed one is recognized by the keys it returns (at least two, all known).
 */
export function pedroProcedureFor(name: string | undefined, resultKeys: string[] = []): PedroProcedureInfo | null {
  if (name) {
    const n = squash(name);
    const byName = pedroProcedures.find((p) => squash(p.pedroName) === n || squash(p.file.replace(/\.java$/, '')) === n);
    if (byName) return byName;
  }
  if (resultKeys.length === 0) return null;
  let best: PedroProcedureInfo | null = null;
  let bestScore = 0;
  for (const p of pedroProcedures) {
    const known = resultKeys.filter((k) => k in p.keys).length;
    if (known !== resultKeys.length) continue;
    // Prefer the procedure with the most keys in common, then the one whose map is closest in size.
    const score = known * 1000 - Object.keys(p.keys).length;
    if (known >= 2 && score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------ results → targets

export interface PedroMappedResult {
  key: string;
  raw: string;
  targetId: string;
  target: DriveTarget;
  value: number | string | boolean;
}
export interface PedroResultItem {
  key: string;
  raw: string;
}
export interface PedroInvalidResult extends PedroResultItem {
  targetId: string;
  /** One sentence for the results table. */
  reason: string;
}
export interface PedroResultMap {
  procedure: PedroProcedureInfo | null;
  /** Values that go to the Apply step. */
  mapped: PedroMappedResult[];
  /** Shown, never written (names, derived values, statuses, skipped values). */
  info: PedroResultItem[];
  /** Keys no map knows: shown raw with "bind to a field". */
  unknown: PedroResultItem[];
  /** Mapped keys whose value fails the target's checks (not finite, wrong sign, out of range, not an allowed constant). */
  invalid: PedroInvalidResult[];
}

const TARGETS = new Map(pedro3Targets.map((t) => [t.id, t]));

/** The enum constant a Pedro value names: the last dotted part, matched to the target's constants (REVERSE ≈ REVERSED). */
function enumValue(raw: string, allowed: string[]): string | null {
  const last = raw.trim().split('.').pop() ?? '';
  const hit = allowed.find((a) => a === last) ?? allowed.find((a) => a.toUpperCase() === last.toUpperCase());
  if (hit) return hit;
  const alias: Record<string, string> = { REVERSE: 'REVERSED', REVERSED: 'REVERSE' };
  const other = alias[last.toUpperCase()];
  return other ? (allowed.find((a) => a.toUpperCase() === other) ?? null) : null;
}

/** Parses one value for a target, or returns the reason it cannot be used. */
export function parsePedroValue(raw: string, target: DriveTarget): { value: number | string | boolean } | { reason: string } {
  const kind = target.valueKind ?? 'number';
  if (kind === 'enum') {
    const allowed = target.enumValues ?? [];
    const v = enumValue(raw, allowed);
    return v ? { value: v } : { reason: `Not one of ${listText(allowed, 'or')}.` };
  }
  if (kind === 'boolean') {
    const t = raw.trim().toLowerCase();
    if (t === 'true' || t === 'false') return { value: t === 'true' };
    return { reason: 'Not true or false.' };
  }
  if (kind === 'class') return { value: raw.trim() };
  const text = raw.trim();
  const n = text === '' ? NaN : Number(text);
  if (!Number.isFinite(n)) return { reason: 'Not a finite number, so it is never written.' };
  const valid = target.valid;
  if (valid?.sign === 'positive' && !(n > 0)) return { reason: 'Must be greater than 0.' };
  if (valid?.sign === 'negative' && !(n < 0)) return { reason: 'Must be less than 0.' };
  if (valid?.min !== undefined && n < valid.min) return { reason: `Must be at least ${valid.min}.` };
  if (valid?.max !== undefined && n > valid.max) return { reason: `Must be at most ${valid.max}.` };
  return { value: n };
}

/** Maps complete.results through the procedure's key map onto the Pedro 3 targets. */
export function mapPedroResults(procedureName: string | undefined, results: Record<string, string>): PedroResultMap {
  const keys = Object.keys(results);
  const procedure = pedroProcedureFor(procedureName, keys);
  const out: PedroResultMap = { procedure, mapped: [], info: [], unknown: [], invalid: [] };
  for (const key of keys) {
    const raw = String(results[key] ?? '');
    const rule = procedure?.keys[key];
    if (!rule) {
      out.unknown.push({ key, raw });
      continue;
    }
    if ('info' in rule || rule.skip?.includes(raw.trim())) {
      out.info.push({ key, raw });
      continue;
    }
    const target = TARGETS.get(rule.target);
    if (!target) {
      out.unknown.push({ key, raw });
      continue;
    }
    const parsed = parsePedroValue(raw, target);
    if ('reason' in parsed) out.invalid.push({ key, raw, targetId: rule.target, reason: parsed.reason });
    else out.mapped.push({ key, raw, targetId: rule.target, target, value: parsed.value });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ session

export type PedroCard =
  /** A step's instructions; the step's OpMode starts by itself after Continue.  cannotStop: show the red card first. */
  | { kind: 'confirm'; requestId: PedroRequestId; title: string; message: string; display?: unknown; cannotStop: boolean }
  | { kind: 'inputs'; requestId: PedroRequestId; fields: PedroInputField[]; display?: unknown }
  /** warnNow: the step cannot stop and no red card was shown before it started (a step name Kinetic did not know). */
  | { kind: 'running'; requestId: PedroRequestId; name: string; canStop: boolean; display?: unknown; warnNow: boolean };

export interface PedroSession {
  state: PedroAutoTuneState;
  /** The procedure name from the server's init reply. */
  procedure?: string;
  card: PedroCard | null;
  /** Step names in the order their confirm cards arrived. */
  steps: string[];
  results?: Record<string, string>;
  /** Pedro's generated Java, shown read-only for reference and never pasted. */
  resultCode?: string;
  /** The server's error message. */
  error?: string;
  /** Step names learned this session to have canStop false. */
  noStopSteps: string[];
}

export const PEDRO_IDLE_SESSION: PedroSession = { state: { phase: 'idle' }, card: null, steps: [], noStopSteps: [] };

export type PedroSessionEvent = { kind: 'message'; message: PedroServerMessage } | { kind: 'state'; state: PedroAutoTuneState };

/** True when Kinetic knows (or learned this session) that the step named `title` cannot be stopped from here. */
export function pedroStepCannotStop(title: string, learned: readonly string[] = []): boolean {
  const n = squash(title);
  return [...pedroNoStopSteps, ...learned].some((s) => squash(s) === n);
}

/** The next session after a pedroAutoTune message event or state event (shared/ipc.ts KineticNativeEvents). */
export function pedroSessionReduce(s: PedroSession, ev: PedroSessionEvent): PedroSession {
  if (ev.kind === 'state') {
    const state = ev.state;
    // A new connection starts a new session; an ended one keeps its last card only while complete.
    if (state.phase === 'connecting') return { ...PEDRO_IDLE_SESSION, state, noStopSteps: s.noStopSteps };
    if (state.phase === 'closed' || state.phase === 'error' || state.phase === 'alreadyConnected' || state.phase === 'idle') {
      return { ...s, state, card: null, error: state.phase === 'error' ? (state.error ?? s.error) : s.error };
    }
    return { ...s, state };
  }
  const m = ev.message;
  switch (m.type) {
    case 'init':
      return { ...s, procedure: m.name };
    case 'confirm':
      return {
        ...s,
        steps: [...s.steps, m.title],
        card: { kind: 'confirm', requestId: m.requestId, title: m.title, message: m.message, display: m.display, cannotStop: pedroStepCannotStop(m.title, s.noStopSteps) },
      };
    case 'inputs':
      return { ...s, card: { kind: 'inputs', requestId: m.requestId, fields: m.fields, display: m.display } };
    case 'opModeRunning': {
      const warned = s.card?.kind === 'confirm' && s.card.cannotStop;
      const noStopSteps = !m.canStop && !pedroStepCannotStop(m.name, s.noStopSteps) ? [...s.noStopSteps, m.name] : s.noStopSteps;
      return {
        ...s,
        noStopSteps,
        card: { kind: 'running', requestId: m.requestId, name: m.name, canStop: m.canStop, display: m.display, warnNow: !m.canStop && !warned },
      };
    }
    case 'complete':
      return { ...s, card: null, results: { ...m.results }, resultCode: m.resultCode };
    case 'error':
      return { ...s, card: null, error: m.message };
  }
}

/** What STOP sends: stopOpMode for a running step that can stop, then abort always (§5.3 item 3). */
export function pedroStopPlan(s: PedroSession): { stopOpMode?: PedroRequestId; abort: true } {
  const c = s.card;
  return c?.kind === 'running' && c.canStop ? { stopOpMode: c.requestId, abort: true } : { abort: true };
}

// ------------------------------------------------------------------------------------------------ inputs

export type PedroInputValue = string | number | boolean;

/** The form's starting values: Pedro's defaults, else empty text, 0 (clamped to the bounds), false, or the first option. */
export function pedroInputDefaults(fields: PedroInputField[]): Record<string, PedroInputValue> {
  const out: Record<string, PedroInputValue> = {};
  for (const f of fields) {
    if (f.default !== undefined) out[f.key] = f.default;
    else if (f.type === 'BOOLEAN') out[f.key] = false;
    else if (f.type === 'ENUM') out[f.key] = f.options?.[0] ?? '';
    else if (f.type === 'DOUBLE' || f.type === 'INT') out[f.key] = Math.min(Math.max(0, f.min ?? 0), f.max ?? Infinity);
    else out[f.key] = '';
  }
  return out;
}

/** One sentence per field that Pedro would refuse (types, whole numbers, bounds, and options).  Empty: ready to send. */
export function pedroInputErrors(fields: PedroInputField[], values: Record<string, PedroInputValue>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (f.type === 'STRING') {
      if (typeof v !== 'string') errors[f.key] = 'Enter text.';
    } else if (f.type === 'BOOLEAN') {
      if (typeof v !== 'boolean') errors[f.key] = 'Choose yes or no.';
    } else if (f.type === 'ENUM') {
      if (typeof v !== 'string' || !(f.options ?? []).includes(v)) errors[f.key] = 'Choose one of the options.';
    } else if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors[f.key] = 'Enter a number.';
    } else if (f.type === 'INT' && !Number.isInteger(v)) {
      errors[f.key] = 'Enter a whole number.';
    } else if ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) {
      errors[f.key] =
        f.min !== undefined && f.max !== undefined
          ? `Use a value from ${f.min} to ${f.max}.`
          : f.min !== undefined
            ? `Use a value of at least ${f.min}.`
            : `Use a value of at most ${f.max}.`;
    }
  }
  return errors;
}

// ------------------------------------------------------------------------------------------------ drift check

/** An upstream fix a procedure version may lack. */
export type PedroUpstreamFix = 'nanGuards' | 'overrunAbort' | 'driftAbort' | 'distanceInput';

export interface PedroFingerprintVersion {
  sha256: string;
  /** current: matches upstream as last checked; older: an earlier upstream version. */
  status: 'current' | 'older';
  /** The upstream version in words, such as "Quickstart master, checked 2026-12-02". */
  upstream: string;
  /** How the fingerprint was established (source and check). */
  basis: string;
  missing: PedroUpstreamFix[];
}
export interface PedroFingerprintFile {
  format: number;
  rule: string;
  procedures: Record<string, { name: string; versions: PedroFingerprintVersion[] }>;
}

export const PEDRO_FINGERPRINTS = fingerprintsJson as PedroFingerprintFile;

/** The code-text rule the fingerprints use (shared/pedroFingerprints.json "rule"). */
export const PEDRO_FINGERPRINT_RULE = 'pedro-java-v1';

/**
 * The text a fingerprint hashes (rule pedro-java-v1): the Java source without comments, without every whitespace
 * character outside string and character literals, and without the package and import statements.  Edits to comments,
 * line endings, formatting, imports, or the package a team keeps the file in do not change it; any code edit does.
 */
export function pedroCodeText(source: string): string {
  const src = source.replace(/^﻿/, '');
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
    } else if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, Math.min(j + 1, n));
      i = j + 1;
    } else {
      if (!/\s/.test(c)) out += c;
      i++;
    }
  }
  // Statements at the top: package x.y; import [static] a.b.*;
  return out.replace(/^package[\w.]+;/, '').replace(/^(?:import(?:static)?[\w.]+(?:\.\*)?;)+/, '');
}

/** SHA-256 of the code text, lowercase hex (Web Crypto: the page and Node both have it). */
export async function pedroFingerprint(source: string): Promise<string> {
  const bytes = new TextEncoder().encode(pedroCodeText(source));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface PedroDriftResult {
  /** The upstream class name the file is checked against (from its file name). */
  procedure: string | null;
  sha256: string;
  /** current or older: matches that upstream version; unknown: no known version (a team edit, or a version Kinetic has not seen). */
  status: 'current' | 'older' | 'unknown';
  upstream?: string;
  missing: PedroUpstreamFix[];
}

/** Checks one procedure file of the team's source against the known upstream fingerprints. */
export async function checkPedroProcedure(fileName: string, source: string): Promise<PedroDriftResult> {
  const base = fileName.split(/[\\/]/).pop()?.replace(/\.java$/i, '') ?? '';
  const entry = PEDRO_FINGERPRINTS.procedures[base];
  const sha256 = await pedroFingerprint(source);
  const hit = entry?.versions.find((v) => v.sha256 === sha256);
  if (!entry) return { procedure: null, sha256, status: 'unknown', missing: [] };
  if (!hit) return { procedure: base, sha256, status: 'unknown', missing: [] };
  return { procedure: base, sha256, status: hit.status, upstream: hit.upstream, missing: [...hit.missing] };
}

const FIX_TEXT: Record<PedroUpstreamFix, string> = {
  nanGuards: 'its NaN guards',
  overrunAbort: 'its overrun abort',
  driftAbort: 'its drift abort',
  distanceInput: 'its use of the distance input',
};

/** The warning for a team copy that matches an older upstream version, or null. */
export function pedroDriftWarning(fileName: string, r: PedroDriftResult): string | null {
  if (r.status !== 'older') return null;
  const lacks = r.missing.length ? `, which lacks ${listText(r.missing.map((f) => FIX_TEXT[f]))} from the current upstream version` : '';
  return `${fileName} matches an older Pedro Quickstart procedure${lacks}. Update it from the Pedro Quickstart before you run it.`;
}

// ------------------------------------------------------------------------------------------------ tuner identity

/**
 * The Quickstart tuner files whose ALPHA or fingerprint picks the follower constants, first match wins (the team keeps
 * them in TeamCode under their upstream names, as the drift check finds them).
 */
export const TEAM_TUNER_FILES: readonly string[] = ['ForesightTuner', 'HeadingTuner'];

/**
 * The ALPHA a tuner copy sets (`static final double ALPHA = 12;`, or HEADING_ALPHA), read from its code without
 * comments; null when it has none, or two different ones.
 */
export function tunerAlpha(source: string): number | null {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n\r]*/g, ' ');
  const found = new Set<number>();
  for (const m of code.matchAll(/\b(?:HEADING_)?ALPHA\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*[dDfF]?\s*;/g)) found.add(Number(m[1]));
  if (found.size !== 1) return null;
  const v = [...found][0];
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * The team's tuner copy among the files read from its TeamCode (by upstream file name, TEAM_TUNER_FILES order): the file,
 * its ALPHA when it has one, and its fingerprint.  Null when there is none.  Never the Pedro library version.
 */
export async function teamTunerIdentity(files: readonly { path: string; text: string }[]): Promise<TunerIdentity | null> {
  for (const name of TEAM_TUNER_FILES) {
    const f = files.find((x) => (x.path.split(/[\\/]/).pop() ?? '').replace(/\.java$/i, '') === name);
    if (!f) continue;
    const alpha = tunerAlpha(f.text);
    return { file: `${name}.java`, ...(alpha != null ? { alpha } : {}), sha256: await pedroFingerprint(f.text) };
  }
  return null;
}
