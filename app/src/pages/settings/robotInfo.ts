// What Settings > About and Settings > Developer say about the connected robot: the code it runs (with the build time in
// this laptop's time zone) and its features in words.  Pure, so node tests load it directly.
import type { BuildInfo, HelloMsg } from '../../../shared/protocol.ts';
import { formatWhen } from '../code/logic.ts';

/** "main@1234567* (uncommitted changes) · 2 h ago (Dec 20, 10:05 PM)", from the build's buildLabel; "—" without one. */
export function robotCodeText(build: BuildInfo | null | undefined, label: string | null): string {
  if (!build || !label) return '—';
  return [build.dirty ? `${label} (uncommitted changes)` : label, build.time ? formatWhen(build.time) : ''].filter(Boolean).join(' · ');
}

/** Every hello.features key in words (a new key in shared/protocol.ts needs its line here). */
export const FEATURE_LABEL: Record<keyof HelloMsg['features'], string> = {
  opmodeControl: 'OpMode control',
  gamepad: 'Laptop gamepad',
  hwMonitor: 'Hardware monitor',
  source: 'Source download',
  tunables: 'Tunables',
  competitionMode: 'Competition mode',
  liveTuning: 'Live tuning',
  roles: 'Topic roles',
  gamepadMonitor: 'Gamepad monitor',
  controls: 'Control maps',
  diag: 'Robot health',
  logsFull: 'Full robot logs',
  tuning: 'Powered tests',
  simFaults: 'Simulated faults',
  simDrag: 'Drag the simulated robot',
  soloRun: 'Solo testing',
  driveFfTurn: 'Turning feedforward check',
};

/** A feature's name; one this version does not know is split at its capitals ("armLock2" is "Arm lock2"). */
export function featureLabel(key: string): string {
  if (Object.hasOwn(FEATURE_LABEL, key)) return FEATURE_LABEL[key as keyof typeof FEATURE_LABEL];
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Off: false, or a list with nothing in it (tuning with no test target registered). */
export const featureOn = (v: unknown): boolean => v !== false && !(Array.isArray(v) && v.length === 0);
