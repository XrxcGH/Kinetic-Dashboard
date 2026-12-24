// Update state in the renderer: mirrors the main process (native.update.status + 'update.state' events) and keeps
// what the user chose here ("Later" for a version, the open dialogs).  The renderer never talks to GitHub itself.
import { create } from 'zustand';
import type { UpdateStatus } from '@shared/ipc';
import { isElectron, native, onNative } from '../../lib/ipc';
import { useRobot } from '../../robot/store';
import { activeOpModeName } from '../../robot/selectors';
import { plural } from '../../lib/text';

/** Notes shown in the "what's new" dialog. */
export interface NotesView {
  version: string;
  notes: string;
  url: string;
}

interface UpdateUiState {
  status: UpdateStatus | null;
  /** The prompt was opened on purpose (status-bar chip, Settings): shown even while an OpMode runs. */
  promptOpen: boolean;
  /** "Later" was chosen for this version: no automatic prompt again this session (the chip stays). */
  laterVersion: string | null;
  notesView: NotesView | null;
}

export const useUpdate = create<UpdateUiState>(() => ({ status: null, promptOpen: false, laterVersion: null, notesView: null }));

let started = false;

/** Starts mirroring the main process's update state (once; nothing in a plain browser). */
export function startUpdateWatch() {
  if (started || !isElectron) return;
  started = true;
  onNative('update.state', (status) => useUpdate.setState({ status }));
  native.update
    .status()
    .then((status) => useUpdate.setState((s) => ({ status: s.status ?? status })))
    .catch(() => {
      /* an older main process without the updater: no update UI */
    });
}

export function openUpdatePrompt() {
  useUpdate.setState({ promptOpen: true });
}

/** "Later": closes the prompt; nothing installs, and the next start with internet access asks again. */
export function deferUpdate(version: string) {
  useUpdate.setState({ promptOpen: false, laterVersion: version });
}

export function showNotes(view: NotesView | null) {
  useUpdate.setState({ notesView: view });
}

/**
 * True while the robot runs an OpMode (INIT or RUNNING) on a live connection, or while a Drive Tuning test runs
 * (driveTuningActive, which also covers the simulator's tests).  Autos run as OpModes too, so this covers them.  The FTC
 * idle OpMode ("$Stop$Robot$") does not count.
 */
export function useRobotBusy(): boolean {
  return useRobot((s) => {
    if (s.driveTuningActive) return true;
    if (s.source !== 'live' || s.status !== 'connected') return false;
    return activeOpModeName(s.opModeState) != null;
  });
}

/** "12.3 MB" style size. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** "March 3, 2027" for an ISO date; '' when missing or invalid. */
export function formatReleaseDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

/** "just now", "5 minutes ago", "3 hours ago", or a date. */
export function formatAgo(ms: number | null, now = Date.now()): string {
  if (!ms) return 'Never';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'Just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${plural(m, 'minute')} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${plural(h, 'hour')} ago`;
  return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
