// The layout lock, and the faint grid that shows while a layout is set up from blank.
import { useEffect, useMemo } from 'react';
import { notify } from '../components/toast';
import { getAppSetting, setAppSetting, useAppSetting } from '../lib/appSettings';
import { LAYOUT_LOCKED_KEY, useShowGridChoice } from './layoutSettings';
import { gridShown } from './layoutRev';
import { patchLayoutAutoRecord, readLayoutAutoRecord } from './layoutPersistence';
import { get, set, useLayout } from './layoutState';

/** Brings the store in step with the 'layoutLocked' app setting (which the Settings page can also change). */
export function syncLocked(on: boolean) {
  if (get().locked === on) return;
  set({ locked: on, selection: on ? [] : get().selection });
}

/** Locks or unlocks the layout (moving, resizing, selecting).  Saved with the app settings. */
export function setLocked(on: boolean) {
  syncLocked(on);
  void setAppSetting(LAYOUT_LOCKED_KEY, on);
}

export function toggleLocked(): boolean {
  const next = !get().locked;
  setLocked(next);
  return next;
}

/** React hook: true while the layout is locked.  Follows the app setting, so a change on the Settings page applies. */
export function useLayoutLocked(): boolean {
  const [raw] = useAppSetting<boolean>(LAYOUT_LOCKED_KEY, false);
  const locked = raw === true;
  // The store copy serves code outside React (shortcuts, paste).
  useEffect(() => syncLocked(locked), [locked]);
  return locked;
}

/** The layout on screen is being set up from blank (layoutRev LayoutAutoRecord.settingUp), until it is first locked. */
export function markSettingUp() {
  patchLayoutAutoRecord(get().name, { settingUp: true });
}

/**
 * React hook: [shown, setShowGrid] for the faint grid (View > Show grid, Settings > Appearance; user 2026-12-18).
 * The user's own choice always wins and is kept; with none it shows only while the layout on screen is being set up
 * from blank and is unlocked (layoutRev.gridShown).  Locking such a layout ends that for good, wherever it is locked
 * (the menu, L, or Settings), as this hook runs on the Dashboard and in Settings.
 */
export function useShowGrid(): [boolean, (on: boolean) => void] {
  const [choice, setChoice] = useShowGridChoice();
  const [lockedRaw] = useAppSetting<boolean>(LAYOUT_LOCKED_KEY, false);
  const locked = lockedRaw === true;
  const name = useLayout((s) => s.name);
  // Read again on every layout change: clearing the layout or adding its first tab writes the record first.
  const layout = useLayout((s) => s.layout);
  const rec = useMemo(() => readLayoutAutoRecord(name), [name, layout, locked]);
  useEffect(() => {
    if (locked && rec?.settingUp) patchLayoutAutoRecord(name, { settingUp: undefined });
  }, [locked, rec, name]);
  return [gridShown(choice, rec, locked), setChoice];
}

void getAppSetting<boolean>(LAYOUT_LOCKED_KEY).then(
  (v) => syncLocked(v === true),
  () => {},
);

/**
 * Guard for actions that change the arrangement (add, remove, paste, drop).  Returns true when the layout is unlocked;
 * otherwise it shows a toast with an Unlock button and returns false.  `what` completes "Unlock it to ...".
 */
export function ensureUnlocked(what = 'change the layout'): boolean {
  if (!get().locked) return true;
  notify(`The layout is locked. Unlock it to ${what}.`, 'info', {
    timeoutMs: 4500,
    once: true,
    action: { label: 'Unlock layout', onClick: () => setLocked(false) },
  });
  return false;
}
