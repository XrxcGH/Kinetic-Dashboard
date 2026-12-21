// The last resolved selection the robot published for each starter-template project folder (FB-L5;
// lib/templateSetup.ts), kept in localStorage so `auto` selectors and derived ticks read offline too.  No React, so
// Drive Tuning's data module reads it outside a component (lib/useSetupResolution.ts is the hook).
import type { SetupValue } from './templateSetup';

/** JSON {<project folder>: {values, time}}: the last resolution the robot published for each project. */
export const SETUP_RESOLUTION_KEY = 'kinetic.setupResolution';

interface Saved {
  values: Record<string, SetupValue>;
  time: number;
}

const folderKey = (dir: string) => dir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

function readAll(): Record<string, Saved> {
  try {
    const v = JSON.parse(localStorage.getItem(SETUP_RESOLUTION_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Saved>) : {};
  } catch {
    return {};
  }
}

/** The last resolution saved for this project folder, or null. */
export function savedSetupResolution(dir: string | null | undefined): Record<string, SetupValue> | null {
  if (!dir) return null;
  const s = readAll()[folderKey(dir)];
  return s && s.values && typeof s.values === 'object' ? s.values : null;
}

/** Saves the robot's resolution for this project folder (storage errors are ignored, as in lib/storage.ts). */
export function saveSetupResolution(dir: string, values: Record<string, SetupValue>) {
  try {
    localStorage.setItem(SETUP_RESOLUTION_KEY, JSON.stringify({ ...readAll(), [folderKey(dir)]: { values, time: Date.now() } }));
  } catch {
    /* ignore (private mode, quota) */
  }
}
